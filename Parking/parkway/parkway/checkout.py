"""Demo checkout and optional Stripe Checkout. The webhook is authoritative."""
import stripe
from flask import Blueprint, current_app, g, jsonify, request

from .domain import ApiError, begin_write, bump_revision, locked_reservation, now, require_role, reservation_state, reservation_view
from .models import db

bp = Blueprint('checkout', __name__, url_prefix='/api')


def stripe_client():
    return stripe.StripeClient(current_app.config['STRIPE_SECRET_KEY'], max_network_retries=0,
                               http_client=stripe.RequestsClient(timeout=(3, 8)))


@bp.post('/reservations/<reference>/checkout')
@require_role('student')
def checkout(reference):
    begin_write()
    res = locked_reservation(reference, g.user.id)
    p = res.payment
    if p is None:
        raise ApiError('No payment is due for this reservation.', 409, 'checkout_unavailable')
    state = reservation_state(res)
    if p.status == 'paid' and state in ('confirmed', 'checked_in', 'completed'):
        return jsonify(reservation=reservation_view(res))
    if state != 'pending' or p.status != 'pending':
        raise ApiError('This hold is no longer active. Please book again.', 409, 'checkout_unavailable')
    if p.provider == 'demo' and current_app.config['PAYMENT_MODE'] == 'demo':
        p.status, p.paid_at = 'paid', now()
        res.status = 'confirmed'
        bump_revision()
        db.session.commit()
        return jsonify(reservation=reservation_view(res))
    if p.provider != 'stripe' or current_app.config['PAYMENT_MODE'] != 'stripe':
        raise ApiError('Checkout is unavailable. Please contact the parking office.', 503, 'checkout_unavailable')
    if p.checkout_url:
        return jsonify(checkoutUrl=p.checkout_url)
    if res.expires_at - now() < 31 * 60:
        raise ApiError('There is not enough time left to start checkout. Cancel this hold and book again.', 409, 'checkout_window')
    base = current_app.config['PUBLIC_BASE_URL']
    params = {
        'mode': 'payment', 'payment_method_types': ['card'], 'customer_email': g.user.email,
        'expires_at': res.expires_at, 'client_reference_id': reference,
        'success_url': f'{base}/reservations?checkout=success&ref={reference}',
        'cancel_url': f'{base}/reservations?checkout=back&ref={reference}',
        'metadata': {'parkway_reservation': reference},
        'line_items': [{'quantity': 1, 'price_data': {'currency': p.currency.lower(), 'unit_amount': p.amount,
                       'product_data': {'name': f'Parking · {res.slot.lot.name}', 'description': f'Space {res.slot.code} · {reference}'}}}],
    }
    try:
        result = stripe_client().v1.checkout.sessions.create(params, {'idempotency_key': f'parkway-checkout-{reference}'})
    except stripe.StripeError as error:
        current_app.logger.warning('Stripe checkout failed: %s', type(error).__name__)
        raise ApiError('Could not reach Stripe Checkout. Your space is still on hold; try again shortly.', 502, 'checkout_retry') from None
    p.checkout_id, p.checkout_url = result.id, result.url
    db.session.commit()
    return jsonify(checkoutUrl=p.checkout_url)


def refund_late(reference, intent_id):
    try:
        result = stripe_client().v1.refunds.create({'payment_intent': intent_id,
                    'metadata': {'parkway_reservation': reference}}, {'idempotency_key': f'parkway-late-{reference}'})
    except stripe.StripeError as error:
        current_app.logger.warning('Late Stripe payment %s requires refund review: %s', reference, type(error).__name__)
        raise ApiError('Refund request will be retried.', 502, 'refund_retry') from None
    if result.status == 'succeeded':
        begin_write()
        res = locked_reservation(reference)
        if res.payment.status == 'refund_due' and res.payment.intent_id == intent_id:
            res.payment.status = 'refunded'
        db.session.commit()


@bp.post('/stripe/webhook')
def stripe_webhook():
    if current_app.config['PAYMENT_MODE'] != 'stripe':
        raise ApiError('Stripe checkout is not active.', 404, 'not_found')
    try:
        event = stripe.Webhook.construct_event(request.get_data(), request.headers.get('Stripe-Signature', ''),
                                               current_app.config['STRIPE_WEBHOOK_SECRET'])
    except (ValueError, stripe.SignatureVerificationError):
        raise ApiError('Invalid webhook signature or payload.', 400, 'invalid_webhook') from None
    event = event.to_dict()
    kind = event.get('type')
    if kind not in ('checkout.session.completed', 'checkout.session.expired', 'refund.updated', 'refund.created'):
        return jsonify(received=True)
    provider = event.get('data', {}).get('object', {})
    reference = (provider.get('metadata') or {}).get('parkway_reservation')
    if not reference or not isinstance(reference, str) or len(reference) > 24:
        return jsonify(received=True)
    begin_write()
    try:
        res = locked_reservation(reference)
    except ApiError as error:
        if error.status != 404:
            raise
        return jsonify(received=True)
    p = res.payment
    if not p or p.provider != 'stripe':
        return jsonify(received=True)
    intent = provider.get('payment_intent')
    if kind.startswith('refund.'):
        if (p.status == 'refund_due' and intent and p.intent_id == intent and provider.get('status') == 'succeeded'
                and provider.get('amount') == p.amount and provider.get('currency') == p.currency.lower()):
            p.status = 'refunded'
            db.session.commit()
        return jsonify(received=True)
    if (p.checkout_id != provider.get('id') or not p.checkout_id or provider.get('client_reference_id') != reference
            or provider.get('amount_total') != p.amount or provider.get('currency') != p.currency.lower()):
        return jsonify(received=True)
    if kind == 'checkout.session.expired':
        if res.status == 'pending' and p.status == 'pending':
            res.status, p.status = 'expired', 'void'
            bump_revision()
            db.session.commit()
        return jsonify(received=True)
    if provider.get('payment_status') != 'paid' or not isinstance(intent, str) or not intent:
        return jsonify(received=True)
    if p.status in ('paid', 'refunded') or (p.intent_id and p.intent_id != intent):
        return jsonify(received=True)
    stamp = now()
    p.intent_id, p.paid_at = intent, p.paid_at or stamp
    late = reservation_state(res, stamp) != 'pending' or p.status == 'refund_due'
    if late:
        if res.status == 'pending':
            res.status = 'expired'
        p.status = 'refund_due'
    else:
        res.status, p.status = 'confirmed', 'paid'
    bump_revision()
    db.session.commit()
    if late:
        refund_late(reference, intent)
    return jsonify(received=True)
