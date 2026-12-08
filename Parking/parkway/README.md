# Parkway Campus Parking

Parkway is a Flask parking management system for a college campus. Students can check availability for a time window, reserve a specific space, pay, and show a QR pass at the gate. Parking staff have a separate console for entry and exit, lot inventory, and violation reports.

The student app is a **progressive web app (PWA)**. It uses the same Flask service as the desktop portal, and can be installed on iOS or Android from the browser. It is not a native App Store or Play Store build. Booking and loading passes require a connection; a student can download a QR image in advance.

## Run the demo

Use Python 3.13:

```sh
python -m venv .venv
source .venv/bin/activate          # Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
flask --app app run --port 8000
```

Open `http://localhost:8000`. The default local configuration creates a SQLite database at `instance/parkway.sqlite3` and opens the fictional Northwood University campus as a student. No external credentials, real cards, or network services are required for the demo.

1. On **Find parking**, keep the default arrival time (the next 15-minute boundary), pick a lot, select an open space, and choose **Continue to payment** → **Confirm demo payment**. The QR pass appears after confirmation.
2. Copy the pass code. Switch to **Staff console** using the sidebar or account menu. Paste it into **Manual pass code** and click **Verify entry**. A repeat entry is rejected. Use **Check out** to record departure. If a demo pass was booked for a later time, entry opens 15 minutes before that time.
3. In **Lot inventory**, add or edit lots and spaces, or temporarily close a space without an active or future booking. In **Violations**, record, search, and resolve a report. Reports for a matched current booking also appear in the student's notifications.
4. Switch back to **Student view** for your reservations, passes, and payment receipts. The **Install app** menu explains iOS and Android installation from an HTTPS deployment.

The two shared demo accounts and all records are fictional. If you want a clean demo, stop the app and remove only the local `instance/parkway.sqlite3` demo file, then restart. Do not expose demo mode as a live campus system.

## Deploy on Heroku

The repository includes `.python-version`, a `Procfile` with a migration release phase, and an `app.json` for Heroku app setup. The live preview is not a Heroku deployment. These steps require an authenticated Heroku account and create billable Heroku resources; review the dyno and Postgres plan prices first.

### 1. Provision and publish

Unzip the source, enter the `parkway` directory, and authenticate using the [Heroku CLI](https://devcenter.heroku.com/articles/heroku-cli). Run the following from a Bash-compatible shell. Pick a globally unique app name.

```sh
heroku login
APP=your-unique-parkway-name

git init -b main
git add .
git commit -m 'Deploy Parkway campus parking'
heroku create "$APP"
heroku addons:create heroku-postgresql:essential-0 --app "$APP"
heroku pg:wait --app "$APP"

heroku config:set --app "$APP" \
  APP_ENV=production DEMO_MODE=0 AUTO_INIT=0 PAYMENT_MODE=disabled \
  SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')" \
  CAMPUS_NAME='Your University' CAMPUS_TIMEZONE=Asia/Kolkata CAMPUS_CURRENCY=INR

git push heroku HEAD:main
heroku ps:scale web=1 --app "$APP"
heroku open /healthz --app "$APP"
```

`/healthz` should return `{"status":"ok"}`. Heroku provisions `DATABASE_URL` automatically; do not replace it with a local file. Alembic migrates the Postgres database in the release phase before Gunicorn starts. The production app starts with no demo data, and only free reservations are enabled until Stripe is configured.

### 2. Create campus accounts and inventory

```sh
heroku run --app "$APP" -- flask --app app create-user --role staff
heroku run --app "$APP" -- flask --app app create-user --role student
heroku open --app "$APP"
```

Each command prompts for a name, email address, and password. Sign in as staff, open **Lot inventory**, and add your campus lots and spaces. Set an hourly rate of `0` to test the whole free booking and QR flow before enabling paid parking. Accounts are provisioned by the campus operator; there is no public self-signup.

### 3. Enable Stripe Checkout

Start in Stripe **test mode**. In Heroku, find the actual **Web URL** under `heroku info --app "$APP"`; keep any generated suffix. Create an endpoint in Stripe with that site's `/api/stripe/webhook` URL and subscribe to:

- `checkout.session.completed`
- `checkout.session.expired`
- `refund.created`
- `refund.updated`

In the Heroku Dashboard, set `PUBLIC_BASE_URL` to your app's HTTPS origin, `STRIPE_SECRET_KEY` to your Stripe test key, and `STRIPE_WEBHOOK_SECRET` to the endpoint's signing secret. Then set `PAYMENT_MODE=stripe`. Test a paid booking, wait for payment confirmation, and verify the gate flow. Only switch to live keys and a live webhook after confirming that your Stripe account supports the checkout currency and campus payment policy. Never put secrets in source control.

The browser returning from Stripe is not proof of payment: a signed matching webhook confirms it. Late payments on cancelled or expired holds are refunded via Stripe without reviving the booking. Monitor Stripe webhook errors and review any **Refund pending** records. Voluntary cancellations of confirmed bookings are not automatically refunded. Confirm that this policy fits your campus and applicable rules before launch.

### 4. Install on student phones

Share the HTTPS Heroku URL (or your campus domain). On iPhone, open it in Safari and use **Share → Add to Home Screen**. On Android, open it in Chrome and use **Install app** or **Add to Home screen**. Gate staff should open the app directly in an HTTPS tab and grant camera permission; **Manual pass code** works if a camera is unavailable or blocked.

## Operational details

- Books a single campus per deployment. `CAMPUS_NAME`, `CAMPUS_TIMEZONE` (an IANA zone), and `CAMPUS_CURRENCY` are configurable. Supported currencies: INR, USD, EUR, GBP, CAD, AUD, and SGD. Keep the currency stable for an operating campus.
- Availability counts cover the whole selected interval. The database serializes competing reservations so two students cannot book the same space for overlapping times. The portal subscribes to server-sent updates and polls as a fallback. A default demo hold lasts 10 minutes; Stripe holds can last up to 45 minutes.
- Entry uses a signed, single-use QR pass for a paid or free confirmed reservation. Staff check the vehicle registration shown by the gate result against the vehicle. Entry opens 15 minutes before the booking; a car still checked in after its end time blocks the space until checkout. No physical gate hardware is controlled by this application.
- Session cookies, CSRF-protected mutations, role checks, and authenticated pass and receipt downloads are enforced. The service worker caches only public interface assets. Provision separately restricted staff credentials and follow campus rules for retention of vehicle and violation data.
- SSE is intentionally capped per web worker (`SSE_LIMIT`, default 3); other clients fall back to five-second polling. Load-test and tune worker threads, database connections, and rate limits for your campus before broad rollout. Add campus SSO/MFA and monitoring where required.

## Tests and project layout

```sh
python -m pip install -r requirements-dev.txt
python -m pytest -q
```

The tests cover overlapping and concurrent bookings, hold expiry, payment and refund events with signed Stripe fixtures, QR entry replay protection, exit, violation tracking, inventory changes, live events, and account isolation. The Stripe tests do not contact Stripe.

| Path | Purpose |
| --- | --- |
| `parkway/__init__.py`, `app.py` | App factory, sessions, CLI, and WSGI entry point |
| `parkway/models.py`, `parkway/domain.py` | Schema, booking rules, QR signing, and transaction locks |
| `parkway/booking.py`, `parkway/checkout.py` | Student booking, real-time availability, and payments |
| `parkway/staff.py` | Staff gates, lots, and violations |
| `parkway/static/`, `parkway/templates/` | Responsive PWA and bundled assets |
| `migrations/`, `Procfile`, `app.json` | PostgreSQL migration and Heroku configuration |
| `tests/` | Automated tests |

Heroku references: Flask on Heroku [1](https://devcenter.heroku.com/articles/flask-memcache), [release phase](https://devcenter.heroku.com/articles/release-phase), [Python versions](https://devcenter.heroku.com/articles/python-runtimes).
