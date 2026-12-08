"""Flask application factory, web shell and campus account management."""
import hmac
import os
import re
from pathlib import Path
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import click
from dotenv import load_dotenv
from flask import Flask, g, jsonify, render_template, request, send_from_directory, session
from flask_migrate import Migrate
from sqlalchemy import event, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

from .domain import (ApiError, DURATIONS, SLOT_TYPES, VIOLATION_TYPES, clean_text, csrf_token, default_filters,
                     lot_summary, normalize_plate, parse_window, payload, require_role)
from .models import Revision, User, db
from .seed import DEMO_EMAILS, seed_demo

migrate = Migrate()
STUDENT_PAGES = ('/', '/reservations', '/payments', '/guide')
STAFF_PAGES = ('/staff', '/staff/lots', '/staff/violations')


def env_flag(name, default=False):
    return os.getenv(name, '1' if default else '0').lower() in ('1', 'true', 'yes')


def user_view(user):
    return {'id': user.id, 'name': user.name, 'email': user.email, 'role': user.role, 'plate': user.plate} if user else None


def create_app(config=None):
    load_dotenv()
    app = Flask(__name__)
    production = os.getenv('APP_ENV', 'development') == 'production'
    preview = env_flag('PARKWAY_PREVIEW') and not production
    demo = env_flag('DEMO_MODE', False)
    if not production:
        Path(app.instance_path).mkdir(parents=True, exist_ok=True)
    uri = os.getenv('DATABASE_URL') or 'sqlite:///' + str(Path(app.instance_path) / 'parkway.sqlite3')
    if uri.startswith(('postgres://', 'postgresql://')):
        uri = 'postgresql+psycopg://' + uri.split('://', 1)[1]
    app.config.from_mapping(
        SECRET_KEY=os.getenv('SECRET_KEY') or (None if production else 'local-demo-only-2Kp82f9v3c5tZA1m'),
        PRODUCTION=production, PREVIEW=preview, DEMO_MODE=demo, AUTO_INIT=env_flag('AUTO_INIT', not production),
        PAYMENT_MODE=os.getenv('PAYMENT_MODE', 'disabled' if production else 'demo'),
        SQLALCHEMY_DATABASE_URI=uri, SQLALCHEMY_TRACK_MODIFICATIONS=False,
        CAMPUS_NAME=os.getenv('CAMPUS_NAME', 'Campus Parking'),
        CAMPUS_TIMEZONE=os.getenv('CAMPUS_TIMEZONE', 'Asia/Kolkata'),
        CAMPUS_CURRENCY=os.getenv('CAMPUS_CURRENCY', 'INR').upper(),
        PUBLIC_BASE_URL=os.getenv('PUBLIC_BASE_URL', '').rstrip('/'),
        STRIPE_SECRET_KEY=os.getenv('STRIPE_SECRET_KEY', ''), STRIPE_WEBHOOK_SECRET=os.getenv('STRIPE_WEBHOOK_SECRET', ''),
        SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SECURE=production or preview,
        SESSION_COOKIE_SAMESITE='None' if preview else 'Lax', SESSION_COOKIE_PARTITIONED=preview,
        MAX_CONTENT_LENGTH=128 * 1024, SEND_FILE_MAX_AGE_DEFAULT=3600,
        SSE_LIMIT=int(os.getenv('SSE_LIMIT', '3')),
    )
    if config:
        app.config.update(config)
    prod = app.config['PRODUCTION']
    uri = make_url(app.config['SQLALCHEMY_DATABASE_URI'])
    if prod:
        if not app.config['SECRET_KEY'] or len(app.config['SECRET_KEY']) < 32 or app.config['SECRET_KEY'].startswith('local-demo-only-'):
            raise RuntimeError('Production requires an independent SECRET_KEY of at least 32 characters.')
        if uri.get_backend_name() != 'postgresql':
            raise RuntimeError('Production requires PostgreSQL via DATABASE_URL.')
        if app.config['DEMO_MODE'] or app.config['PAYMENT_MODE'] == 'demo' or app.config['AUTO_INIT']:
            raise RuntimeError('Production requires DEMO_MODE=0, non-demo payments, and AUTO_INIT=0.')
    ZoneInfo(app.config['CAMPUS_TIMEZONE'])
    if app.config['CAMPUS_CURRENCY'] not in {'INR', 'USD', 'GBP', 'EUR', 'CAD', 'AUD', 'SGD'}:
        raise RuntimeError('Set CAMPUS_CURRENCY to INR, USD, GBP, EUR, CAD, AUD, or SGD.')
    if app.config['PAYMENT_MODE'] not in ('demo', 'stripe', 'disabled'):
        raise RuntimeError('PAYMENT_MODE must be demo, stripe or disabled.')
    if app.config['PAYMENT_MODE'] == 'stripe':
        base = urlparse(app.config['PUBLIC_BASE_URL'])
        local = base.hostname in ('localhost', '127.0.0.1')
        if not base.netloc or base.path or base.query or base.fragment or not (base.scheme == 'https' or (local and not prod and base.scheme == 'http')):
            raise RuntimeError('Stripe checkout needs PUBLIC_BASE_URL, the canonical HTTPS deployment origin.')
        if not (app.config['STRIPE_SECRET_KEY'] and app.config['STRIPE_WEBHOOK_SECRET']):
            raise RuntimeError('Stripe checkout needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.')
    if uri.get_backend_name() == 'postgresql':
        app.config.setdefault('SQLALCHEMY_ENGINE_OPTIONS', {})
        app.config['SQLALCHEMY_ENGINE_OPTIONS'].update(pool_pre_ping=True, pool_size=3, max_overflow=3)
        if prod and 'sslmode' not in uri.query:
            app.config['SQLALCHEMY_DATABASE_URI'] = uri.update_query_dict({'sslmode': 'require'}).render_as_string(hide_password=False)
    if env_flag('TRUST_PROXY', prod or preview):
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    db.init_app(app)
    migrate.init_app(app, db)
    with app.app_context():
        if db.engine.dialect.name == 'sqlite':
            @event.listens_for(db.engine, 'connect')
            def sqlite_setup(connection, _):
                cur = connection.cursor()
                cur.execute('PRAGMA foreign_keys=ON')
                cur.execute('PRAGMA busy_timeout=10000')
                cur.close()
        if app.config['AUTO_INIT']:
            db.create_all()
            if db.session.get(Revision, 1) is None:
                db.session.add(Revision(id=1, version=0))
                db.session.commit()
            seed_demo()

    from .booking import bp as booking_bp, init_live
    from .staff import bp as staff_bp
    from .checkout import bp as checkout_bp
    app.register_blueprint(booking_bp)
    app.register_blueprint(staff_bp)
    app.register_blueprint(checkout_bp)
    init_live(app)

    @app.before_request
    def identity_and_csrf():
        if request.endpoint in ('static', 'health', 'service_worker', 'checkout.stripe_webhook'):
            return
        uid = session.get('uid')
        g.user = db.session.get(User, uid) if isinstance(uid, int) else None
        if request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
            supplied = request.headers.get('X-CSRF-Token', '')
            expected = session.get('csrf')
            if not expected or not hmac.compare_digest(supplied.encode(), expected.encode()):
                raise ApiError('Your session changed. Refresh the page and try again.', 403, 'csrf')

    @app.after_request
    def headers(response):
        if request.endpoint not in ('static', 'service_worker'):
            response.headers['Cache-Control'] = 'no-store, no-transform' if response.mimetype == 'text/event-stream' else 'no-store'
        response.headers.setdefault('X-Content-Type-Options', 'nosniff')
        response.headers.setdefault('Referrer-Policy', 'strict-origin-when-cross-origin')
        response.headers.setdefault('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
        csp = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
               "font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")
        if app.config['PRODUCTION']:
            csp += "; frame-ancestors 'none'"
            response.headers['Strict-Transport-Security'] = 'max-age=31536000'
        response.headers.setdefault('Content-Security-Policy', csp)
        return response

    @app.errorhandler(ApiError)
    def api_error(error):
        db.session.rollback()
        return jsonify(error=error.message, code=error.code), error.status

    @app.errorhandler(HTTPException)
    def http_error(error):
        if request.path.startswith('/api/'):
            return jsonify(error=error.description, code=error.name.lower().replace(' ', '_')), error.code
        return error

    @app.errorhandler(OperationalError)
    def db_error(error):
        app.logger.warning('Database unavailable: %s', type(error.orig).__name__)
        db.session.rollback()
        return jsonify(error='The parking database is temporarily unavailable. Please try again.', code='unavailable'), 503

    @app.get('/healthz')
    def health():
        ok = db.session.scalar(select(Revision.version).where(Revision.id == 1)) is not None
        return jsonify(status='ok' if ok else 'migrations_required'), 200 if ok else 503

    @app.get('/sw.js')
    def service_worker():
        return send_from_directory(app.static_folder, 'sw.js', mimetype='text/javascript', max_age=0)

    def shell():
        if app.config['DEMO_MODE'] and g.user is None and not session.get('signed_out'):
            g.user = db.session.scalar(select(User).where(User.email == DEMO_EMAILS['student']))
            if g.user:
                session['uid'] = g.user.id
        defaults = default_filters()
        first = None
        if g.user and g.user.role == 'student' and request.path in ('/', '/signin'):
            start, end = parse_window(defaults)
            first = lot_summary(start, end)
        boot = dict(user=user_view(g.user), demo=app.config['DEMO_MODE'], campus=app.config['CAMPUS_NAME'],
                    timezone=app.config['CAMPUS_TIMEZONE'], currency=app.config['CAMPUS_CURRENCY'],
                    paymentMode=app.config['PAYMENT_MODE'], csrf=csrf_token(), defaults=defaults, initialLots=first,
                    durations=DURATIONS, violationTypes=VIOLATION_TYPES, slotTypes=SLOT_TYPES)
        return render_template('index.html', boot=boot)

    for number, path in enumerate((*STUDENT_PAGES, *STAFF_PAGES, '/signin')):
        app.add_url_rule(path, f'page_{number}', shell, methods=['GET'])

    def new_session(user):
        session.clear()
        session['uid'] = user.id
        return jsonify(user=user_view(user), csrf=csrf_token())

    @app.post('/api/auth/sign-in')
    def sign_in():
        data = payload()
        email = clean_text(data.get('email', ''), 200, 'Email address', True).lower()
        password = clean_text(data.get('password', ''), 200, 'Password', True)
        user = db.session.scalar(select(User).where(User.email == email))
        if not user or not user.password_hash or not check_password_hash(user.password_hash, password):
            raise ApiError('That email and password did not match.', 401, 'invalid_login')
        return new_session(user)

    @app.post('/api/auth/sign-out')
    def sign_out():
        session.clear()
        session['signed_out'] = True
        return jsonify(user=None, csrf=csrf_token())

    @app.post('/api/demo/switch')
    def switch_demo():
        if not app.config['DEMO_MODE']:
            raise ApiError('Demo accounts are unavailable.', 404, 'not_found')
        role = payload().get('role')
        if role not in ('student', 'staff'):
            raise ApiError('Choose a demo role.')
        user = db.session.scalar(select(User).where(User.email == DEMO_EMAILS[role]))
        if not user:
            raise ApiError('Demo accounts have not been seeded.', 404, 'not_found')
        return new_session(user)

    @app.patch('/api/profile')
    @require_role('student')
    def update_profile():
        from .domain import begin_write
        plate = normalize_plate(payload().get('plate'))
        begin_write()
        g.user.plate = plate
        db.session.commit()
        return jsonify(user=user_view(g.user))

    @app.cli.command('seed-demo')
    def cli_seed_demo():
        if not app.config['DEMO_MODE'] or app.config['PRODUCTION']:
            raise click.ClickException('Demo data is only available in a demo environment.')
        seed_demo()
        click.echo('Fictional campus data ready.')

    @app.cli.command('create-user')
    @click.option('--name', prompt=True)
    @click.option('--email', prompt=True)
    @click.option('--role', type=click.Choice(['student', 'staff']), default='student', show_default=True)
    @click.password_option(confirmation_prompt=True)
    def create_user(name, email, role, password):
        name, email = name.strip(), email.strip().lower()
        if not name or len(name) > 100 or len(email) > 200 or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', email):
            raise click.ClickException('Enter a valid name and campus email address.')
        if not 12 <= len(password) <= 200 or password != password.strip():
            raise click.ClickException('Use 12–200 characters and no leading or trailing whitespace.')
        if db.session.scalar(select(User.id).where(User.email == email)):
            raise click.ClickException('That email already has an account.')
        db.session.add(User(name=name, email=email, role=role, password_hash=generate_password_hash(password)))
        db.session.commit()
        click.echo(f'Created {role} account for {email}.')

    return app
