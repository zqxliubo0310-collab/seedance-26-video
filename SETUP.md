# Turning public generation on

Everything is written and tested against a mock provider
(`node test/public-flow.test.mjs`, 44 checks). What's left is accounts only
the owner can open. Public generation stays off until the last step, and
the homepage tells the truth the whole way.

## 1. Upstash Redis — the ledger (~6 clicks, no card)

Vercel project → Storage (or Integrations → Marketplace) → **Upstash** →
Redis → Free plan → region `us-east-1`, next to Vercel's default → connect
to this project.

It injects `KV_REST_API_URL` and `KV_REST_API_TOKEN` itself. Nothing to
copy. Free tier is 256 MB and 500,000 commands a month; a job costs a
handful of commands, so this isn't the limit that bites first. Turn
auto-upgrade off if the form offers it.

## 2. Vercel Blob — reference images (~4 clicks, no card)

Vercel project → Storage → Create → **Blob** → public access → connect to
this project, and tick the option that adds a read-write token to the
connection. The code wants `BLOB_READ_WRITE_TOKEN`; the newer OIDC default
won't do, because the code calls Blob's REST endpoint directly rather than
carrying an SDK.

Hobby includes 1 GB, 2,000 uploads and 10 GB of transfer a month. Going
over pauses Blob rather than billing you, which would break reference
uploads but not text-only generation. References aren't deleted
automatically yet — at a few hundred KB each, 1 GB is a few thousand of
them, and that's the point to add cleanup.

## 3. Waffo (~15 minutes, plus their review)

1. Replace the three product descriptions with the text in `waffo-notes.md`.
   They still carry the old prices and the Flash claim.
2. Settings → Webhooks → Add Webhook. Channel HTTP, URL
   `https://seedance-26-video-gpdc.vercel.app/api/waffo`, events
   `order.completed` and `refund.succeeded`. Register the **test** one
   first and the production one when the store is approved; they're
   separate records with separate keys.
3. Copy the Webhook Public Key from that page into Vercel as
   `WAFFO_WEBHOOK_PUBLIC_KEY` (whole PEM, newlines and all). Also set
   `WAFFO_STORE_ID` and `WAFFO_ENVIRONMENT` (`test` while testing, then
   `prod`).
4. Seed the review account, then put its email and the password you chose
   into Business details:
   `KV_REST_API_URL=... KV_REST_API_TOKEN=... TESTER_PASSWORD='...' node scripts/seed-tester.mjs`
5. Identity, business verification and the payout account are yours alone.
   Say plainly that these are credits for our own site, not a top-up for
   anybody else's account, and point at the prompt screening in
   `api/_lib/moderation.js` plus the provider's own content review.
6. Use "Send Test Event" before spending anything. A 200 in their delivery
   log means the signature verified; the sample product won't match a pack,
   so no credits move and the log line says `unmatched`.

## 4. Environment variables

Already set: `APIMART_API_KEY`, `GENERATION_ENABLED=1`, `OWNER_TEST_TOKEN`.
Injected by the integrations: `KV_REST_API_URL`, `KV_REST_API_TOKEN`,
`BLOB_READ_WRITE_TOKEN`. Yours to add: the three Waffo ones above.

Optional, with the defaults in code: `DAILY_SPEND_LIMIT_USD=50`,
`FREE_IMAGE_DAILY_SPEND_USD=2`, `MAX_REQUEST_USD=32`, `RATE_PER_MINUTE=6`.
Start the daily ceiling lower than 50 if the provider balance is small —
it's a ceiling on reservations, not a promise the balance covers it.

Never set `STORE_MEMORY` in production. It's the test store, and it forgets
every balance on a cold start.

## 5. Flip it, in this order

1. Redeploy, then check `/api/auth` still says `publicGeneration:false`.
2. Test-mode purchase end to end: buy the $5 pack with a test card, watch
   the credits land, generate a flagship clip, refund the order, watch them go.
3. Publish the products, put the live links in `config.js`, set
   `WAFFO_ENVIRONMENT=prod` with the production public key.
4. `PUBLIC_GENERATION=1`, redeploy. The workbench grows the account panel
   by itself; no page needs editing.

## Operating notes

- **Top up APIMart $10 or more, every time.** Under $10 credits only 80%,
  which quietly raises every cost by a quarter. The site tells customers
  plainly when our balance is empty and refunds them, but a customer who
  sees that once may not come back.
- Batch Waffo payouts. The minimum fee eats small withdrawals.
- Refunds settle when somebody polls, and history polls too. There's no
  cron, so a customer who closes the tab mid-failure gets their credits
  back when they return, not instantly.
- `SD26_JOB` and `SD26_WAFFO` log lines are the reconciliation. Grep them
  daily while Vercel's log retention is short, and look for `unmatched`,
  `underpaid` and clawback shortfalls.
- Password resets are manual: `scripts/reset-password.mjs`, after checking
  the person can name a recent order. There's no sending domain, so there's
  no reset link, and the sign-up form says so.

## Two risks worth deciding about

**Vercel's Hobby plan is for personal, non-commercial use.** Selling credit
packs from it is against their terms, and the fix is Pro at $20/month or
moving the functions elsewhere. Plenty of people ignore this until traffic
arrives; it's still worth knowing you're ignoring it, because an account
pause would take the ledger's front door with it. The data itself lives in
Upstash, so it would survive.

**Emails aren't verified.** Without a domain there's nowhere to send a
code from. Checkout pre-fills the signed-in email, which keeps the ordinary
path safe, but somebody who knew in advance that a particular person was
about to buy could register their address first. The user record already
has a `verified` field; a domain plus Resend (free to 3,000 mails a month)
closes it properly, and that's also what unlocks password resets.
