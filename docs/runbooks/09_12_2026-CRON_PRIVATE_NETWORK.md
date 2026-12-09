# Railway crons: call the app privately and fail loudly

**Status (2026-12-09):** not started. Task **T-0460**.
**Goal:** the two Railway cron services always reach the app, and a run that doesn't get a `200` shows as a crash in Railway, never as "Completed".

---

## What went wrong

| Cron | Symptom | Cause |
| --- | --- | --- |
| `daily-reminder-cron` (hourly) | One run at 2026-12-09 16:04 (+08:00) crashed: `curl: (22) The requested URL returned error: 403`, four times. Every run since the 17:03 redeploy has worked. | **Cloudflare** blocked it. The app's HTTP logs have no request for the route at 08:04 UTC, and the app never returns 403 to curl. The cron calls `WEB_URL=https://madeof.app`, which goes through Cloudflare's bot and WAF rules like any outside client. |
| `combine-dailies-cron` (`0 18 * * *`) | Every run in the logs printed `/sign-in` and finished as **Completed**. | `STEALTH_MODE=1` redirected the POST to `/sign-in`. `curl -f` only fails on 4xx and 5xx, so a 307 counted as success. The extend route never ran, and the nightly fill of missing days did nothing. `fe42005` (deployed 2026-12-09) added `/api/internal` to the stealth allowlist, so tonight's run should be the first real one. |

Both crons use the same pattern: `curl -fsS ... "$WEB_URL/api/internal/..."`. It has two weaknesses:

1. **The public URL puts Cloudflare in the path.** A Railway → Cloudflare → Railway round trip can be challenged or blocked at any time, and the request never reaches us, so our logs don't show it.
2. **`-f` lets redirects through.** Any 3xx (stealth, a future auth redirect, a trailing-slash rewrite) looks like a successful run.

## The fix

1. Exempt `/api/internal/*` from the origin lock in middleware. These routes check `x-cron-secret` themselves.
2. Point both crons at the app's private domain (`made-of.railway.internal:3000`) instead of `madeof.app`.
3. Change the cron start commands to fail on anything but HTTP `200`, and to print the response body.
4. Check the daily schedule for gaps left while the dailies cron did nothing.

Do the steps in order. Step 1 has to ship before the origin lock is turned on (`ORIGIN_LOCK_DISABLED` unset). Today the lock is off, so steps 2–3 would work without it, but they would start failing with `404 Not found` the day the lock goes on.

---

## Step 1: exempt `/api/internal` from the origin lock (code)

In `src/middleware.ts`, the origin lock runs for every matched path except `/api/health` (excluded in `config.matcher`). Calls on the private network don't carry `x-origin-lock`, because only Cloudflare adds it.

Add an early return just before the `ORIGIN_LOCK_DISABLED` check:

```ts
  // Internal cron routes are called over Railway's private network, which
  // never carries the Cloudflare header. Each one checks x-cron-secret.
  if (pathname.startsWith("/api/internal/")) return NextResponse.next();
```

Notes:

- Leave stealth alone. `/api/internal` is already in `STEALTH_PUBLIC_PREFIXES`.
- The exemption also opens these routes on the public domain without the Cloudflare header. That's acceptable: every route under `/api/internal/` must check `x-cron-secret` and return 401 without it. Make it a rule for new internal routes, and say so in the comment.
- Hardening, optional: compare the secret with `timingSafeEqual` in `combine-dailies/extend/route.ts`, the way the reminder route already does. It currently uses `!==`.

Ship it: `just check`, commit, deploy `made-of`, and wait for the deployment to show **Success**.

## Step 2: confirm the private network reaches the app

The app listens on port **3000** (`ENV PORT=3000`, `HOSTNAME=0.0.0.0` in the Dockerfile; Railway doesn't set `PORT` on `made-of`). Its private domain is `made-of.railway.internal`.

Check it from inside the project (the CLI is at `~/.railway/bin/railway` if it isn't on `PATH`):

```bash
railway ssh --service made-of -- \
  node -e "fetch('http://made-of.railway.internal:3000/api/health').then(r=>console.log(r.status)).catch(e=>{console.error(e.message);process.exit(1)})"
```

Expect `200`.

**If it fails with `ECONNREFUSED` or a timeout:** older Railway environments have an IPv6-only private network, and `HOSTNAME=0.0.0.0` listens on IPv4 only. Set the service variable `HOSTNAME=::` on `made-of`. It listens on both IPv6 and IPv4, so the public domain keeps working. Redeploy and check again. Don't continue until this prints `200`.

## Step 3: new cron start commands

On **each** cron service, add a variable that references the app's private domain, so a rename can't leave it stale:

```
INTERNAL_URL=http://${{made-of.RAILWAY_PRIVATE_DOMAIN}}:3000
```

Keep `WEB_URL` for now so rollback is one edit. Delete it once a week has passed with clean runs.

Then replace each start command (Service → Settings → Deploy → Custom Start Command). Both crons run `curlimages/curl`, whose `sh` is busybox. The commands only use what's in that image.

**`daily-reminder-cron`** (hourly, `0 * * * *`):

```sh
sh -c 'set -eu; test -n "$INTERNAL_URL" || { echo "INTERNAL_URL is empty" >&2; exit 2; }; code=$(curl -sS --retry 3 --retry-all-errors --max-time 120 -o /tmp/out -w "%{http_code}" -X POST -H "x-cron-secret: $CRON_SECRET" "$INTERNAL_URL/api/internal/notifications/daily-reminder"); cat /tmp/out; echo; test "$code" = 200 || { echo "HTTP $code" >&2; exit 1; }'
```

**`combine-dailies-cron`** (daily, `0 18 * * *`). `--max-time` is **300**: the extend route can wait a few minutes for a difficulty measurement when a theme has never been measured, and the old 60 s limit would cut that off.

```sh
sh -c 'set -eu; test -n "$INTERNAL_URL" || { echo "INTERNAL_URL is empty" >&2; exit 2; }; code=$(curl -sS --retry 3 --retry-all-errors --max-time 300 -o /tmp/out -w "%{http_code}" -X POST -H "x-cron-secret: $CRON_SECRET" "$INTERNAL_URL/api/internal/combine-dailies/extend"); cat /tmp/out; echo; test "$code" = 200 || { echo "HTTP $code" >&2; exit 1; }'
```

What changed from the old command:

| Old | New | Why |
| --- | --- | --- |
| `$WEB_URL` (`https://madeof.app`) | `$INTERNAL_URL` (private, port 3000) | Cloudflare is no longer in the path. |
| `-f` | `-o /tmp/out -w "%{http_code}"` + `test "$code" = 200` | Any 3xx, 4xx or 5xx exits 1, and Railway shows the run as crashed. |
| body discarded on error | `cat /tmp/out` always | The run's JSON (`ok`, `written`, `failed`, `sent`…) or the error body ends up in the cron's logs. |
| — | `set -eu` | An unset `CRON_SECRET` stops the run instead of sending an empty header. |

`--retry` still retries transient failures (connection errors, 408, 429, 5xx) without `-f`.

## Step 4: verify

The crons only run on schedule, so verify the next scheduled runs. Redeploying a cron service doesn't trigger a run.

**Reminder cron** (next full hour):

```bash
railway logs --service daily-reminder-cron            # expect {"ok":true,...} on one line, no "HTTP ..." line
railway logs --service made-of --http --since 2h \
  --path /api/internal/notifications/daily-reminder   # expect POST ... 200
```

**Dailies cron** (18:00 UTC = 02:00 +08:00):

```bash
railway logs --service combine-dailies-cron           # expect {"ok":true,"themeCode":"...","written":N,"failed":[]...}
railway logs --service made-of --http --since 12h \
  --path /api/internal/combine-dailies/extend         # expect POST ... 200
```

The first real dailies run may show `written` > 0, because it backfills days the dead cron never filled. That's expected. Any entry in `failed` lists days the solver couldn't build. Fix those from the admin page in step 5.

**Check that failures are visible:** once, temporarily set `INTERNAL_URL` on `daily-reminder-cron` to `http://${{made-of.RAILWAY_PRIVATE_DOMAIN}}:3000/nope`. The next run should show **Crashed** with `HTTP 404`. Then set it back.

## Step 5: check the daily schedule for gaps

The dailies cron never ran while stealth was on (at least the 7 runs still in the logs, and likely since it was set up). Open `/admin/combine/daily` and check that every day from today through the next 30 has a list. Fill any gap from that page rather than waiting for the cron. A missing day for a player's local date breaks their daily.

## Rollback

- **Crons:** set each start command back to the old one below and redeploy the cron service. `WEB_URL` is still set.

  ```sh
  sh -c 'test -n "$WEB_URL" || { echo "WEB_URL is empty" >&2; exit 2; }; curl -fsS --retry 3 --retry-all-errors --max-time 120 -X POST -H "x-cron-secret: $CRON_SECRET" "$WEB_URL/api/internal/notifications/daily-reminder"'
  ```

  (the dailies cron is the same with `--max-time 60` and `/api/internal/combine-dailies/extend`).
- **Middleware:** revert the commit. That's harmless while `ORIGIN_LOCK_DISABLED=1`. Once the lock is on, rolling it back breaks the private calls (404), so roll back the crons first.
- **`HOSTNAME=::`:** delete the variable to go back to `0.0.0.0` from the Dockerfile.

## Checklist

- [ ] Step 1 middleware exemption shipped (task: ___)
- [ ] Step 2 private health check returns 200 (note whether `HOSTNAME=::` was needed)
- [ ] Step 3 `INTERNAL_URL` + new start command on `daily-reminder-cron`
- [ ] Step 3 `INTERNAL_URL` + new start command on `combine-dailies-cron`
- [ ] Step 4 one clean reminder run and one clean dailies run in logs
- [ ] Step 4 forced failure shows as Crashed, then restored
- [ ] Step 5 no gaps in `/admin/combine/daily` for the next 30 days
- [ ] One week later: remove `WEB_URL` from both crons
