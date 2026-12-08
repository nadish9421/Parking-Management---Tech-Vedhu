"""Booking policy, locking primitives, QR signing and shared serialization."""
import re
import secrets
import time
from datetime import date, datetime, time as clock, timedelta, timezone
from zoneinfo import ZoneInfo

from flask import current_app, g, request, session
from functools import wraps
from itsdangerous import BadData, URLSafeSerializer
from sqlalchemy import and_, or_, select, text, update

from .models import Lot, Reservation, Revision, Slot, db

DURATIONS = (60, 120, 180, 240, 360, 480)
BOOKING_DAYS = 14
EARLY_ENTRY = 15 * 60
VIOLATION_TYPES = ('No valid permit', 'Overstay', 'Unauthorized space', 'Obstructed access', 'Other')
SLOT_TYPES = ('Standard', 'Accessible', 'EV charging')


class ApiError(Exception):
    def __init__(self, message, status=400, code='invalid_request'):
        self.message, self.status, self.code = message, status, code


def now():
    return int(time.time())


def campus_tz():
    return ZoneInfo(current_app.config['CAMPUS_TIMEZONE'])


def local_datetime(timestamp):
    return datetime.fromtimestamp(timestamp, campus_tz())


def iso(timestamp):
    return local_datetime(timestamp).isoformat() if timestamp is not None else None


def default_filters():
    here = local_datetime(now())
    rounded = here.replace(second=0, microsecond=0) + timedelta(minutes=(15 - here.minute % 15))
    rounded = datetime.fromtimestamp(rounded.timestamp(), campus_tz())
    return {'date': rounded.date().isoformat(), 'time': rounded.strftime('%H:%M'), 'minutes': 120,
            'minDate': here.date().isoformat(), 'maxDate': (here.date() + timedelta(days=BOOKING_DAYS)).isoformat()}


def parse_window(values, for_booking=False):
    d = values.get('date')
    t = values.get('time')
    duration = values.get('minutes')
    try:
        if not isinstance(d, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', d):
            raise ValueError
        if not isinstance(t, str) or not re.fullmatch(r'\d{2}:\d{2}', t):
            raise ValueError
        if not isinstance(duration, (str, int)) or isinstance(duration, bool):
            raise ValueError
        minutes = int(duration)
        local = datetime.combine(date.fromisoformat(d), clock.fromisoformat(t), campus_tz())
        if minutes not in DURATIONS:
            raise ValueError
        start = int(local.timestamp())
        if datetime.fromtimestamp(start, local.tzinfo).replace(tzinfo=None) != local.replace(tzinfo=None):
            raise ValueError
    except (ValueError, OverflowError):
        raise ApiError('Choose a valid date, arrival time, and duration.') from None
    stamp = now()
    today = local_datetime(stamp).date()
    if local.date() < today or local.date() > today + timedelta(days=BOOKING_DAYS):
        raise ApiError('Pick a date within the next 14 days.')
    end = start + minutes * 60
    if (for_booking and start < (stamp // 60) * 60) or end <= stamp:
        raise ApiError('That time has passed. Choose a later arrival time.', 422, 'past_window')
    return start, end


def payload():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError('A JSON object is required.')
    return data


def positive_id(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ApiError(f'Choose a valid {name}.')
    try:
        number = int(value)
    except ValueError:
        raise ApiError(f'Choose a valid {name}.') from None
    if not 0 < number < 2_147_483_647:
        raise ApiError(f'Choose a valid {name}.')
    return number


def clean_text(value, length, label, required=False):
    if not isinstance(value, str) or len(value.strip()) > length or (required and not value.strip()):
        raise ApiError(f'{label} must be {"1–" if required else "at most "}{length} characters.')
    return value.strip()


def normalize_plate(value):
    if not isinstance(value, str):
        raise ApiError('Enter a valid vehicle registration number.')
    value = re.sub(r'[ -]+', '', value.strip().upper())
    if not re.fullmatch(r'[A-Z0-9]{3,15}', value):
        raise ApiError('Enter a registration number with 3–15 letters and digits.')
    return value


def require_role(*roles):
    def decorate(func):
        @wraps(func)
        def wrapped(*args, **kwargs):
            if g.user is None:
                raise ApiError('Please sign in to continue.', 401, 'sign_in')
            if roles and g.user.role not in roles:
                raise ApiError('Your account does not have access to this action.', 403, 'forbidden')
            return func(*args, **kwargs)
        return wrapped
    return decorate


def csrf_token():
    if 'csrf' not in session:
        session['csrf'] = secrets.token_urlsafe(32)
    return session['csrf']


def begin_write():
    # SQLite has no row-level locks. Reserve its write lock before reading any
    # state involved in a booking decision. PostgreSQL locks the lot row below.
    if db.engine.dialect.name == 'sqlite':
        db.session.execute(text('BEGIN IMMEDIATE'))


def lock_lot(lot_id):
    lot = db.session.scalar(select(Lot).where(Lot.id == lot_id).with_for_update())
    if lot is None:
        raise ApiError('That parking lot was not found.', 404, 'not_found')
    return lot


def locked_reservation(reference, owner_id=None):
    q = select(Reservation.id, Slot.lot_id).join(Slot, Slot.id == Reservation.slot_id)
    q = q.where(Reservation.reference == reference)
    if owner_id is not None:
        q = q.where(Reservation.user_id == owner_id)
    found = db.session.execute(q).one_or_none()
    if found is None:
        raise ApiError('The reservation was not found.', 404, 'not_found')
    lock_lot(found.lot_id)
    return db.session.scalar(select(Reservation).where(Reservation.id == found.id).with_for_update())


def bump_revision():
    db.session.execute(update(Revision).where(Revision.id == 1).values(version=Revision.version + 1))


def active_overlap(start, end, stamp):
    overlaps = and_(Reservation.start_at < end, Reservation.end_at > start)
    return or_(
        and_(overlaps, Reservation.status == 'pending', Reservation.expires_at > stamp),
        and_(overlaps, Reservation.status == 'confirmed'),
        and_(Reservation.status == 'checked_in', or_(overlaps, Reservation.end_at <= stamp)),
    )


def lot_summary(start, end, lot_id=None):
    stamp = now()
    lots_query = select(Lot).order_by(Lot.id)
    slots_query = select(Slot).order_by(Slot.code)
    if lot_id is not None:
        lots_query = lots_query.where(Lot.id == lot_id)
        slots_query = slots_query.where(Slot.lot_id == lot_id)
    lots = db.session.scalars(lots_query).all()
    if lot_id is not None and not lots:
        raise ApiError('That parking lot was not found.', 404, 'not_found')
    blocked_q = select(Reservation.slot_id).where(active_overlap(start, end, stamp))
    if lot_id is not None:
        blocked_q = blocked_q.join(Slot, Slot.id == Reservation.slot_id).where(Slot.lot_id == lot_id)
    blocked = set(db.session.scalars(blocked_q))
    groups = {lot.id: [] for lot in lots}
    for slot in db.session.scalars(slots_query):
        groups[slot.lot_id].append(slot)
    summaries = []
    for lot in lots:
        free = [slot for slot in groups[lot.id] if slot.enabled and slot.id not in blocked]
        total = len(groups[lot.id])
        summary = {'id': lot.id, 'name': lot.name, 'slug': lot.slug, 'location': lot.location,
                   'kind': lot.kind, 'theme': lot.theme, 'rate': lot.rate, 'total': total, 'available': len(free),
                   'closed': sum(not slot.enabled for slot in groups[lot.id])}
        if lot_id is not None:
            summary['slots'] = [{'id': slot.id, 'code': slot.code, 'kind': slot.kind} for slot in free]
        summaries.append(summary)
    return summaries


def reservation_state(res, stamp=None):
    stamp = now() if stamp is None else stamp
    if (res.status == 'pending' and res.expires_at <= stamp) or (res.status == 'confirmed' and res.end_at <= stamp):
        return 'expired'
    return res.status


def payment_view(payment, reservation=None):
    res = reservation or payment.reservation
    state = payment.status
    if state == 'pending' and reservation_state(res) == 'expired':
        state = 'void'
    return {'id': f'PAY-{payment.id:06d}', 'reference': res.reference, 'lot': res.slot.lot.name,
            'amount': payment.amount, 'currency': payment.currency, 'status': state,
            'provider': payment.provider, 'createdAt': iso(payment.created_at), 'paidAt': iso(payment.paid_at)}


def reservation_view(res):
    state = reservation_state(res)
    return {'reference': res.reference, 'status': state, 'lot': res.slot.lot.name, 'theme': res.slot.lot.theme,
            'location': res.slot.lot.location, 'slot': res.slot.code, 'plate': res.plate, 'start': iso(res.start_at),
            'end': iso(res.end_at), 'expiresAt': iso(res.expires_at), 'checkIn': iso(res.in_at), 'checkOut': iso(res.out_at),
            'canCancel': state == 'pending' or (state == 'confirmed' and now() < res.start_at),
            'canPass': state in ('confirmed', 'checked_in'), 'earlyEntryMinutes': EARLY_ENTRY // 60,
            'payment': payment_view(res.payment, res) if res.payment else None}


def violation_view(row):
    return {'id': row.id, 'plate': row.plate, 'lot': row.lot.name, 'slot': row.slot.code if row.slot else None,
            'category': row.category, 'notes': row.notes, 'resolution': row.resolution, 'createdAt': iso(row.created_at),
            'resolvedAt': iso(row.resolved_at), 'status': 'resolved' if row.resolved_at else 'open'}


def signer():
    return URLSafeSerializer(current_app.config['SECRET_KEY'], salt='parkway-gate-pass-v1')


def qr_token(res):
    return 'PKWY:' + signer().dumps({'r': res.reference})


def decode_pass(token):
    try:
        if not isinstance(token, str) or not token.startswith('PKWY:') or len(token) > 320:
            raise BadData('invalid token')
        data = signer().loads(token[5:])
        ref = data['r']
        if not isinstance(ref, str) or not re.fullmatch(r'PKW-[A-Z0-9]{5,20}', ref):
            raise BadData('invalid reference')
        return ref
    except (BadData, KeyError, TypeError):
        raise ApiError('This QR pass is not recognized.', 422, 'invalid_pass') from None
