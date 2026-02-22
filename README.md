# 360data-solutions SaaS Starter

This workspace now includes:

- Public website pages:
  - `/Users/huy/Desktop/360web/index.html`
  - `/Users/huy/Desktop/360web/pricing.html`
  - `/Users/huy/Desktop/360web/security.html`
  - `/Users/huy/Desktop/360web/admin.html`
- Billing backend (Stripe + license lifecycle):
  - `/Users/huy/Desktop/360web/server/src/index.js`
  - `/Users/huy/Desktop/360web/server/src/lib/license-store.js`
  - `/Users/huy/Desktop/360web/server/src/lib/plans.js`

## 1) Run frontend

From project root:

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

## 2) Run billing API

```bash
cd /Users/huy/Desktop/360web/server
cp .env.example .env
npm install
npm run dev
```

API default: `http://127.0.0.1:3301`

## 3) Configure Stripe

Required env vars in `/Users/huy/Desktop/360web/server/.env`:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_STARTER`
- `STRIPE_PRICE_GROWTH`
- `STRIPE_PRICE_ENTERPRISE`

### Local webhook forwarding

```bash
stripe listen --forward-to http://127.0.0.1:3301/api/webhooks/stripe
```

Copy the printed webhook secret (`whsec_...`) into `.env`.

## 4) Validate flow

1. Open `http://127.0.0.1:4173/pricing.html`
2. Set API base to `http://127.0.0.1:3301`
3. Enter workspace + billing email
4. Start checkout
5. Open `http://127.0.0.1:4173/admin.html` and confirm license status updates

## Notes

- This starter has no authentication on admin APIs. Add auth middleware before production use.
- License state is stored in `/Users/huy/Desktop/360web/server/data/licenses.json` for fast local setup.
- For enterprise contracts, keep Stripe self-serve monthly plans and route annual quotes through sales.
