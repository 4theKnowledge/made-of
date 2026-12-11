# Turning off the Cloudflare proxy (DNS only)

Status: switched 11 Dec 2026 (T-0625). `EDGE=railway` on both services and the `madeof.app` record is DNS only. Step 4 is done apart from the forged-IP rate-limit check (run it from a phone hotspot so it doesn't lock your own IP out of sign-in for an hour); step 5 waits a day. To undo, follow **Rollback** below.

Measured from Perth after the switch: edge `sin1` (was `lax1` via Cloudflare `PER`); a request on a reused connection (what the app does between moves) ~68 ms, was ~440 ms; a cold request with DNS, TCP and TLS ~210 ms. Certificate valid (Let's Encrypt, madeof.app, to 27 Jan 2027); `http://` 301s to `https://`. `www.madeof.app` has no DNS record (it had none before either).

## Why

Every request to madeof.app goes Cloudflare → Railway. From Perth, Cloudflare hands the request to Railway's **Los Angeles** edge, which carries it back to our services in Singapore:

| Measured from Perth, 11 Dec 2026 | Value |
| --- | --- |
| `cf-ray` (Cloudflare location) | `…-PER` |
| `x-railway-edge` (where Railway receives it) | `lax1` |
| TTFB of `GET /api/health` (no work at all) | ~440 ms, every time |
| Railway edge when reached directly, not through Cloudflare | `sin1` |
| Server work for a Combine move | ~5–10 ms typical, ~30–70 ms slow |

So nearly all of a move's ~450 ms is the Perth → LA → Singapore trip. Straight to Singapore should be ~100–150 ms. It's a known problem with Cloudflare-proxied domains on Railway (forum threads below): Railway has fixed it before by changing its own routing, it has come back for others, and Argo Smart Routing didn't reliably fix it. Railway staff suggest turning the proxy off and using Railway's own edge.

## What Cloudflare does for us today, and what replaces it

| Today (Cloudflare) | Without the proxy |
| --- | --- |
| **Origin lock**: a Transform Rule adds `x-origin-lock`; both servers 404 requests without it (`src/lib/request-rules.ts`, `src/middleware.ts`, `apps/server/src/gates.ts`), to stop traffic going around Cloudflare via the Railway URL | Not needed: neither service has a `*.up.railway.app` domain (checked 11 Dec 2026), so madeof.app is the only way in. **Never add a Railway service domain** while the proxy is off. |
| **Client IP**: `CF-Connecting-IP`, trusted because the lock proves the request came through Cloudflare. Used by the rate limiters (`visitorKey`, `src/api/rate-limit.ts`), Better Auth's rate limit and session IPs (`src/lib/auth-ip.ts`), and forwarded by the stealth session check (`src/middleware.ts`) | Railway's `X-Real-IP`. Without Cloudflare, anyone can send their own `CF-Connecting-IP`, so the code **must** stop reading it (step 1), or every rate limit is bypassable. |
| Bot Fight Mode | Nothing equivalent on the free path. Our own rate limits and robots.txt (`src/app/robots.ts`) still apply; robots.txt only works for polite bots. |
| DDoS protection | Railway's edge, plus its WAF **Under Attack Mode** (switched on by hand when needed). |
| WAF and cache rules (phase 2–3 in the services runbook) | Check the Cloudflare dashboard for any that are live. If so, rebuild them as Railway **edge rules** (they can match on path, header and client IP) or accept losing them. |
| HTTPS redirect, TLS | Railway's edge (it already holds the madeof.app certificate from when the custom domain was added). Check the redirect in step 5. |
| DNS | Stays on Cloudflare. Only the record's proxy toggle changes. |

Unaffected: dev login (its first gate, `NODE_ENV !== "production"`, already blocks it in production; gate 3, "no `x-origin-lock`", just stops mattering), cookies and Better Auth (same host), the app (`EXPO_PUBLIC_API_URL` stays `https://madeof.app`), the crons (they call `https://madeof.app` with `CRON_SECRET`).

## Steps

### 1. Code: read the client IP from the edge we're behind (one task, before the switch) [DONE]

Add a single setting, `EDGE=cloudflare|railway` (default `cloudflare`, so nothing changes until it's set), read in one helper, e.g. `src/lib/edge.ts`:

- `clientIpHeader()` → `cf-connecting-ip` or `x-real-ip`.
- `visitorKey` (`src/api/rate-limit.ts`): read `clientIpHeader()`. Never fall back to a header the edge doesn't set.
- `AUTH_IP_ADDRESS_HEADERS` (`src/lib/auth-ip.ts`): `[clientIpHeader()]`.
- `fetchSession` in `src/middleware.ts`: forward `clientIpHeader()`.
- `originLockRejection` (`src/lib/request-rules.ts`): with `EDGE=railway`, no lock (and no `ORIGIN_LOCK_DISABLED` warning, which claims the IP is forgeable). With `EDGE=cloudflare`, unchanged.
- Check Next's proxy to apps/server (`apps/server/src/proxied.ts`) and apps/server's forward back to Next both pass `X-Real-IP` through unchanged.
- Tests: `visitorKey` and the auth IP headers per edge; a forged `CF-Connecting-IP` is ignored under `EDGE=railway`; the origin lock still 404s under `EDGE=cloudflare`.
- Docs in the same change: `CLAUDE.md` "Trust only Cloudflare" bullet becomes "Trust only the edge in front (`EDGE`): Cloudflare with the origin lock, or Railway's edge with no public Railway domain"; this runbook's Status; the services runbook's Cloudflare section.

Deploy it with `EDGE` unset: behaviour is identical to today.

Landed in T-0625: `src/lib/edge.ts` (`edge()`, `clientIpHeader()`), used by `visitorKey`, `AUTH_IP_ADDRESS_HEADERS`, the middleware session check and `originLockRejection` (which `apps/server/src/gates.ts` shares). `visitorKey` no longer falls back to `x-forwarded-for` in production. Both forwarding hops (Next → apps/server rewrite, apps/server → Next `forwardTo`) pass `X-Real-IP` through unchanged. Tests: `src/lib/edge.test.ts`.

### 2. Before the switch (5 minutes) [DONE]

- Note the current numbers so you can compare afterwards:
  ```sh
  for i in 1 2 3 4 5; do curl -s -o /dev/null -D - https://madeof.app/api/health -w 'ttfb %{time_starttransfer}\n' | grep -iE 'x-railway-edge|cf-ray|ttfb'; done
  ```
- In Cloudflare, write down what's on: Security → Bots, Security → WAF custom rules, Caching → Cache Rules, Rules → Transform Rules. Anything besides the origin-lock Transform Rule and Bot Fight Mode needs a decision (see the table).
- Confirm neither Railway service has a service domain (Railway → each service → Settings → Networking: only madeof.app on the web service, nothing on made-of-server).
- No TTL to lower: turning the proxy off takes effect within a few minutes.

### 3. The switch (in this order, a few minutes apart) [DONE]

1. **Railway**, both services (web and made-of-server): set `EDGE=railway`. They redeploy. The site keeps working: the origin lock is off, and the client IP now comes from `X-Real-IP`, which Railway sets on every request whether or not Cloudflare is in front, so rate limits keep working through the change. (While Cloudflare is still in front, `X-Real-IP` is a Cloudflare address, so for those few minutes visitors share rate-limit buckets per Cloudflare location. Do step 2 promptly.)
2. **Cloudflare** → DNS → the `madeof.app` record: click the orange cloud so it turns grey (**DNS only**). Do the same for `www` if it exists and points at Railway.
3. Leave the origin-lock Transform Rule in place for now (it does nothing while the proxy is off) so rollback is one click.

### 4. Verify (10 minutes)

- Edge and speed: re-run the loop from step 2. Expect no `cf-ray`, `x-railway-edge` at `sin1` (or another nearby edge), and TTFB well under the old ~440 ms.
- Certificate: `curl -vI https://madeof.app 2>&1 | grep -iE 'subject|issuer|expire'`: valid for madeof.app.
- HTTPS redirect: `curl -sI http://madeof.app | head -3`: a redirect to https. If not, add a Railway edge rule or fix it in the app.
- Client IP: sign in, then look at your newest session's IP in production (Railway → Postgres → Data → the session table): it should be your public IP, not a Railway address.
- Forged IP is ignored: `for i in $(seq 1 25); do curl -s -o /dev/null -w '%{http_code} ' -H "cf-connecting-ip: 10.0.0.$i" -XPOST https://madeof.app/api/sign-in/request -H 'content-type: application/json' -d '{"email":"nobody@example.invalid"}'; done`: 429s appear once the per-IP limit (20 an hour) is spent, despite a different `cf-connecting-ip` each time. Wait an hour before signing in from that IP, or run it from a phone hotspot.
- Also check that sending your own `X-Real-IP` doesn't change the IP the server sees (Railway should overwrite it). If Railway passes it through, stop and roll back: the rate limits would be bypassable.
- The app: play a few Combine moves on the phone and on the website; open admin (Face ID) once.
- Logs: Railway → web and made-of-server logs show no 404 or 503 spike.

### 5. Afterwards

- Delete the origin-lock Transform Rule and turn off Bot Fight Mode (they only apply to proxied traffic) once you're happy, a day or so later.
- `ORIGIN_LOCK_SECRET` can stay set; it's unused under `EDGE=railway`.
- Note the before/after numbers in this runbook and mark it [DONE].

## Rollback (2 minutes)

1. Cloudflare → DNS → `madeof.app`: grey cloud back to orange (**Proxied**).
2. Railway, both services: delete `EDGE` (back to `cloudflare`). They redeploy; the origin lock is enforced again, and the Transform Rule you left in place satisfies it.

Do it in that order: if `EDGE` goes back first, requests that still arrive without Cloudflare get 404s until DNS is proxied again.

## Risks you're accepting

- No bot filtering in front of the site beyond our own rate limits. Scraping is the main threat to the graph (runbook 10, section 11); the one-neighbourhood-per-response rule and the rate limits are what actually protect it, and those don't change.
- DDoS defence is Railway's, plus Under Attack Mode by hand.
- If Railway's own routing from Australia is ever poor, there's no Cloudflare to route around it. Measure with the step 2 loop.

## Sources

- Railway docs, edge networking and headers (`X-Real-IP`, `X-Railway-Edge`, `X-Railway-Debug`): https://docs.railway.com/networking/edge-networking, https://docs.railway.com/networking/public-networking/specs-and-limits
- Railway WAF (Under Attack Mode) and edge rules: https://docs.railway.com/networking/waf, https://docs.railway.com/networking/edge-rules
- Forum reports of the same problem: https://station.railway.com/questions/cloudflare-routing-to-another-server-reg-2e902c45 (fixed by Railway's routing), https://station.railway.com/questions/cloudflare-proxied-domain-routes-to-mel1-f3b47faa (staff: DNS only; Argo didn't fix it), https://station.railway.com/questions/cloudflare-proxied-traffic-routed-to-wro-dd771f4c, https://station.railway.com/questions/increased-and-inconsistent-latency-when-874f12fa
