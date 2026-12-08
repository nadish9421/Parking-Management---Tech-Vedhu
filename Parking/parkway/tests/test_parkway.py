import hashlib
import hmac
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from types import SimpleNamespace

import pytest
from sqlalchemy import select
from werkzeug.security import generate_password_hash

from parkway import create_app
from parkway.domain import default_filters, local_datetime, now
from parkway.models import Reservation, User, db


@pytest.fixture()
def app(tmp_path):
    return create_app({'TESTING': True, 'PRODUCTION': False, 'SECRET_KEY': 'isolated-test-key-not-for-deployment',
                       'SQLALCHEMY_DATABASE_URI': f'sqlite:///{tmp_path}/parking.sqlite3', 'DEMO_MODE': True,
                       'AUTO_INIT': True, 'PAYMENT_MODE': 'demo', 'SESSION_COOKIE_SECURE': False,
                       'SESSION_COOKIE_SAMESITE': 'Lax', 'SESSION_COOKIE_PARTITIONED': False})


@pytest.fixture()
def student(app):
    client = app.test_client()
    assert client.get('/').status_code == 200
    return client


@pytest.fixture()
def staff(app):
    client = app.test_client()
    client.get('/')
    assert send(client, '/api/demo/switch', {'role': 'staff'}).status_code == 200
    return client


def send(client, path, data, method='POST'):
    with client.session_transaction() as session:
        token = session['csrf']
    return client.open(path, method=method, json=data, headers={'X-CSRF-Token': token})


def filters(app, day_offset=0, start=None, minutes=120):
    with app.app_context():
        vals = default_filters()
        if day_offset:
            date = (local_datetime(now()).date() + timedelta(days=day_offset)).isoformat()
            vals.update(date=date, time=start or '13:00')
        return {k: v for k, v in dict(vals, time=start or vals['time'], minutes=minutes).items() if k in ('date', 'time', 'minutes')}


def availability(student, params, index=0):
    result = student.get('/api/availability', query_string=params)
    assert result.status_code == 200, result.json
    lot = result.json['lots'][index]
    detail = student.get('/api/availability', query_string={**params, 'lot': lot['id']}).json['lots'][0]
    return detail


def booking(client, params, lot, index=0):
    return send(client, '/api/reservations', {**params, 'lotId': lot['id'], 'slotId': lot['slots'][index]['id'], 'plate': 'TN 30 AB 1284'})


def another_student(app):
    with app.app_context():
        user = User(name='Test Student', email='test.student@example.test', role='student', password_hash=generate_password_hash('test-long-password'))
        db.session.add(user)
        db.session.commit()
    client = app.test_client()
    client.get('/')
    assert send(client, '/api/auth/sign-in', {'email': 'Test.Student@example.test', 'password': 'test-long-password'}).status_code == 200
    return client


def test_seed_availability_and_pwa(app, student):
    assert student.get('/healthz').json == {'status': 'ok'}
    window = filters(app)
    response = student.get('/api/availability', query_string=window)
    assert response.status_code == 200
    lots = response.json['lots']
    assert [lot['total'] for lot in lots] == [30, 24, 20]
    assert [lot['available'] for lot in lots] == [18, 12, 4]
    assert [lot['rate'] for lot in lots] == [3000, 4500, 2500]
    manifest = json.loads(student.get('/static/manifest.webmanifest').data)
    assert manifest['display'] == 'standalone'
    assert student.get(manifest['icons'][1]['src']).mimetype == 'image/png'
    assert student.get('/sw.js').status_code == 200


def test_invalid_filter_values(app, student):
    values = filters(app)
    for override in [{'date': '2026-02-30'}, {'minutes': '59'}, {'time': '25:10'}, {'date': '2200-01-01'}, {'lot': 'null'}]:
        response = student.get('/api/availability', query_string={**values, **override})
        assert response.status_code == 400, response.json


def test_full_booking_to_gate_and_violation(app, student, staff):
    params = filters(app)
    lot = availability(student, params)
    r = booking(student, params, lot)
    assert r.status_code == 201, r.json
    reserved = r.json['reservation']
    ref = reserved['reference']
    assert reserved['status'] == 'pending' and not reserved['canPass']
    assert reserved['payment']['amount'] == 6000
    assert availability(student, params)['available'] == lot['available'] - 1
    assert student.get(f'/api/reservations/{ref}/pass').status_code == 409
    paid = send(student, f'/api/reservations/{ref}/checkout', {})
    assert paid.status_code == 200 and paid.json['reservation']['status'] == 'confirmed', paid.json
    repeat_checkout = send(student, f'/api/reservations/{ref}/checkout', {})
    assert repeat_checkout.json['reservation']['payment']['id'] == reserved['payment']['id']
    receipt = student.get(f'/api/payments/{ref}/receipt')
    assert receipt.status_code == 200 and b'no funds' in receipt.data
    pass_response = student.get(f'/api/reservations/{ref}/pass')
    assert pass_response.headers['Cache-Control'] == 'no-store'
    token = pass_response.json['token']
    image = student.get(f'/api/reservations/{ref}/qr')
    assert image.data.startswith(b'\x89PNG\r\n\x1a\n') and 'no-store' in image.headers['Cache-Control']
    assert send(student, '/api/staff/gate', {'token': token}).status_code == 403
    assert send(staff, '/api/staff/gate', {'token': f'{token}z'}).json['code'] == 'invalid_pass'
    entry = send(staff, '/api/staff/gate', {'token': token, 'action': 'entry'})
    assert entry.status_code == 200, entry.json
    assert entry.json['reservation']['status'] == 'checked_in'
    assert send(staff, '/api/staff/gate', {'token': token}).json['code'] == 'already_used'
    status = staff.get('/api/staff/gate').json
    assert status['checkedIn'] == 1 and status['events'][0]['action'] == 'entry'
    report = send(staff, '/api/staff/violations', {'plate': reserved['plate'], 'lotId': lot['id'], 'slotId': lot['slots'][0]['id'],
                                                 'category': 'Obstructed access', 'notes': 'Use the correct entrance.'})
    assert report.status_code == 201, report.json
    record = report.json['violation']
    assert record['status'] == 'open'
    assert student.get('/api/student/notifications').json['notifications'][-1]['violation']['id'] == record['id']
    assert staff.get('/api/staff/violations', query_string={'q':'TN 30 AB 1284', 'status':'open'}).json['violations'][0]['id'] == record['id']
    done = send(staff, f'/api/staff/violations/{record["id"]}/resolve', {'resolution':'Vehicle moved.'}, 'PATCH')
    assert done.json['violation']['status'] == 'resolved'
    checkout = send(staff, '/api/staff/gate', {'token': token, 'action': 'exit'})
    assert checkout.json['reservation']['status'] == 'completed'
    assert availability(student, params)['available'] == lot['available']
    assert send(staff, '/api/staff/gate', {'token': token, 'action': 'exit'}).status_code == 409
    assert student.get(f'/api/reservations/{ref}/pass').status_code == 409


def test_concurrent_bookings_never_double_book(app, student):
    second = another_student(app)
    window = filters(app)
    lot = availability(student, window)
    barrier = Barrier(2)
    def reserve(client):
        barrier.wait(timeout=3)
        return booking(client, window, lot)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(reserve, student)
        other = pool.submit(reserve, second)
        outcomes = sorted((first.result(), other.result()), key=lambda result: result.status_code)
    assert [r.status_code for r in outcomes] == [201, 409]
    assert outcomes[1].json['code'] == 'space_taken'
    assert availability(student, window)['available'] == lot['available'] - 1


def test_student_overlap_adjacent_windows_and_too_early(app, student, staff):
    window = filters(app, day_offset=2, start='09:00', minutes=60)
    lot = availability(student, window)
    first = booking(student, window, lot).json['reservation']['reference']
    assert booking(student, window, availability(student, window, 1)).json['code'] == 'overlap'
    later = filters(app, day_offset=2, start='10:00', minutes=60)
    assert booking(student, later, lot).status_code == 201
    send(student, f'/api/reservations/{first}/checkout', {})
    token = student.get(f'/api/reservations/{first}/pass').json['token']
    assert send(staff, '/api/staff/gate', {'token': token}).json['code'] == 'too_early'


def test_cancellation_and_hold_expiry_release_space(app, student):
    window = filters(app, day_offset=2)
    lot = availability(student, window)
    reference = booking(student, window, lot).json['reservation']['reference']
    r = send(student, f'/api/reservations/{reference}/cancel', {})
    assert r.json['reservation']['payment']['status'] == 'void'
    assert availability(student, window)['available'] == lot['available']
    next_ref = booking(student, window, lot).json['reservation']['reference']
    with app.app_context():
        res = db.session.scalar(select(Reservation).where(Reservation.reference==next_ref))
        res.expires_at = now() - 5
        db.session.commit()
    assert student.get(f'/api/reservations/{next_ref}').json['reservation']['status'] == 'expired'
    assert availability(student, window)['available'] == lot['available']
    assert send(student, f'/api/reservations/{next_ref}/checkout', {}).status_code == 409


def test_staff_inventory_and_free_booking(app, student, staff):
    created = send(staff, '/api/staff/lots', {'name':'Engineering Lot', 'location':'Engineering block', 'kind':'Outdoor lot',
                                          'rate':0, 'theme':'mint', 'count':2, 'prefix':'E'})
    assert created.status_code == 201, created.json
    lot_id = created.json['lot']['id']
    a, b = [slot['id'] for slot in created.json['lot']['slots']]
    assert send(staff, f'/api/staff/lots/{lot_id}/slots', {'code':'E-03', 'kind':'EV charging'}).status_code == 201
    assert send(staff, f'/api/staff/slots/{a}', {'enabled':False}, 'PATCH').status_code == 200
    window = filters(app)
    detail = availability(student, window, 3)
    assert detail['available'] == 2 and detail['total'] == 3
    booked = send(student, '/api/reservations', {**window, 'lotId': lot_id, 'slotId': b, 'plate':'TN20XY9101'})
    assert booked.status_code == 201 and booked.json['reservation']['status'] == 'confirmed', booked.json
    assert booked.json['reservation']['payment']['provider'] == 'free'
    assert send(staff, f'/api/staff/slots/{b}', {'enabled':False}, 'PATCH').json['code'] == 'space_reserved'
    assert send(staff, f'/api/staff/slots/{a}', {'enabled':True}, 'PATCH').json['slot']['enabled'] is True


def test_privacy_auth_and_csrf(app, student):
    other = another_student(app)
    assert other.get('/api/reservations/PKW-NW1042').status_code == 404
    assert other.get('/api/reservations/PKW-NW1042/qr').status_code == 404
    assert other.get('/api/payments/PKW-NW1042/receipt').status_code == 404
    assert student.get('/api/staff/violations').status_code == 403
    assert student.post('/api/demo/switch', json={'role':'staff'}).json['code'] == 'csrf'
    assert send(student,'/api/profile', {'plate': 'TN-42 JL 1000'}, 'PATCH').json['user']['plate'] == 'TN42JL1000'
    assert send(student,'/api/auth/sign-out', {}).status_code == 200
    assert student.get('/api/availability').status_code == 401
    assert student.get('/signin').status_code == 200


def test_live_event_stream(student):
    response = student.get('/api/live', buffered=False)
    assert response.content_type.startswith('text/event-stream')
    try:
        stream = iter(response.response)
        assert b'connected' in next(stream)
        assert b'event: availability' in next(stream)
    finally:
        response.close()


def stripe_settings(app, monkeypatch, refunded):
    app.config.update(PAYMENT_MODE='stripe', STRIPE_WEBHOOK_SECRET='whsec_fixture', STRIPE_SECRET_KEY='sk_test_fixture',
                      PUBLIC_BASE_URL='http://localhost:8000')
    def make_session(params, options):
        assert params['metadata']['parkway_reservation'] == params['client_reference_id']
        assert options['idempotency_key'].endswith(params['client_reference_id'])
        return SimpleNamespace(id='cs_test_parkway',url='https://checkout.stripe.test/pay')
    def make_refund(params, options):
        refunded.append(params['payment_intent'])
        return SimpleNamespace(status='succeeded')
    virtual = SimpleNamespace(v1=SimpleNamespace(checkout=SimpleNamespace(sessions=SimpleNamespace(create=make_session)),
                                               refunds=SimpleNamespace(create=make_refund)))
    monkeypatch.setattr('parkway.checkout.stripe_client', lambda: virtual)


def send_event(client, ref, amount, event_type='checkout.session.completed', intent='pi_test_parkway', valid=True):
    event = {'id': 'evt_test_parkway', 'object':'event','type':event_type, 'data':{'object':{
        'id':'cs_test_parkway', 'payment_intent':intent,'client_reference_id':ref,'amount_total':amount,'currency':'inr',
        'payment_status':'paid','metadata':{'parkway_reservation':ref}}}}
    payload = json.dumps(event)
    ts = str(now())
    sig = hmac.new(b'whsec_fixture', (ts+'.'+payload).encode(), hashlib.sha256).hexdigest()
    return client.post('/api/stripe/webhook',data=payload,content_type='application/json',headers={'Stripe-Signature':f't={ts},v1={sig if valid else "x"}'})


def test_stripe_requires_matching_signed_payment_and_is_idempotent(app, student, monkeypatch):
    refunded = []
    stripe_settings(app, monkeypatch, refunded)
    window = filters(app)
    lot = availability(student, window)
    result = booking(student, window, lot)
    ref = result.json['reservation']['reference']
    assert send(student, f'/api/reservations/{ref}/checkout', {}).json['checkoutUrl'].startswith('https://')
    assert student.get(f'/api/reservations/{ref}/pass').status_code == 409
    assert send_event(student, ref, 6000, valid=False).status_code == 400
    assert send_event(student, ref, 2000).status_code == 200  # wrong amount, ignored
    assert student.get(f'/api/reservations/{ref}').json['reservation']['status'] == 'pending'
    assert send_event(student, ref, 6000).status_code == 200
    assert send_event(student, ref, 6000).status_code == 200
    assert student.get(f'/api/reservations/{ref}/pass').status_code == 200
    assert not refunded


def test_stripe_late_payment_is_refunded_without_reviving_hold(app, student, monkeypatch):
    refunded = []
    stripe_settings(app, monkeypatch, refunded)
    window = filters(app)
    lot = availability(student, window)
    ref = booking(student, window, lot).json['reservation']['reference']
    assert send(student, f'/api/reservations/{ref}/checkout', {}).status_code == 200
    assert send(student, f'/api/reservations/{ref}/cancel', {}).status_code == 200
    assert send_event(student, ref, 6000).status_code == 200
    assert send_event(student, ref, 6000).status_code == 200
    result = student.get(f'/api/reservations/{ref}').json['reservation']
    assert result['status'] == 'cancelled' and result['payment']['status'] == 'refunded'
    assert refunded == ['pi_test_parkway']
