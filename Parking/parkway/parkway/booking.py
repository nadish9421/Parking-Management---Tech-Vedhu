"""Student availability, reservation, payment history and pass endpoints."""
from io import BytesIO
import json
import secrets
from threading import BoundedSemaphore
import time

from flask import Blueprint, Response, current_app, g, jsonify, request, send_file
import qrcode
from sqlalchemy import select
from sqlalchemy.orm import joinedload

from .domain import (ApiError, active_overlap, begin_write, bump_revision, default_filters, iso, lock_lot,
                     locked_reservation, lot_summary, normalize_plate, now, parse_window, payload, payment_view,
                     positive_id, qr_token, require_role, reservation_state, reservation_view, violation_view)
from .models import Payment, Reservation, Revision, Slot, User, Violation, db

bp = Blueprint('booking', __name__, url_prefix='/api')


def init_live(app):
    app.extensions['live_capacity'] = BoundedSemaphore(max(1, app.config['SSE_LIMIT']))


@bp.get('/availability')
@require_role('student')
def availability():
    start, end = parse_window(request.args or default_filters())
    lot = request.args.get('lot')
    return jsonify(lots=lot_summary(start, end, positive_id(lot, 'parking lot') if lot is not None else None),
                   start=iso(start), end=iso(end), checkedAt=iso(now()), defaults=default_filters())


@bp.get('/live')
@require_role('student')
def live():
    engine = db.engine
    capacity = current_app.extensions['live_capacity']
    db.session.remove()

    def events():
        if not capacity.acquire(blocking=False):
            yield 'retry: 9000\nevent: capacity\ndata: {}\n\n'
            return
        try:
            yield 'retry: 3000\n: connected\n\n'
            finish = time.monotonic() + 24
            last_sent = None
            while time.monotonic() < finish:
                with engine.connect() as connection:
                    version = connection.scalar(select(Revision.version).where(Revision.id == 1))
                # The time bucket releases expired holds and surfaces overstays even without writes.
                latest = (version, now() // 15)
                if latest != last_sent:
                    yield f'event: availability\ndata: {json.dumps({"version": version, "tick": latest[1]})}\n\n'
                    last_sent = latest
                else:
                    yield ': ping\n\n'
                time.sleep(2.5)
        finally:
            capacity.release()

    return Response(events(), mimetype='text/event-stream', headers={'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no'})


def owned_reference(reference):
    res = db.session.scalar(select(Reservation).where(Reservation.reference == reference, Reservation.user_id == g.user.id)
                            .options(joinedload(Reservation.slot).joinedload(Slot.lot), joinedload(Reservation.payment)))
    if res is None:
        raise ApiError('The reservation was not found.', 404, 'not_found')
    return res


@bp.get('/reservations')
@require_role('student')
def reservation_list():
    rows = db.session.scalars(select(Reservation).where(Reservation.user_id == g.user.id)
                              .options(joinedload(Reservation.slot).joinedload(Slot.lot), joinedload(Reservation.payment))
                              .order_by(Reservation.start_at.desc()).limit(200))
    return jsonify(reservations=[reservation_view(res) for res in rows])


@bp.get('/reservations/<reference>')
@require_role('student')
def reservation_detail(reference):
    return jsonify(reservation=reservation_view(owned_reference(reference)))


@bp.post('/reservations')
@require_role('student')
def reserve():
    data = payload()
    start, end = parse_window(data, for_booking=True)
    lot_id = positive_id(data.get('lotId'), 'parking lot')
    slot_id = positive_id(data.get('slotId'), 'space')
    plate = normalize_plate(data.get('plate'))
    begin_write()
    owner = db.session.scalar(select(User).where(User.id == g.user.id).with_for_update())
    lot = lock_lot(lot_id)
    slot = db.session.scalar(select(Slot).where(Slot.id == slot_id, Slot.lot_id == lot.id))
    if slot is None or not slot.enabled:
        raise ApiError('That space is no longer available. Please choose another.', 409, 'space_taken')
    stamp = now()
    if start < (stamp // 60) * 60:
        raise ApiError('That time has passed. Choose a later arrival time.', 422, 'past_window')
    conflict = select(Reservation.id).where(active_overlap(start, end, stamp))
    if db.session.scalar(conflict.where(Reservation.slot_id == slot.id).limit(1)) is not None:
        raise ApiError('That space was just booked. Please pick another.', 409, 'space_taken')
    if db.session.scalar(conflict.where(Reservation.user_id == owner.id).limit(1)) is not None:
        raise ApiError('You already have a reservation or hold during that time.', 409, 'overlap')
    provider = current_app.config['PAYMENT_MODE']
    amount = lot.rate * (end - start) // 3600
    if amount and provider == 'disabled':
        raise ApiError('Checkout is not configured for paid parking. Ask the parking office or choose a free lot.', 503, 'payments_unavailable')
    if amount == 0:
        provider = 'free'
    expires = min(stamp + 10 * 60, end) if provider == 'demo' else min(stamp + 45 * 60, end)
    if provider == 'stripe' and expires < stamp + 31 * 60:
        raise ApiError('Choose a window ending at least 31 minutes from now to allow time for checkout.', 422)
    res = Reservation(reference='PKW-' + secrets.token_hex(5).upper(), user_id=owner.id, slot_id=slot.id,
                      start_at=start, end_at=end, expires_at=expires if amount else None,
                      status='pending' if amount else 'confirmed', plate=plate, created_at=stamp)
    db.session.add(res)
    db.session.flush()
    db.session.add(Payment(reservation_id=res.id, amount=amount, currency=current_app.config['CAMPUS_CURRENCY'],
                           provider=provider, status='pending' if amount else 'paid', created_at=stamp,
                           paid_at=stamp if not amount else None))
    owner.plate = plate
    bump_revision()
    db.session.commit()
    return jsonify(reservation=reservation_view(res)), 201


@bp.post('/reservations/<reference>/cancel')
@require_role('student')
def cancel_reservation(reference):
    begin_write()
    res = locked_reservation(reference, g.user.id)
    stamp = now()
    state = reservation_state(res, stamp)
    if state != 'pending' and not (state == 'confirmed' and stamp < res.start_at):
        raise ApiError('Only unpaid holds and confirmed future bookings can be cancelled.', 409, 'cannot_cancel')
    res.status = 'cancelled'
    if res.payment and res.payment.status == 'pending':
        res.payment.status = 'void'
    bump_revision()
    db.session.commit()
    return jsonify(reservation=reservation_view(res))


@bp.get('/reservations/<reference>/pass')
@require_role('student')
def pass_details(reference):
    res = owned_reference(reference)
    if reservation_state(res) not in ('confirmed', 'checked_in'):
        raise ApiError('A valid, confirmed reservation is needed for a QR pass.', 409, 'pass_unavailable')
    return jsonify(reservation=reservation_view(res), token=qr_token(res), qrUrl=f'/api/reservations/{res.reference}/qr')


@bp.get('/reservations/<reference>/qr')
@require_role('student')
def pass_image(reference):
    res = owned_reference(reference)
    if reservation_state(res) not in ('confirmed', 'checked_in'):
        raise ApiError('A valid, confirmed reservation is needed for a QR pass.', 409, 'pass_unavailable')
    buf = BytesIO()
    qrcode.make(qr_token(res), box_size=8, border=4).save(buf, format='PNG')
    buf.seek(0)
    return send_file(buf, mimetype='image/png', as_attachment=request.args.get('download') == '1',
                     download_name=f'{res.reference}-pass.png', max_age=0)


@bp.get('/payments')
@require_role('student')
def payments():
    rows = db.session.scalars(select(Payment).join(Reservation).where(Reservation.user_id == g.user.id)
                              .options(joinedload(Payment.reservation).joinedload(Reservation.slot).joinedload(Slot.lot))
                              .order_by(Payment.created_at.desc(), Payment.id.desc()).limit(200))
    return jsonify(payments=[payment_view(item) for item in rows])


@bp.get('/payments/<reference>/receipt')
@require_role('student')
def receipt(reference):
    res = owned_reference(reference)
    if res.payment is None or res.payment.status not in ('paid', 'refunded', 'refund_due'):
        raise ApiError('A receipt is available once payment is recorded.', 404, 'not_found')
    p = payment_view(res.payment, res)
    mode = 'Demo — no funds were collected' if p['provider'] == 'demo' else p['provider'].title()
    amount = p['amount']
    lines = ['Parkway · Parking receipt', current_app.config['CAMPUS_NAME'], '', f'Receipt: {p["id"]}',
             f'Reservation: {reference}', f'Parking: {res.slot.lot.name} · {res.slot.code}',
             f'Amount: {p["currency"]} {amount // 100}.{amount % 100:02d}', f'Status: {p["status"].replace("_", " ").title()}',
             f'Method: {mode}', f'Payment recorded: {p["paidAt"] or "—"}', '']
    return send_file(BytesIO('\n'.join(lines).encode()), mimetype='text/plain', as_attachment=True,
                     download_name=f'{p["id"]}-receipt.txt', max_age=0)


@bp.get('/student/notifications')
@require_role('student')
def notifications():
    stamp = now()
    upcoming = db.session.scalars(select(Reservation).where(Reservation.user_id == g.user.id,
                                                           Reservation.status.in_(('pending', 'confirmed', 'checked_in')),
                                                           Reservation.end_at > stamp)
                                  .options(joinedload(Reservation.slot).joinedload(Slot.lot))
                                  .order_by(Reservation.start_at).limit(12)).all()
    items = []
    for res in upcoming:
        state = reservation_state(res, stamp)
        if state != 'expired':
            items.append({'id': f'{res.reference}:{state}', 'kind': 'booking', 'reference': res.reference,
                          'title': 'Finish your reservation' if state == 'pending' else 'Parking reservation',
                          'text': res.slot.lot.name + ' · ' + res.slot.code, 'date': iso(res.start_at)})
    rows = db.session.scalars(select(Violation).join(Reservation, Reservation.id == Violation.reservation_id)
                              .where(Reservation.user_id == g.user.id, Violation.resolved_at.is_(None))
                              .options(joinedload(Violation.lot), joinedload(Violation.slot))
                              .order_by(Violation.created_at.desc()).limit(8))
    for v in rows:
        row = violation_view(v)
        items.append({'id': f'violation:{row["id"]}', 'kind': 'violation', 'title': row['category'],
                      'text': f'{row["lot"]} · {row["plate"]}', 'date': row['createdAt'], 'violation': row})
    return jsonify(notifications=items[:12])
