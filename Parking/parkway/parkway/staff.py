"""Parking staff tools: gate decisions, inventory and violation records."""
import re

from flask import Blueprint, g, jsonify, request
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from .domain import (ApiError, EARLY_ENTRY, SLOT_TYPES, VIOLATION_TYPES, active_overlap, begin_write,
                     bump_revision, clean_text, decode_pass, iso, lock_lot, locked_reservation, normalize_plate,
                     now, payload, positive_id, require_role, reservation_state, reservation_view, violation_view)
from .models import GateEvent, Lot, Reservation, Slot, Violation, db

bp = Blueprint('staff', __name__, url_prefix='/api/staff')
THEMES = ('violet', 'sky', 'mint')


def lot_view(lot, slots=()):
    return {'id': lot.id, 'name': lot.name, 'slug': lot.slug, 'location': lot.location, 'kind': lot.kind,
            'theme': lot.theme, 'rate': lot.rate, 'total': len(slots), 'open': sum(s.enabled for s in slots),
            'slots': [{'id': s.id, 'code': s.code, 'kind': s.kind, 'enabled': s.enabled} for s in slots]}


def record_gate(res, action, stamp):
    db.session.add(GateEvent(reservation_id=res.id, staff_id=g.user.id, action=action, created_at=stamp))
    bump_revision()
    db.session.commit()
    return jsonify(reservation=reservation_view(res), action=action)


def leave(res, stamp):
    if res.status != 'checked_in':
        raise ApiError('There is no active check-in for this vehicle.', 409, 'no_active_check_in')
    res.status, res.out_at = 'completed', stamp
    return record_gate(res, 'exit', stamp)


@bp.post('/gate')
@require_role('staff')
def gate():
    data = payload()
    raw = data.get('token')
    action = data.get('action', 'entry')
    if action not in ('entry', 'exit'):
        raise ApiError('Choose entry or exit.')
    ref = decode_pass(raw.strip() if isinstance(raw, str) else raw)
    begin_write()
    res = locked_reservation(ref)
    stamp = now()
    if action == 'exit':
        return leave(res, stamp)
    if res.status in ('checked_in', 'completed'):
        raise ApiError('This pass has already been used for entry.', 409, 'already_used')
    if reservation_state(res, stamp) != 'confirmed' or not res.payment or res.payment.status != 'paid':
        raise ApiError('This pass does not have an active, paid reservation.', 409, 'not_confirmed')
    if stamp < res.start_at - EARLY_ENTRY:
        raise ApiError('This pass is not valid yet. Entry opens 15 minutes before arrival time.', 409, 'too_early')
    if not res.slot.enabled:
        raise ApiError('This space is closed. Ask the parking office for assistance.', 409, 'space_closed')
    collision = db.session.scalar(select(Reservation.id).where(Reservation.slot_id == res.slot_id,
        Reservation.id != res.id, or_(Reservation.status == 'checked_in', and_(Reservation.status == 'confirmed',
        Reservation.start_at <= stamp, Reservation.end_at > stamp))).limit(1))
    if collision:
        raise ApiError('Another vehicle still has use of that space. Verify with the parking office.', 409, 'space_occupied')
    res.status, res.in_at = 'checked_in', stamp
    return record_gate(res, 'entry', stamp)


@bp.post('/gate/<reference>/exit')
@require_role('staff')
def manual_exit(reference):
    begin_write()
    return leave(locked_reservation(reference), now())


@bp.get('/gate')
@require_role('staff')
def gate_dashboard():
    stamp = now()
    active = db.session.scalars(select(Reservation).where(Reservation.status == 'checked_in').order_by(Reservation.in_at.desc()).limit(100))
    events = db.session.scalars(select(GateEvent).order_by(GateEvent.created_at.desc(), GateEvent.id.desc()).limit(15)).all()
    return jsonify(vehicles=[dict(reservation_view(item), overstay=item.end_at <= stamp) for item in active],
                   events=[{'id': ev.id, 'action': ev.action, 'time': iso(ev.created_at), 'reference': ev.reservation.reference,
                            'lot': ev.reservation.slot.lot.name, 'slot': ev.reservation.slot.code, 'plate': ev.reservation.plate} for ev in events],
                   checkedIn=db.session.scalar(select(func.count()).select_from(Reservation).where(Reservation.status == 'checked_in')),
                   overstays=db.session.scalar(select(func.count()).select_from(Reservation).where(Reservation.status == 'checked_in', Reservation.end_at <= stamp)),
                   openViolations=db.session.scalar(select(func.count()).select_from(Violation).where(Violation.resolved_at.is_(None))))


@bp.get('/lots')
@require_role('staff')
def inventory():
    groups = {}
    for slot in db.session.scalars(select(Slot).order_by(Slot.code)):
        groups.setdefault(slot.lot_id, []).append(slot)
    return jsonify(lots=[lot_view(lot, groups.get(lot.id, [])) for lot in db.session.scalars(select(Lot).order_by(Lot.id))])


def lot_fields(data):
    name = clean_text(data.get('name', ''), 100, 'Lot name', True)
    location = clean_text(data.get('location', ''), 160, 'Location', True)
    kind = clean_text(data.get('kind', ''), 60, 'Lot type', True)
    theme = data.get('theme', 'violet')
    amount = data.get('rate')
    if theme not in THEMES or type(amount) is not int or not 0 <= amount <= 100_000_000:
        raise ApiError('Enter a valid color and non-negative hourly price.')
    return dict(name=name, location=location, kind=kind, theme=theme, rate=amount)


@bp.post('/lots')
@require_role('staff')
def add_lot():
    data = payload()
    fields = lot_fields(data)
    count = data.get('count', 0)
    prefix = clean_text(data.get('prefix', 'P'), 6, 'Space prefix', True).upper()
    if type(count) is not int or not 0 <= count <= 250 or not re.fullmatch(r'[A-Z0-9]+', prefix):
        raise ApiError('Enter 0–250 initial spaces and a prefix of letters or digits.')
    slug = re.sub(r'[^a-z0-9]+', '-', fields['name'].lower()).strip('-')[:48].strip('-')
    if not slug:
        raise ApiError('Include a letter or number in the parking lot name.')
    begin_write()
    lot = Lot(slug=slug, **fields)
    db.session.add(lot)
    try:
        db.session.flush()
    except IntegrityError:
        raise ApiError('A lot with a similar name already exists.', 409, 'duplicate_lot') from None
    slots = [Slot(lot_id=lot.id, code=f'{prefix}-{i:02d}', kind='Standard') for i in range(1, count + 1)]
    db.session.add_all(slots)
    bump_revision()
    db.session.commit()
    return jsonify(lot=lot_view(lot, slots)), 201


@bp.patch('/lots/<int:lot_id>')
@require_role('staff')
def edit_lot(lot_id):
    fields = lot_fields(payload())
    begin_write()
    lot = lock_lot(lot_id)
    for key, value in fields.items():
        setattr(lot, key, value)
    bump_revision()
    db.session.commit()
    return jsonify(lot=lot_view(lot, db.session.scalars(select(Slot).where(Slot.lot_id == lot.id).order_by(Slot.code)).all()))


@bp.post('/lots/<int:lot_id>/slots')
@require_role('staff')
def add_slot(lot_id):
    data = payload()
    code = clean_text(data.get('code', ''), 16, 'Space code', True).upper()
    kind = data.get('kind', 'Standard')
    if kind not in SLOT_TYPES or not re.fullmatch(r'[A-Z0-9]+(?:-[A-Z0-9]+)*', code):
        raise ApiError('Use a space code such as A-12 and choose a valid type.')
    begin_write()
    lot = lock_lot(lot_id)
    slot = Slot(lot_id=lot.id, code=code, kind=kind)
    db.session.add(slot)
    try:
        db.session.flush()
    except IntegrityError:
        raise ApiError('That space code already exists in this lot.', 409, 'duplicate_space') from None
    bump_revision()
    db.session.commit()
    return jsonify(slot={'id': slot.id, 'code': slot.code, 'kind': slot.kind, 'enabled': slot.enabled}), 201


@bp.patch('/slots/<int:slot_id>')
@require_role('staff')
def set_slot(slot_id):
    enabled = payload().get('enabled')
    if type(enabled) is not bool:
        raise ApiError('Specify whether the space is open or closed.')
    begin_write()
    lot_id = db.session.scalar(select(Slot.lot_id).where(Slot.id == slot_id))
    if lot_id is None:
        raise ApiError('That parking space does not exist.', 404, 'not_found')
    lock_lot(lot_id)
    slot = db.session.get(Slot, slot_id)
    stamp = now()
    if not enabled and slot.enabled and db.session.scalar(select(Reservation.id).where(
            Reservation.slot_id == slot.id, active_overlap(stamp, 2**62, stamp)).limit(1)):
        raise ApiError('This space has an active or upcoming reservation. It cannot be closed yet.', 409, 'space_reserved')
    slot.enabled = enabled
    bump_revision()
    db.session.commit()
    return jsonify(slot={'id': slot.id, 'code': slot.code, 'kind': slot.kind, 'enabled': slot.enabled})


@bp.get('/violations')
@require_role('staff')
def violations():
    statement = select(Violation).options(joinedload(Violation.lot), joinedload(Violation.slot))
    status = request.args.get('status', 'all')
    if status == 'open':
        statement = statement.where(Violation.resolved_at.is_(None))
    elif status == 'resolved':
        statement = statement.where(Violation.resolved_at.is_not(None))
    search = request.args.get('q', '').strip()[:80]
    if search:
        statement = statement.where(or_(Violation.plate.icontains(search.replace(' ', '').replace('-', ''), autoescape=True),
                                         Violation.category.icontains(search, autoescape=True)))
    totals = db.session.execute(select(func.count(), func.count(Violation.resolved_at))).one()
    return jsonify(violations=[violation_view(row) for row in db.session.scalars(statement.order_by(Violation.created_at.desc(), Violation.id.desc()).limit(150))],
                   totals={'all': totals[0], 'open': totals[0] - totals[1], 'resolved': totals[1]})


@bp.post('/violations')
@require_role('staff')
def report():
    data = payload()
    plate = normalize_plate(data.get('plate'))
    notes = clean_text(data.get('notes', ''), 600, 'Notes')
    category = data.get('category')
    if category not in VIOLATION_TYPES:
        raise ApiError('Choose a violation category.')
    lot_id = positive_id(data.get('lotId'), 'parking lot')
    slot_id = positive_id(data.get('slotId'), 'space') if data.get('slotId') else None
    begin_write()
    lock_lot(lot_id)
    if slot_id and db.session.scalar(select(Slot.id).where(Slot.id == slot_id, Slot.lot_id == lot_id)) is None:
        raise ApiError('The space does not belong to this lot.')
    stamp = now()
    q = select(Reservation.id).join(Slot).where(Slot.lot_id == lot_id, Reservation.plate == plate,
            or_(Reservation.status == 'checked_in', and_(Reservation.status == 'confirmed', Reservation.start_at <= stamp, Reservation.end_at > stamp)))
    if slot_id:
        q = q.where(Reservation.slot_id == slot_id)
    linked = db.session.scalar(q.order_by(Reservation.start_at.desc()).limit(1))
    row = Violation(plate=plate, lot_id=lot_id, slot_id=slot_id, reservation_id=linked, staff_id=g.user.id,
                    category=category, notes=notes, created_at=stamp)
    db.session.add(row)
    db.session.commit()
    return jsonify(violation=violation_view(row)), 201


@bp.patch('/violations/<int:report_id>/resolve')
@require_role('staff')
def resolve(report_id):
    note = clean_text(payload().get('resolution', ''), 600, 'Resolution notes')
    begin_write()
    row = db.session.scalar(select(Violation).where(Violation.id == report_id).with_for_update())
    if row is None:
        raise ApiError('That report was not found.', 404, 'not_found')
    if row.resolved_at is not None:
        raise ApiError('This violation is already resolved.', 409, 'already_resolved')
    row.resolved_at, row.resolved_by, row.resolution = now(), g.user.id, note
    db.session.commit()
    return jsonify(violation=violation_view(row))
