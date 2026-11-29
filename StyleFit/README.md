# StyleFit

## AgentX Challenge 1 demo

The browser assistant searches the same in-stock products as the StyleFit Shop. It shows a provisional live match as filters arrive, updates it as the request changes, and lists available sizes when none was requested. Each card uses the store photo and links to its product page. `assistant/store_agent.py` reads the request as it comes in, and `assistant/agent_server.py` loads the product list from the Node app when a session starts. The benchmark is separate: it runs `../src/agent.py` against the Challenge 1 catalogue. The supplied brief says Rezolve Labs is required, while the team reports a later clarification saying it is not. See `../docs/competition-clarification.md` and check the competition portal for the current rule.

The shop seeds an in-stock Mehrin pink wrap dress in XS for ₹3,399, so the request `Gulabi Mehrin dress, XS, saadhe teen hazaar tak` has a real product to return. Existing local shop databases receive the item once on startup. The assistant maps the request to pink, Mehrin, dresses, XS and a ₹3,500 maximum. It accepts common voice transcript variants such as `Mehra` for Mehrin and `sade teen hazar` for the budget. The Brand filter is shown with the other understood filters.

Run the demo from this folder in two terminals. In terminal 1, start the Python bridge:

```sh
# Windows
python assistant/agent_server.py
# Ubuntu
python3 assistant/agent_server.py
```

```powershell
# Terminal 2
npm install
npm start
```

In terminal 2, run `npm install` once, then `npm start`. Open <http://localhost:3000/assistant.html> and type `olive dress`. Once the filters are recognized, the page shows a live match and its available sizes even though you did not request a size. Keep typing to refine it; press Enter to finish. Restart the Python bridge after changing its files. Stop both processes with Ctrl+C. You need Node.js 22.13+ and Python 3.9+.

Fashion storefront with AR try-on, customer accounts (email/password and Google), a merchant console
for products, inventory, orders and payments, and a provider-ready checkout.

The site used to be static HTML with `localStorage` "logins". It now runs on a small Node.js server
that owns accounts, sessions, the product catalogue, orders and payments. The page designs, routes
(`index.html`, `dashboard.html`, `product.html`, `cart.html`, ...) and the AR studio are unchanged.

```
StyleFit/
├── public/                 Website pages served by the Node app
│   ├── script.js           Shared front-end code (API client, cart, Google sign-in, page logic)
│   ├── merchant.js         Merchant login + dashboard
│   ├── ar-tryon.js         AR studio (unchanged logic; now waits for the live catalogue)
│   ├── pay-demo.html       Demo payment simulator (only active in demo mode)
│   └── checkout-success.html  Payment result page (shows only server-confirmed status)
├── server/                 Express API, sessions, validation, payments (never served to browsers)
├── tests/                  API tests (node:test) and browser end-to-end tests (Playwright)
├── data/                   Created at runtime: SQLite database + uploaded images (git-ignored)
├── .env.example            Configuration template (placeholders only)
└── package.json
```

## Requirements

- Node.js **22.13 or newer** (uses the built-in `node:sqlite`; no native modules or database server to install).

## Run it locally

```bash
cd StyleFit
npm install
cp .env.example .env            # Windows PowerShell: Copy-Item .env.example .env
npm start
```

On the first start (outside production) the server creates a merchant login `owner@stylefit.local` with a
random password, prints it in the terminal and saves it in `data/FIRST-MERCHANT-LOGIN.txt`. Sign in at
<http://localhost:3000/owner-login.html>, then change the password under **Account**. To create your own
merchant login instead: `npm run create-merchant -- --email owner@yourstore.com --name "Store Owner"`.
Set `AUTO_CREATE_MERCHANT=false` to turn the automatic login off.

Open <http://localhost:3000>. The database (`data/stylefit.db`) is created on first start and seeded
with the original 15 products, owned by store #1 ("StyleFit Atelier").

- Customer pages: `/index.html`, `/dashboard.html` (shop), `/login.html`, `/signup.html`, ...
- Merchant console: `/owner-login.html` → `/owner-dashboard.html`

The pages must be opened through the server (not by double-clicking the HTML files): sign-in, cart
pricing, checkout and the catalogue all come from the API.

`npm run dev` restarts the server on file changes.

## Environment variables

All configuration is read from environment variables (or `.env`). See `.env.example`.

| Variable | Required | Purpose |
|---|---|---|
| `BASE_URL` | yes in production | Public URL of the site, e.g. `https://shop.example.com`. Used for CSRF origin checks and payment redirect URLs. |
| `PORT` | no | Default `3000`. |
| `NODE_ENV` | production: `production` | Enables secure cookies/HSTS and disables demo payments. |
| `TRUST_PROXY` | behind a proxy | `true` when HTTPS is terminated by a reverse proxy/load balancer. |
| `GOOGLE_CLIENT_ID` | for Google sign-in | OAuth Web client ID (`…apps.googleusercontent.com`). Public value; **no client secret is used**. |
| `PAYMENT_PROVIDER` | no | `demo` (default when no Stripe key) or `stripe`. |
| `STRIPE_SECRET_KEY` | for Stripe | `sk_test_…` (test) or `sk_live_…` (live). Server only. |
| `STRIPE_WEBHOOK_SECRET` | for Stripe | `whsec_…` signing secret of your webhook endpoint. |
| `STRIPE_MODE` | for Stripe | `test` or `live`; must match the key type or the server refuses to start. |
| `ALLOW_LIVE_PAYMENTS` | for live charges | Must be `true` to start with live keys (also requires an `https://` `BASE_URL`). |
| `CURRENCY` | no | Default `usd`. |
| `MERCHANT_SESSION_IDLE_MINUTES` / `MERCHANT_SESSION_MAX_HOURS` | no | Defaults 30 min idle / 8 h absolute. |
| `CUSTOMER_SESSION_IDLE_MINUTES` / `CUSTOMER_SESSION_MAX_HOURS` | no | Defaults 7 days / 30 days. |
| `STOCK_RESERVATION_MINUTES` | no | How long stock is held while a customer pays (min. 31 for Stripe). |
| `MAX_UPLOAD_BYTES` | no | Product image size limit, default 5 MB. |
| `DATA_DIR` | no | Where the database and uploads live (default `./data`). |

The server refuses to start with unsafe or inconsistent settings (for example test/live key mix-ups,
Stripe without a webhook secret, or demo payments in production) and prints what is wrong.

## Google Sign-In setup (Google Cloud Console)

StyleFit uses **Google Identity Services** (the official `https://accounts.google.com/gsi/client`
library) in **popup mode**. The browser receives a Google-signed ID token, and the server verifies it
with Google's `google-auth-library` (signature, `aud` = your client ID, `iss`, `exp`), plus a one-time
nonce and `email_verified`, before creating a session. The browser never decides who is signed in.

1. Open <https://console.cloud.google.com/> and select or create a project.
2. **Google Auth Platform → Branding** (formerly *OAuth consent screen*): set the app name, support
   email, and add your domain under *Authorized domains* for production. While the app is in
   *Testing*, only the listed test users can sign in.
3. **Google Auth Platform → Clients → Create client** (formerly *Credentials → Create credentials →
   OAuth client ID*): Application type **Web application**.
4. **Authorized JavaScript origins:** add every origin the site is opened from, exactly
   (scheme + host + port, no path, no trailing slash):
   - `http://localhost:3000` and `http://localhost` for local development
   - `https://your-production-domain.com`
5. **Authorized redirect URIs**: none are needed. The popup flow returns the credential to the page's
   JavaScript callback; StyleFit does not use the redirect (`ux_mode: "redirect"`) flow.
6. Copy the **Client ID** into `GOOGLE_CLIENT_ID` in `.env` and restart the server. Do not copy the
   client secret anywhere; it is not used.

Notes:
- Changes to origins can take a few minutes to apply at Google.
- If the origin is missing, Google shows an `origin_mismatch` / "not a valid origin" error in its
  window, and StyleFit shows an explanatory message where Google reports it.
- Returning users may see Google's One Tap / FedCM account chooser with accounts already signed in to
  their browser. Whether it appears is decided by Google (browser support, cool-down after dismissals,
  third-party-cookie settings); the "Continue with Google" button always works.
- Google sign-in creates or links **customer** accounts only. A Google account can never open the
  merchant console.

## Merchant console

Sections: **Dashboard** (totals, stock alerts, quick actions), **Manage Products** (add, edit, delete with
confirmation, search and filter by name, category, status and stock), **Inventory & Pricing** (− / + stock
buttons, typed price and quantity), **Orders**, **Payments & Earnings**, **Sales Reports** (paid orders only, by
day, product and category; demo, test and live records are never mixed), **Store Settings** (store name,
support email, low-stock threshold, default status for new garments) and **Account** (change password, sign
out, sign out on all devices).

Product status: **Active** (in the shop), **Draft** (hidden) or **Out of stock** (shown in the shop as sold
out and cannot be bought, while the stored quantity is kept). Colours are optional and shown on the
product page; stock is tracked per product, not per colour or size.

## Merchant accounts

Merchant access is granted only from the server's command line (never from the website):

```bash
npm run create-merchant -- --email owner@yourstore.com --name "Store Owner"            # manages store #1
npm run create-merchant -- --email other@boutique.com --name "Other" --new-store "Other Boutique"
```

Running the command again for an existing merchant resets the password and signs out their sessions.
Passwords are hashed with scrypt. After 5 wrong passwords an account is locked for 15 minutes; the
login endpoints are also rate-limited per IP.

Each merchant only sees and edits their own store's products, orders and payments (enforced in every
SQL query by the server). Customers who check out with items from two stores get one order per store.

## Payments

### Demo mode (default, no credentials)

With `PAYMENT_PROVIDER=demo`, checkout creates real orders and reserves stock, then sends the customer
to `pay-demo.html`, a clearly labelled simulator ("Simulate successful payment" / "declined" /
"cancel"). It collects no card data and moves no money. Records it creates are stored with
`mode = demo` and `demo_…` references, shown with a **Demo** badge everywhere, and never counted as
live revenue. Demo mode is refused when `NODE_ENV=production`.

### Stripe (real payments)

1. Create a Stripe account and, in **test mode**, copy the secret key (`sk_test_…`) from
   *Developers → API keys*.
2. Create a webhook endpoint (*Developers → Webhooks → Add endpoint*):
   - URL: `https://your-domain/api/payments/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`,
     `refund.updated`, `refund.failed`
   - Copy its signing secret (`whsec_…`).
   - For local testing use the Stripe CLI instead:
     `stripe listen --forward-to localhost:3000/api/payments/stripe/webhook` (it prints a `whsec_…`).
3. Set in `.env`: `PAYMENT_PROVIDER=stripe`, `STRIPE_MODE=test`, `STRIPE_SECRET_KEY=sk_test_…`,
   `STRIPE_WEBHOOK_SECRET=whsec_…`, then restart.
4. Pay with Stripe test cards (e.g. `4242 4242 4242 4242`, any future date, any CVC).
5. For live payments: use live keys, `STRIPE_MODE=live`, a live webhook endpoint and secret,
   `BASE_URL=https://…`, and `ALLOW_LIVE_PAYMENTS=true`. Test and live data are kept separate by
   Stripe; StyleFit labels every payment record with its mode.

How it works: the server prices the cart from the database, reserves stock atomically, creates the
order(s) and a Stripe Checkout Session (with an idempotency key), and redirects to Stripe's hosted page.
An order becomes **paid** only when a webhook with a valid Stripe signature confirms it and the amount
matches. Duplicate webhook deliveries are ignored. Expired or failed sessions release the stock.
Refunds are issued from the merchant dashboard through the Stripe API and completed by webhook.

## Tests

```bash
npm test                      # API tests (no network or credentials needed)
npm i -D playwright && npx playwright install chromium
npm run test:e2e              # browser end-to-end checks; screenshots go to test-results/
```

The automated tests replace Google's token verification and the Stripe API client with local
stand-ins, so they prove StyleFit's own logic (nonce, claim checks, sessions, webhook signature
verification with the real Stripe library, idempotency, stock) but not live connectivity to Google or
Stripe. Do one manual sign-in with your real client ID and one Stripe test payment after configuring.

## What is real, what is demo, what still needs credentials

| Area | Status |
|---|---|
| Customer email/password accounts, server sessions, sign-out | Implemented |
| Merchant login, role checks, page + API protection, session expiry, lockout | Implemented |
| Product add/edit/delete, image upload, price/stock editing, inventory status | Implemented |
| Cart, live pricing, promo code, stock validation, overselling protection | Implemented |
| Orders, payment records, status workflow, refunds, audit log | Implemented |
| Google sign-in | Implemented; **needs `GOOGLE_CLIENT_ID`** to work (shows a clear message until then) |
| Stripe payments | Implemented; **needs Stripe keys + webhook secret**. Until then: demo mode |
| Password reset by email | Not available (no email service); the page says so |
| Newsletter, wishlist, reviews, saved AR measurements, fitting-room report | Unchanged sample content |

## Security notes

- Sessions: random 256-bit tokens in `HttpOnly`, `SameSite=Lax` cookies (`Secure` + `__Host-` prefix
  over HTTPS); only a SHA-256 hash is stored. Session ID is rotated on login and deleted on logout.
- CSRF: double-submit token (`X-CSRF-Token` header must match a `SameSite=Strict` cookie) plus an
  `Origin` check on every state-changing API call. The Stripe webhook is authenticated by signature.
- Passwords: scrypt with per-user salt; generic "incorrect email or password" responses.
- Every input is validated server-side; all SQL uses bound parameters.
- Uploads: JPEG/PNG/WebP only, detected from file bytes; random file names; size limit; served with
  `nosniff` and a sandboxing CSP.
- Content-Security-Policy without inline scripts (`script-src-attr 'none'`); page code builds DOM with
  `textContent` instead of HTML strings for any data from users or merchants.
- No secrets in the front end or `localStorage`. The browser stores only the cart, a promo code and
  the theme preference.
- Errors return generic messages; details stay in the server log.
- Important changes (products, prices, stock, order status, payments, refunds, merchant sign-ins) are
  written to an `audit_log` table.

Production checklist: run behind HTTPS, set `NODE_ENV=production`, `BASE_URL`, `TRUST_PROXY` if
applicable, back up `data/`, and keep `.env` out of source control.
