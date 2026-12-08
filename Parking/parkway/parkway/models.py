"""Persistent records. All timestamps are Unix seconds; all prices are minor units."""
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import CheckConstraint, Index, UniqueConstraint
from sqlalchemy.orm import relationship


db = SQLAlchemy()


class User(db.Model):
    __tablename__ = 'users'
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(200), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=True)
    role = db.Column(db.String(12), nullable=False, default='student')
    plate = db.Column(db.String(18), nullable=False, default='')
    __table_args__ = (CheckConstraint("role IN ('student', 'staff')", name='ck_user_role'),)


class Lot(db.Model):
    __tablename__ = 'lots'
    id = db.Column(db.Integer, primary_key=True)
    slug = db.Column(db.String(48), unique=True, nullable=False)
    name = db.Column(db.String(100), nullable=False)
    location = db.Column(db.String(160), nullable=False)
    kind = db.Column(db.String(60), nullable=False)
    theme = db.Column(db.String(16), nullable=False, default='violet')
    rate = db.Column(db.Integer, nullable=False)
    __table_args__ = (CheckConstraint('rate >= 0', name='ck_lot_rate'),)


class Slot(db.Model):
    __tablename__ = 'slots'
    id = db.Column(db.Integer, primary_key=True)
    lot_id = db.Column(db.Integer, db.ForeignKey('lots.id'), nullable=False)
    code = db.Column(db.String(16), nullable=False)
    kind = db.Column(db.String(20), nullable=False, default='Standard')
    enabled = db.Column(db.Boolean, nullable=False, default=True)
    lot = relationship('Lot')
    __table_args__ = (UniqueConstraint('lot_id', 'code', name='uq_slot_lot_code'),)


class Reservation(db.Model):
    __tablename__ = 'reservations'
    id = db.Column(db.Integer, primary_key=True)
    reference = db.Column(db.String(24), unique=True, nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    slot_id = db.Column(db.Integer, db.ForeignKey('slots.id'), nullable=False)
    start_at = db.Column(db.BigInteger, nullable=False)
    end_at = db.Column(db.BigInteger, nullable=False)
    expires_at = db.Column(db.BigInteger, nullable=True)
    status = db.Column(db.String(20), nullable=False)
    plate = db.Column(db.String(18), nullable=False)
    created_at = db.Column(db.BigInteger, nullable=False)
    in_at = db.Column(db.BigInteger, nullable=True)
    out_at = db.Column(db.BigInteger, nullable=True)
    user = relationship('User')
    slot = relationship('Slot')
    payment = relationship('Payment', uselist=False, back_populates='reservation')
    __table_args__ = (
        Index('ix_reservation_space_window', 'slot_id', 'start_at', 'end_at'),
        Index('ix_reservation_user_window', 'user_id', 'start_at', 'end_at'),
        CheckConstraint('end_at > start_at', name='ck_reservation_window'),
        CheckConstraint("status IN ('pending', 'confirmed', 'checked_in', 'completed', 'cancelled', 'expired')", name='ck_reservation_status'),
    )


class Payment(db.Model):
    __tablename__ = 'payments'
    id = db.Column(db.Integer, primary_key=True)
    reservation_id = db.Column(db.Integer, db.ForeignKey('reservations.id'), unique=True, nullable=False)
    amount = db.Column(db.Integer, nullable=False)
    currency = db.Column(db.String(3), nullable=False)
    provider = db.Column(db.String(12), nullable=False)
    status = db.Column(db.String(20), nullable=False)
    created_at = db.Column(db.BigInteger, nullable=False)
    paid_at = db.Column(db.BigInteger, nullable=True)
    checkout_id = db.Column(db.String(220), unique=True, nullable=True)
    checkout_url = db.Column(db.String(1000), nullable=True)
    intent_id = db.Column(db.String(220), unique=True, nullable=True)
    reservation = relationship('Reservation', back_populates='payment')
    __table_args__ = (
        CheckConstraint('amount >= 0', name='ck_payment_amount'),
        CheckConstraint("status IN ('pending', 'paid', 'void', 'refund_due', 'refunded')", name='ck_payment_status'),
    )


class GateEvent(db.Model):
    __tablename__ = 'gate_events'
    id = db.Column(db.Integer, primary_key=True)
    reservation_id = db.Column(db.Integer, db.ForeignKey('reservations.id'), nullable=False, index=True)
    staff_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    action = db.Column(db.String(10), nullable=False)
    created_at = db.Column(db.BigInteger, nullable=False)
    reservation = relationship('Reservation')
    __table_args__ = (CheckConstraint("action IN ('entry', 'exit')", name='ck_gate_action'),)


class Violation(db.Model):
    __tablename__ = 'violations'
    id = db.Column(db.Integer, primary_key=True)
    plate = db.Column(db.String(18), nullable=False, index=True)
    lot_id = db.Column(db.Integer, db.ForeignKey('lots.id'), nullable=False)
    slot_id = db.Column(db.Integer, db.ForeignKey('slots.id'), nullable=True)
    reservation_id = db.Column(db.Integer, db.ForeignKey('reservations.id'), nullable=True)
    staff_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    resolved_by = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=True)
    category = db.Column(db.String(50), nullable=False)
    notes = db.Column(db.String(600), nullable=False, default='')
    resolution = db.Column(db.String(600), nullable=False, default='')
    created_at = db.Column(db.BigInteger, nullable=False)
    resolved_at = db.Column(db.BigInteger, nullable=True)
    lot = relationship('Lot')
    slot = relationship('Slot')


class Revision(db.Model):
    __tablename__ = 'availability_revision'
    id = db.Column(db.Integer, primary_key=True)
    version = db.Column(db.BigInteger, nullable=False, default=0)
