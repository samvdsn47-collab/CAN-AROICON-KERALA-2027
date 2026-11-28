# CAN Kerala AROICON 2027

Static registration portal on Vercel with Node serverless API routes and a private Google Sheet receiver (`apps-script.gs`). The organizer dashboard is served by the same Apps Script deployment.

## Razorpay checkout

The frontend opens Razorpay Standard Checkout for initial registration, additional accompanying people, and an added Friday stay. `POST /api/create-order` calculates the fee on the server and creates a Razorpay order. `POST /api/verify-payment` checks the checkout signature. Before saving a registration or amendment, the server checks the signature again and fetches the Razorpay order and payment to verify captured status, amount, currency, and order binding. The Sheet stores the payment ID and mode. A Saturday-only stay addition has no charge.

The dashboard shows a green **Payment received** badge and includes the amount in verified revenue only for captured **live** Razorpay payments. Test payments are labelled as tests and excluded from revenue. Existing bank-transfer registrations remain in the Sheet for historical reference; new registrations use Razorpay only.

## Configuration

Copy `.env.example` to `.env` for local development. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `GOOGLE_SHEETS_WEBHOOK_URL`, and `REGISTRATION_SECRET` in Vercel's environment settings. The Razorpay key secret and registration secret must never appear in browser code or Git. `.env` is ignored. Node's built-in `fetch` calls Razorpay's REST API, so no Razorpay SDK or build step is required.

The Google Apps Script deployment is separate from Vercel. Replace its `Code.gs` with `apps-script.gs`, save, and publish a **new version of the existing web app deployment** before deploying the matching Vercel code. `GET /api/registration-features` requires Apps Script capability version 4. Keep the Sheet private and the organizer Google account allowlist current.

**Test keys do not collect real money.** Configure live Razorpay credentials in Vercel before switching the production registration flow. Check at least one end-to-end live payment and its Sheet/dashboard status before public launch. If checkout captures a payment but the browser closes before saving, the user must return to the same browser to retry the saved payment response or contact the organizer. The site does not yet reconcile abandoned captured payments automatically.

## Local validation

Run `node --test tests/*.test.mjs` and check the API files with `node --check`. A full checkout test requires Vercel functions, an accessible Apps Script deployment, and Razorpay test mode. Open the registration page, complete a registration, click **Pay securely with Razorpay**, use Razorpay's documented test payment details, and confirm the test label in the dashboard. Also test adding an accompanying person and Friday stay from Registrant Login.

## Cloudflare Pages hosting

The same code also runs on Cloudflare Pages. `functions/api/[name].js` adapts the Vercel-style handlers in `api/` unchanged.

- Build command: `node scripts/build-cloudflare.mjs` (copies only `index.html`, `assets/`, `popups/`, `documents/` into `dist/`)
- Build output directory: `dist`
- Settings come from `wrangler.toml` (`nodejs_compat` is required for `node:crypto`).
- Secrets (dashboard → Settings → Variables and Secrets, type Secret): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `GOOGLE_SHEETS_WEBHOOK_URL`, `REGISTRATION_SECRET`. `REGISTRATION_MODE` and `VERCEL_ORIGIN` are set in `wrangler.toml`.
- `/api/document` and `/api/payment-proof` read files from Vercel Blob storage, so Cloudflare forwards them to `VERCEL_ORIGIN`. Keep the Vercel deployment running for these.

## Updating the pop-up pages and PDFs

The pop-ups and PDFs come from the design project (`../aroicon-2027-design/AROICON-2027-project`, see its HANDOFF.md). Make content changes in its builder scripts, never here:

    python rebuild.py                          # in the design project: all PDFs + web export
    node scripts/sync-from-design.mjs [--pdfs]  # here: rebuild popups/ (and copy PDFs with --pdfs)

`scripts/build-popups.mjs` cuts the export into the five pop-ups, adds the phone layout (under 700px),
removes page numbers, turns the Day trips map into boxes on phones, and writes the programme calendar file.
Trip photos for those boxes: `python scripts/make-trip-thumbs.py <design>/src/places`.

`popups/academic-guidelines.html` is hand-made on the website (Call for Abstracts content without dates) and is not produced by the design export; edit it here.
