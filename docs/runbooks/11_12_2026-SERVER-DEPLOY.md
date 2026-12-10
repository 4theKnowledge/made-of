# Deploying apps/server as its own Railway service (Phase 2d)

**Status (2026-12-11):** steps 0–4 done (Claude via the Railway CLI, with your go-ahead at each step). Step 5: the hourly reminder cron ran on `made-of-server` through the web's proxy (22:01 UTC); you confirmed the signed-in site works as before (11 Dec 2026). Step 6 is a later follow-up. Written for T-0568. You run every Railway step; no values appear here.
**Goal:** apps/server runs as a second Railway service on the private network. The web service (`made-of`, Next) proxies the moved route groups to it, the crons and predeploy run where they should, and rollback is a single variable plus a rebuild.

Background: React Native port runbook (`docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`) §4, Phase 2, step 4 and the D7 decision. Railway basics: `docs/runbooks/29_10_2026-SERVICES.md`. Crons: `docs/runbooks/09_12_2026-CRON_PRIVATE_NETWORK.md`.

---

## What's in the repo for this

| Piece | Where | What it does |
| --- | --- | --- |
| Server image | `apps/server/Dockerfile` (build context: repo root) | Builds `apps/server/build.mjs` (one CJS file, no Next) and the predeploy bundle (`scripts/build-scripts.mjs`). Runtime: `node --enable-source-maps dist/index.js`, `PORT=4000`, `LISTEN_HOST=::` (IPv6 and IPv4), Docker `HEALTHCHECK` on `/api/health`. Checked locally: the image builds, the predeploy runs against the compose DB, the server boots healthy and enforces the origin lock. |
| Server predeploy | `apps/server/predeploy.sh`, copied into the image as `scripts/predeploy.sh` | migrate → seed-if-empty → backfill-handles → invalidate-stale-combine-runs → compute-daily-difficulty. Only migrate and seed-if-empty can fail the deploy. |
| Migration lock | `src/db/migrate.ts` | Holds a Postgres advisory lock while migrating, so the web's and the server's predeploys can run at the same moment: the second waits, then has nothing to apply. |
| `SERVER_ORIGIN` build arg | root `Dockerfile`, build stage | `next.config.ts` fixes the proxy rewrites at build time, so the web needs `SERVER_ORIGIN` as a build arg as well as at runtime. Unset or empty means no proxy, which is how production runs today. |
| Proxy timeout | `next.config.ts` (`experimental.proxyTimeout: 300_000`) | Next's rewrite proxy cuts requests off at 30 s by default. The daily schedule extend (the cron and the admin's Regenerate) can take minutes. |

## Decisions

- **Predeploy runs on both services.** The web keeps its own preDeployCommand (`sh scripts/predeploy.sh` from the web image) until Next is retired. The server gets the same command, which runs the server image's script. Each service migrates before it takes traffic, whichever deploys first, and the advisory lock keeps two migrations from colliding. The other steps are idempotent. `compute-daily-difficulty` runs only in the server's chain: the server owns the daily cron and the Combine routes.
- **The server gets no public domain in 2d.** Cloudflare and the public domain stay on the web service. The web reaches the server over the private network. The native app gets a public API host in Phase 3.
- **Crons stay where they are on the day of the switch.** Once `SERVER_ORIGIN` is set, requests to `/api/internal/*` reach the server through Next's proxy. Pointing the crons straight at the server is a follow-up (step 6) and needs one code change first.
- **One replica.** Rate limits and the snapshot are in memory (CLAUDE.md). Don't scale the server past one.

---

## Step 0: before you start

1. **Check which URL the crons call today.** Look at `combine-dailies-cron` and `daily-reminder-cron` → Variables / Start command.
   - `WEB_URL=https://madeof.app` (the old command): it goes through Cloudflare, which adds `x-origin-lock`. This keeps working after the switch.
   - `INTERNAL_URL=http://<made-of private domain>:3000`: the origin lock has been on since 10 Dec (T-0530), and `src/middleware.ts` does **not** exempt `/api/internal`. Step 1 of the cron runbook was never shipped, so these calls get **404** today. Check the cron logs. If they 404, set the cron back to `WEB_URL` now. Don't wait for 2d.
2. **Check `CODE_SEED` on `made-of`.** If it isn't set, the web hashes item and link codes with a random seed each boot. The server must use the same seed, so set `CODE_SEED` on `made-of` first (a random 32+ character string) and deploy it on its own. Codes change once, at that deploy, which happens on every web restart today anyway.
3. **Check the web's predeploy.** The web's `scripts/predeploy.sh` doesn't run `compute-daily-difficulty`, though `package.json`'s `predeploy` and CLAUDE.md say predeploy measures difficulty. Today the extend route and the runtime warm it lazily. After 2d the server's predeploy runs it. Nothing to do here; this is so the first server deploy's longer predeploy (up to `DAILY_DIFFICULTY_BUDGET_MS`, default 12 min) doesn't surprise you.

## Step 1: create the service

In the `made-of` project, same environment as the web:

1. **New service → GitHub repo**, this repo, branch `main`. Name it `made-of-server` (the rest of this doc assumes that name; if you choose another, use it in the `${{...}}` references).
2. **Settings → Build:** builder **Dockerfile**. Add the service variable `RAILWAY_DOCKERFILE_PATH=apps/server/Dockerfile`. The build context stays the repo root, which the Dockerfile expects.
3. **Settings → Deploy:**
   - Custom start command: leave empty (the image's `CMD` is `node --enable-source-maps dist/index.js`).
   - Pre-deploy command: `sh scripts/predeploy.sh`.
   - Healthcheck path: `/api/health` (ungated on the server, like the web's).
   - Replicas: **1**. Region: **Singapore**, same as Postgres and the web.
   - No volume.
4. **Settings → Networking:** no public domain. Note the private domain (`made-of-server.railway.internal`).
5. Optional, later: once the service exists, Railway will report the BuildKit cache id it accepts. Add the `npm ci` cache mount to `apps/server/Dockerfile` with that id (see the comment there) if builds are slow.

## Step 2: server variables

Use Railway reference variables (`${{made-of.NAME}}`, `${{Postgres.DATABASE_URL}}`) for anything the web also has, so each value lives in one place and a rotation reaches both services. Set only the ones the web has set; skip a row the web leaves unset.

**Required**

| Variable | Value | Why |
| --- | --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Everything. Use the private URL, as the web does. |
| `PORT` | `4000` | The image defaults to 4000. Setting it on the service makes sure Railway's health check and `SERVER_ORIGIN` agree. |
| `CODE_SEED` | `${{made-of.CODE_SEED}}` | Item and link codes must match the web's (both hold a snapshot). |
| `BETTER_AUTH_SECRET` | `${{made-of.BETTER_AUTH_SECRET}}` | The server reads sessions from request cookies (Link, admin, account, Combine). |
| `BETTER_AUTH_URL` | `${{made-of.BETTER_AUTH_URL}}` | The public site URL, not the server's private one: cookies and magic links are for the site. |
| `NEXT_PUBLIC_SITE_URL` | `${{made-of.NEXT_PUBLIC_SITE_URL}}` | Read at **runtime** on the server (the CSRF origin check, links in emails). Not inlined: the server isn't a Next build. |
| `ORIGIN_LOCK_SECRET` | `${{made-of.ORIGIN_LOCK_SECRET}}` | Proxied requests carry Cloudflare's `x-origin-lock` through Next, and the server checks it the same way. Without it, production answers **503** to everything except `/api/health`. Never set `ORIGIN_LOCK_DISABLED`. |
| `COMBINE_SIGNING_SECRET` | `${{made-of.COMBINE_SIGNING_SECRET}}` | The guest player cookie (`madeof_anon`) on the Combine routes. It must match, or guests lose their runs when a request moves between the two processes. |
| `CRON_SECRET` | `${{made-of.CRON_SECRET}}` | `/api/internal/*`. |
| `NEXT_ORIGIN` | `http://${{made-of.RAILWAY_PRIVATE_DOMAIN}}:8080` (the web listens on Railway's `PORT`, 8080, not the image's 3000; `PORT` isn't a referenceable variable) | The server forwards paths it doesn't serve yet to Next. Harmless when everything is served. |

**Same as the web, when set there**

| Variable | Used by |
| --- | --- |
| `STEALTH_MODE` | The request gates. Must match the web's, or direct and proxied requests behave differently. |
| `INVITES_REQUIRED` | The sign-in request and Better Auth (auth slice). |
| `RESEND_API_KEY`, `RESEND_FROM`, `RESEND_FROM_DAILY` | Magic links and the daily reminder email. |
| `EMAIL_ASSET_BASE` | Images in emails. |
| `NOTIFICATION_UNSUBSCRIBE_SECRET` | Signed unsubscribe links (the reminder skips sending without it). |
| `DAILY_REMINDER_EMAIL_ENABLED`, `DAILY_REMINDER_AUDIENCE`, `DAILY_REMINDER_DEFAULT_ON` | The reminder job. |
| `COMBINE_DAILY_ENABLED` | The Combine daily routes, the reminder and the schedule. |
| `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | Server-side capture (posthog-node) reads them at runtime. |
| `POSTHOG_PERSONAL_API_KEY` | Only if the web has it (server-side flags). Nothing in the code reads it today. |
| `NODE_OPTIONS` | Only if you override it on the web. The image sets the same Happy Eyeballs timeout as the web image (T-0390). |

**Predeploy only (optional):** `DAILY_DIFFICULTY_BUDGET_MS` (default 12 minutes), `DAILY_DIFFICULTY_SKIP=1`.

**Never on the server:** `DEV_LOGIN_KEY`, `NEXT_PUBLIC_DEV_ADMIN_EMAIL`, `DEV_ADMIN_EMAILS` (dev only; the code ignores them in production, but don't set them), `ORIGIN_LOCK_DISABLED`, `ALLOW_DISCOVERY_WIPE`. Railway sets `RAILWAY_GIT_COMMIT_SHA` itself (`/api/version`).

To recheck the list after more route groups move: `node apps/server/build.mjs && grep -o 'process\.env\.[A-Z_0-9]*' apps/server/dist/index.js | sort -u`, plus whatever the `@/lib` modules read through `process.env[...]`.

## Step 3: deploy the server alone

Deploy `made-of-server`. Nothing points at it yet, so this can't affect players.

1. The deploy log shows, in order: `predeploy (server): migrate...`, `migrations applied`, `seed-if-empty: items table has N rows, skipping seed.`, the backfill and invalidate lines, `[compute-daily-difficulty] ...`, `predeploy (server): done.` Then `[server] listening on :::4000` and no `CODE_SEED is unset` warning.
2. The deployment goes **Active**, so Railway's health check on `/api/health` passed.
3. Private reachability from the web:

   ```bash
   railway ssh --service made-of -- \
     node -e "fetch('http://made-of-server.railway.internal:4000/api/health').then(async r=>console.log(r.status, await r.text())).catch(e=>{console.error(e.message);process.exit(1)})"
   ```

   Expect `200 {"ok":true}`.
4. The origin lock is on: the same command with `/api/search?q=rock` and `redirect: 'manual'` prints `307 /sign-in` under stealth mode (`404 Not found` without it), because the request has no `x-origin-lock`.

## Step 4: point the web at the server

On `made-of`:

1. Add `SERVER_ORIGIN=http://${{made-of-server.RAILWAY_PRIVATE_DOMAIN}}:4000`. The root `Dockerfile` declares it as a build `ARG`, so Railway passes it to the build. It's also there at runtime, where `src/instrumentation-node.ts` uses it to follow the server's snapshot reloads.
2. Deploy. The new deployment must be a **fresh build** (the deployment shows a Build step), because the rewrites are fixed at build time. If Railway only restarts, push an empty commit or use "Deploy latest commit".
3. Leave the web's pre-deploy command (`sh scripts/predeploy.sh`) and every other web variable as they are. Next still renders pages, serves the routes that haven't moved, and keeps its route handlers as the fallback.

## Step 5: verify

Through the public site (`https://madeof.app`):

- [ ] Pages and `/api/health` answer as before (under stealth mode: `/` 307 to sign-in, `/sign-in` 200).
- [ ] Web deploy log: no `[next] could not follow snapshot reloads`.
- [ ] A moved read works: search, an item page's neighbours, the Directory, a Link daily move, the Combine board.
- [ ] Sign in, open Account (stats, collections, run history). The session reaches the server.
- [ ] A guest Combine run keeps its board across moves (the `madeof_anon` cookie and `COMBINE_SIGNING_SECRET`).
- [ ] An admin edit in `/admin` (change an item's fact and save). The **web** log shows `[next] snapshot reloaded on announce (vN, … items)`. Only the server announces admin reloads, so this proves admin writes reach the server and Next follows.
- [ ] `/admin/combine/daily` → Regenerate a day. It finishes without a 504 (the 300 s proxy timeout).
- [ ] Crons: the next `daily-reminder-cron` run (on the hour) and `combine-dailies-cron` run (18:00 UTC) both log `{"ok":true,...}`.
- [ ] Server log: no `[server] ... ` error lines from `onError` over the first hour.

## Step 6 (follow-up): crons straight to the server

Today the crons reach the server through Cloudflare and Next. To cut both hops out:

1. **Code first:** exempt `/api/internal/` from the origin lock on the server. Calls on the private network never carry the Cloudflare header, and each internal route checks `x-cron-secret` itself. In `apps/server/src/gates.ts`:

   ```ts
   // Cron routes are called over Railway's private network, which never
   // carries the Cloudflare header; each one checks x-cron-secret itself.
   const isUngated = (pathname: string) =>
     pathname.startsWith("/api/health") || pathname.startsWith("/api/internal/");
   ```

   Make `extend` compare the secret with `timingSafeEqual`, as the reminder route already does, and add a gates test. Ship and deploy the server.
2. On each cron service: `INTERNAL_URL=http://${{made-of-server.RAILWAY_PRIVATE_DOMAIN}}:4000`, and use the start commands from `09_12_2026-CRON_PRIVATE_NETWORK.md` step 3 (fail on anything but 200, print the body). Keep `WEB_URL` so rollback is one edit.
3. Verify as in that runbook's step 4, with `railway logs --service made-of-server`.

## Rollback

- **Proxy off:** delete `SERVER_ORIGIN` on `made-of` and deploy a **fresh build**. Deleting the variable without a rebuild leaves the rewrites baked in, so Next keeps proxying to a server you may have stopped. Next's own route handlers serve everything again. The server can stay up, idle, or be removed.
- **Crons (only if step 6 was done):** set the start command back to `WEB_URL`, as in the cron runbook's rollback.
- **Schema:** nothing to undo. Both services run the same commit's migrations, and the server's predeploy applies exactly what the web's would.
- **`CODE_SEED`** (if you added it in step 0): keep it. Removing it only brings back a random seed on every boot.

## Checklist

- [x] Step 0: cron URLs checked (fixed to `WEB_URL` if they were 404ing); `CODE_SEED` set on `made-of`
- [x] Step 1: `made-of-server` created (Dockerfile path, pre-deploy, health check, 1 replica, Singapore, no public domain)
- [x] Step 2: server variables set (references to `made-of` where shared)
- [x] Step 3: server deployed alone; predeploy log clean; private health 200; direct `/api/search` 404
- [x] Step 4: `SERVER_ORIGIN` on `made-of`, fresh build deployed
- [x] Step 5: every verification box above
- [ ] Step 6 (later): crons straight to the server
