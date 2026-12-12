# Lifting stealth mode

Status: **Not started (12 Dec 2026).** Production runs `STEALTH_MODE=1` with `INVITES_REQUIRED=1`. Every step that opens something up is the owner's call, because it changes what's publicly visible (CLAUDE.md). This runbook only sets out the order and the checks; nothing here has been flipped.

Task: T-0635. Related: TestFlight runbook B4 (`docs/runbooks/11_12_2026-TESTFLIGHT.md`), React Native port runbook section 5a (anonymous accounts, `docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`), Cloudflare proxy-off runbook (`docs/runbooks/11_12_2026-CLOUDFLARE-PROXY-OFF.md`).

## 1. What stealth does today

- **`STEALTH_MODE=1`.** Every route outside `STEALTH_PUBLIC_PREFIXES` (`src/lib/request-rules.ts`) needs a full, non-anonymous session (`isFullSession`). Signed-out API calls get a JSON 401 (`sign_in_required`), and pages 307 to `/sign-in`. A signed-out `/i/<slug>` gets the preview stub (T-0592). The open list covers:
  - sign-in and auth;
  - health and version;
  - pictograms and banners;
  - terms and privacy;
  - unsubscribe links;
  - the internal cron routes;
  - share cards and OG images.

  `robots.txt`, the sitemap and `llms.txt` aren't on the list, so crawlers see nothing.
- **`INVITES_REQUIRED=1`.** A new account needs an invite code (`src/lib/auth.ts`).
- Both flags are read at runtime by Next (`src/middleware.ts`) and by `apps/server` (`apps/server/src/gates.ts`). Set them on **both** Railway services, web and made-of-server.

The answer to "when": lift stealth when Made Of launches publicly, after the app is on the App Store. Before then, the open beta in section 3 gets more players in without making anything public.

## 2. Gates: what has to be true first

| # | Gate | Why | Needed before |
| --- | --- | --- | --- |
| G1 | **Database backups.** Either Railway Pro (scheduled backups), or a nightly `pg_dump` to the storage bucket, plus a tested restore. | On the current plan, Railway won't take backups: `create-service-backup` was refused during the T-0618 recovery, so the only copy came from a hand-run `pg_dump` (postgres:18 image). Strangers' scores and collections shouldn't live with no backup. Pro is a paid service, so ask first. | Step 1 |
| G2 | **Moderation of leaderboard names.** | Open sign-ups put names that strangers chose on public boards. Check the handle filter and that admin can rename or hide a player. | Step 1 |
| G3 | **The paywall works end to end** (Stripe live keys, entitlement on the server). | Open sign-ups are the first players who might pay. | Step 1 if paid features are on |
| G4 | **App Store release** (build 5 or later approved, `APP_STORE_URL` set on web so the AppOnlyGame placeholder shows "Get the app"). | Web Combine and Link are placeholders now (T-0622). Lifting stealth mostly matters for the app, and only once the public can install it. Until then, App Review signs in with the review account (T-0609, `REVIEW_LOGIN_*`, set by the owner). | Step 2 |
| G5 | **Anonymous accounts ready to turn on** (`ANON_ACCOUNTS_ENABLED=1`). Needs three things:<br>• the privacy page says play data is stored before sign-in (port runbook D10);<br>• the clean-up job is live (`ANON_CLEANUP_ENABLED=1`, T-0589);<br>• the web has moved off `madeof_anon`. | With stealth off, people play signed out. Without server-side anonymous accounts, a guest's progress isn't banked (`bankRun` skips guests). An hour of play is then lost at sign-up, the same loss as T-0618. The stealth gate already ignores anonymous sessions (`isFullSession`), so turning anonymous accounts on doesn't quietly open stealth. | Step 3 |
| G6 | **Scraping protection.** Decide whether our own limits are enough, or Cloudflare comes back. Our limits are the in-memory rate limiter and the one-item-neighbourhood-per-response rule. | `EDGE=railway` since T-0625: no Cloudflare bot protection or WAF in front. That's fine while every graph route needs an account. Signed out, the item API and pages are the most scrapable part of the product. If Cloudflare comes back, keep the proxy off for app traffic (the latency fix), or move the API to its own hostname. Retest the forged-IP rate-limit check from a different network first. | Step 3 |
| G7 | **The crawler surface is right.** Check four things signed out against staging or local with `STEALTH_MODE` unset:<br>• `robots.txt` blocks `/api/`, `/admin/` and training bots;<br>• the sitemap and `llms.txt` list only live, non-canary items;<br>• item pages show no canary links;<br>• `/combine` and `/link` are the app-only placeholders. | Hard rules in CLAUDE.md. Once stealth is off, these are what search engines index first. | Step 3 |
| G8 | **Legal pages are current** (terms, privacy, cookie wording), with analytics consent as PostHog is set up. | They become the public face. | Step 3 |
| G9 | **Load.** One instance holds the graph snapshot and the rate-limit counters in memory. Watch the Railway CPU and memory metrics through step 1. | A traffic spike after launch shouldn't be the first test. Moving to replicas needs the counters in Postgres (CLAUDE.md). | Step 3 |

## 3. Steps

### Step 1. Open beta: invites off, stealth on

Anyone can create an account with an email code. Nothing is visible signed out, and every score still belongs to an account, so no anonymous-account work is needed.

1. Confirm G1 to G3.
2. Set `INVITES_REQUIRED=0` on both services: web `a903dfcf-…` and made-of-server `c55a7513-…`. Railway redeploys each.
3. Check:
   - a new email signs up with no invite and lands signed in;
   - a signed-out `curl -s -o /dev/null -w '%{http_code}' https://madeof.app/api/combine/themes` still answers 401;
   - `/api/version` shows the expected build.
4. Watch sign-ups, error rates and the leaderboards for a week.

**Rollback:** set `INVITES_REQUIRED=1` again. Accounts made meanwhile keep working.

### Step 2. App Store release

Follow the TestFlight runbook through to App Store submission. With stealth still on, the review notes use the "invite-only" paragraph and the review account. Set `APP_STORE_URL` on web once the listing is live.

### Step 3. Anonymous accounts on and the edge decided

1. Confirm G5 to G8.
2. Set `ANON_ACCOUNTS_ENABLED=1` and `ANON_CLEANUP_ENABLED=1` on both services, plus the Cloudflare change if G6 chose it. Under stealth, anonymous sessions still can't get past the gate, so nothing new is public yet. Fresh installs get a silent account ready for step 4.
3. Check:
   - `POST /api/auth/sign-in/anonymous` answers 200 and returns a cookie;
   - that cookie still gets 401 on `/api/combine/themes` under stealth.

**Rollback:** unset both flags. Existing anonymous users stay in the database until the clean-up job removes them.

### Step 4. Stealth off

1. Confirm G4 to G9 again on the day.
2. Unset `STEALTH_MODE` on both services (or set it to `0`).
3. Check, signed out:
   - `/` and `/i/<live slug>` render the full page, not the preview stub;
   - `/explore/<slug>` and `/leaderboard` load;
   - `/robots.txt`, `/sitemap.xml` and `/llms.txt` serve (G7);
   - an API call on a canary item returns no canary links on the page;
   - a fresh app install plays Combine signed out, then signs in and keeps the run.
4. Update the TestFlight review notes to the "site is open" paragraph.
5. Submit the sitemap to search consoles if wanted.

**Rollback:** set `STEALTH_MODE=1` again. Anything a crawler or scraper fetched meanwhile can't be taken back, so G6 and G7 matter more than this rollback.

## 4. Open decisions (owner)

1. G1: Railway Pro, or a scripted nightly dump to the bucket?
2. G6: stay on Railway's edge with our limits, or bring Cloudflare back? If so, which hostnames are proxied?
3. Is step 1 wanted before the App Store release, or do invites stay until launch day?
4. Do steps 3 and 4 ship together on launch day, or step 3 a week ahead?
