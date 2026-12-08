"""Initial campus parking lots and slots without fake demo records."""
from sqlalchemy import select

from .domain import bump_revision
from .models import Lot, Revision, Slot, db

DEMO_EMAILS = {'student': '', 'staff': ''}


def seed_demo():
    if db.session.scalar(select(Lot.id).limit(1)):
        return
    campus_lots = [
        ('north-quad', 'North Quad Lot', 'Near the Student Center', 'Outdoor lot', 'violet', 3000, 'N', 30),
        ('library-deck', 'Library Deck', 'Next to the Main Library', 'Covered garage', 'sky', 4500, 'L', 24),
        ('sports-complex', 'Sports Complex', 'Behind the Athletics Center', 'Outdoor lot', 'mint', 2500, 'S', 20),
    ]
    for slug, name, location, kind, theme, rate, prefix, total in campus_lots:
        lot = Lot(slug=slug, name=name, location=location, kind=kind, theme=theme, rate=rate)
        db.session.add(lot)
        db.session.flush()
        slots = [
            Slot(lot_id=lot.id, code=f'{prefix}-{i:02d}', kind='Accessible' if i in (1, 2) else 'Standard')
            for i in range(1, total + 1)
        ]
        db.session.add_all(slots)
    if db.session.get(Revision, 1) is not None:
        bump_revision()
    db.session.commit()
