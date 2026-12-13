# Knowledge-base MCP server: playbook

Status: building (T-0682). Phases 1 to 4 are done: reads and audits, the
proposal model for neutral changes (T-0689), and since 13 Dec 2026
play-affecting proposals approved against the play-impact report (T-0695).
Agents never write to the knowledge base; every change is a proposal an
admin approves at `/admin/kb` (section 5). Phase 5, production through a
scoped token (T-0690), is built; its read-only rehearsal on production is
next. Phase 0's API gaps are closed except G2's draft default (waits on
decision 2 in section 12).

**Decisions (13 Dec 2026):**

- **Claude Code only.** The MCP is a local stdio process, pointed at
  production later with a propose-only token (4.4). Hosting it on Railway
  and claude.ai or Desktop connectors (which need OAuth) are deferred; the
  phone reaches Claude Code through remote control.
- **Agents only propose.** MCP agents never write into the knowledge base,
  locally or in production. They keep a central list of proposed actions,
  which they may add to, revise and withdraw as much as they like. An
  admin approves or rejects each one, or a batch, in `/admin/kb`. Approval
  is the only way a proposal is applied.

This is the design and how-to for an MCP server that lets an agent
(Claude Code) enrich, refine and audit the Made Of knowledge base: facts,
evidence and sources, recipes, themes, pictograms and canaries.

The one constraint that shapes everything: **nothing an agent does reaches
the knowledge base without an admin's approval, and no approved change may
end a player's run, change their collection or score, or change the rules
of play unless the admin approves that knowingly, and even then never
delete player data.**

Read with: `CLAUDE.md` (hard rules, content model),
`docs/10_12_2026-WAYS-OF-WORKING.md` (Data and contracts, API routes,
admin previews), `pm/ways_of_working.md`.

---

## 1. Recommendations in brief

1. **A local stdio MCP server, `apps/kb-mcp`** (built), on the TypeScript
   MCP SDK and zod. It is an **HTTP client of the admin API**, never a
   database client.
2. **Agents propose; admins approve** (section 5). Every change an agent
   wants is a **proposal** in a central list (`kb_proposals`), grouped in
   **batches**. Agents add, revise and withdraw their own open proposals
   freely. Nothing is written to the knowledge base until an admin
   approves it in **`/admin/kb`** (5.6), and approval applies it through
   the same code the admin routes use: validators, the invariant check,
   the sanitiser, the audit log, the snapshot reload and scoped run-ending.
3. **The play class sets how much review a proposal needs**, not who may
   write (section 3): neutral proposals show a diff and can be approved in
   bulk; play-affecting ones also carry a **play-impact report** (5.7) and
   are applied in a quiet window.
4. **Every proposal records what it expects to replace.** On approval the
   server checks those values still hold and marks the proposal **stale**
   rather than overwrite a newer edit (5.4).
5. **No deletes.** There is no delete operation. Items are archived
   (status `draft`), never deleted: deleting an item cascades away every
   player's `combine_discoveries` row for it. Recipes are edited in place.
6. **Never touch player tables.** No tool or proposal reads or writes
   `combine_discoveries`, `progress`, `combine_runs`, `link_runs`,
   `reactions`, `auth_*` or `users` rows; impact reports carry **counts**.
7. **Production gets a propose-only token** (4.4): the worst a leaked token
   or a misled agent can do is file proposals for an admin to reject.
   Approving needs a signed-in admin, never a token.
8. **Fewer promotions** is the headline editing guideline: about 30% of
   playable recipes are one-ingredient recipes (promotes) and 113 items
   can only be made by promoting. Replace them with realistic, sourced
   multi-ingredient recipes where the science supports it (section 8.1).

---

## 2. What the knowledge base is, and what reads it

### 2.1 Tables (all in `src/db/schema.ts`)

| Table | What it holds | Edited today by |
| --- | --- | --- |
| `items` | `slug` (identity anchor for the UUIDv5 id), `name`, `tier`, `kind`, `fact`, `firstAppeared`, `symbol`, `pictogram`, `status` (`draft`/`review`/`live`), `isCanary`, `isCombineExcluded`, `tags[]` | `src/api/admin/items.ts`, `items/[id].ts`, `items/bulk.ts`, `items/[id]/publish.ts`, `unpublish.ts`, bulk upload |
| `kinds` | Vocabulary of what an item is, plus a fallback pictogram | `src/api/admin/kinds.ts`, `kinds/[id].ts` |
| `recipes` | One or more per item; `position` 0 is the primary | `src/api/admin/recipes.ts`, `recipes/[id].ts` |
| `links` | `type` f/w/n/s/e, `confidence`, `note`, `isCanary`; exactly one of `recipeId`/`itemId` | `src/api/admin/links.ts`, `links/[id].ts` (shape is immutable; PATCH only confidence, note, isCanary) |
| `link_evidence` | Per link: `type`, `stance` (supports/contradicts), `summary` | **bulk upload only** (`src/lib/bulk-upload/apply.ts`) |
| `sources`, `evidence_sources` | Citations (`code` like `src:martin-2008`, `kind`, title, authors, year, url) | **bulk upload only**; existing sources are never overwritten |
| `combine_themes`, `item_combine_themes` | Theme definitions (`collectionVersion`, `isPublished`, `closureConfig`, pictogram) and membership (`source` manual/closure) | `src/api/admin/combine-themes*.ts`, `items/[id]/themes.ts`, `items/bulk.ts` |

### 2.2 How an edit reaches players

1. The admin route writes in a transaction and, for shape changes, runs
   `assertInvariants` (`src/lib/admin-guard.ts` → `src/data/invariants.ts`):
   every item must reach `big bang`, and no theme may hold a dead-end raw
   (an item only used by one-ingredient recipes). A new problem rolls the
   write back with a 422.
2. `reloadSnapshot()` (`src/graph/live.ts`) rebuilds the in-memory graph
   from **live items only** (`loadRowsFromDb({ liveOnly: true })`), and
   `src/graph/live-sync.ts` tells the other process (Next or `apps/server`)
   over Postgres NOTIFY.
3. If the change was structural, the route ends in-flight Combine runs:
   `invalidateRunsForItems` / `invalidateRunsForThemes` /
   `invalidateRunsForTheme` / `invalidateAllActiveRuns`
   (`src/combine/run-store.ts`). Since T-0619 each run is **banked first**,
   so the score reaches the leaderboard, but the run still ends.
4. Readers of the new snapshot:

| Reader | What it uses | Where |
| --- | --- | --- |
| Combine bundle | For each in-theme item, each recipe's **recipe-scoped f, w, n and e** links (item-level links never enter Combine). 1-part recipes become promotes; self-ref collapses and recipes bigger than the board (36 parts) are dropped (`isPlayableRecipe`, `src/combine/parts.ts`). Over 7 parts a recipe plays only as an endgame tile, when nothing else in the theme uses its output; otherwise it is dropped and the validator reports `oversized-ingredient` (`dropOversizedIngredients`, `packages/core/src/combine/recipe-size.ts`, T-0736). A recipe whose parts aren't all in the theme is dropped. | `src/combine/data.ts` |
| Promote | A 1-part recipe never fires on placement (`r.all.length < 2`, `src/combine/match.ts`); the player uses the explicit `promote` action, which costs a turn | `src/combine/engine.ts` (`case "promote"`) |
| Missions | Item `kind` (ship missions count `object`, `food`, `tool`, `part`, `information` as finished things) | `src/combine/missions.ts` (`FINISHED_KINDS`) |
| Ages | Recipe count per theme; `combine_season.numAges` only grows, so an edit can announce "a new age" | `src/combine/data.ts`, `combineSeason` |
| Combine daily | Frozen per-day payloads in `combine_dailies`; solve rates in `combine_difficulty`, keyed by the bundle, re-measured in the background for items whose chain changed | `src/combine/daily-schedule-db.ts`, `difficulty-db.ts`, `manifest-solver.ts` |
| Theme completion | `collectionVersion` bumps on any membership change; completed players drop below 100% | `src/combine/completion-impact.ts`, `theme-version.ts` |
| Daily link | **Every** link of every type, item-level and canary included, is a move (`node.neighbours`); puzzle generation and free play filter on confidence (established/strong). `daily_puzzles.par` is stored, moves are checked against the live graph. | `src/graph/link.ts`, `link-puzzle.ts`, `link-schedule.ts` |
| Explore, item pages, search, sitemap, llms.txt | Live items; canaries filtered | `src/graph/explore.ts`, `queries.ts`, `search.ts`, `src/app/sitemap.ts`, `src/app/llms.txt/route.ts` |
| Pictograms | Per-item SVG, else the kind's; shipped as a hashed bundle; also drawn in OG and share images | `src/pictograms/bundle.ts`, `static-svg.ts` |

KB edits never need an `ENGINE_VERSION` bump: the bundle is data, and the
routes end runs instead. KB tools must never touch `src/combine/engine.ts`.

---

## 3. Play classes

Every operation (5.3) has one class.

| Class | Meaning | Examples | Today's routes |
| --- | --- | --- | --- |
| **N: neutral** | Changes what players read, not what they can do. No run ends. | `fact`, `firstAppeared`, `symbol`, `tags`, `name` (slug unchanged), item/kind/theme pictograms, theme label/description, link `note`, evidence entries, sources, recipe `label` | `items/[id]` PATCH treats these as cosmetic; recipe label; theme label/description/pictogram; pictogram bulk apply (no invalidation) |
| **L: Link-sensitive** | No Combine effect, but can change the Daily link's moves or par | Creating or removing an **item-level** link (n, s), changing a link's `confidence`, adding a canary link | `links` POST/DELETE (today these also end Combine runs for the touched items' themes) |
| **C: Combine-affecting** | Changes recipes, bundle membership or missions. Ends in-flight runs of the touched themes. | Recipe-scoped links (f, w, n, e), recipe create/delete/reorder, item `tier`, `kind`, `status`, `isCombineExcluded`, `isCanary`, theme membership, `closure_config`, `is_published` | All of these invalidate runs today |
| **D: destructive** | Can remove player data or progress | Item delete (cascades discoveries), recipe delete (orphans `reactions` on that recipe id), removing theme members (`force: true` past the T-0222 confirm), unpublishing an item players have found, kind delete | `items/[id]` DELETE, `items/bulk-delete`, `recipes/[id]` DELETE, theme DELETE |

The class no longer decides who writes: agents never write (section 5).
It decides how a proposal is reviewed and what applying it does:

| | N | L | C | D |
| --- | --- | --- | --- | --- |
| Agent may propose | yes | yes | yes | no operation exists; archive instead. Removing theme members is proposed as C and shows the player counts |
| Review shows | the diff | the diff and the Link section of the impact report | the diff and the full impact report | n/a |
| Approve in bulk | yes, a whole batch | yes, once the report is clean | per batch, once the report has no blocking result | n/a |
| On apply | ends no run | ends no run | ends runs in the touched themes, banked first | n/a |
| When | any time | any time | in a quiet window (5.9) | n/a |
| Canaries | | owner only | owner only | |

Two edge notes:

- `name` is neutral for play but players see it in share text and OG
  images. A rename needs a look at `/admin/share` (ways of working, admin
  previews). Never change `slug`: it anchors the UUIDv5 id
  (`itemIdForSlug`, `src/data/rows.ts`), and a slug drift once cascaded
  away discoveries on reseed (T-0365..T-0372).
- `confidence` is cosmetic for Combine, but the Link generator and free play
  traverse only established/strong edges, so lowering a link to
  `debated` can lengthen or break a free-play pair. Classed L.

---

## 4. Architecture

### 4.1 Where it lives

- `apps/kb-mcp/` as an npm workspace, like `apps/server`. Dependencies:
  `@modelcontextprotocol/sdk`, `zod` (root already uses zod 4), and
  `@made-of/contract` for shared request/response schemas where they exist.
- It **does not import `@/…` server code** and has no `DATABASE_URL`. It is
  a typed client of `/api/admin/*`. Anything that needs whole-graph
  computation (audits, impact) runs **in the app**, behind new admin
  endpoints (section 9), reusing `src/data/invariants.ts`,
  `src/app/admin/combine/themes/validator.ts` (move to `packages/core` so
  server and UI share it), `src/combine/data.ts` and
  `src/combine/manifest-solver.ts`.
- Tools carry MCP annotations: `readOnlyHint` for reads and audits,
  `destructiveHint: false` everywhere (no destructive tool exists),
  `idempotentHint` where true. The play class goes in each tool's
  description's first line so the agent sees it.

### 4.2 Why the admin API, not the database

| | Admin API (recommended) | Direct DB |
| --- | --- | --- |
| Invariant audit (big bang reach, dead-end raws) | yes, per write | must reimplement |
| Pictogram sanitiser (`packages/core/src/pictograms/sanitise.ts`) | yes | must remember |
| Admin audit log (`admin_audit`, `src/lib/admin-audit.ts`) | yes | none |
| Snapshot reload + NOTIFY to the other process | yes | must call `/api/admin/snapshot/reload` by hand (T-0160) |
| Structural vs cosmetic run invalidation | yes | none: runs replay against a changed bundle |
| T-0222 player-impact confirm on theme changes | yes | none |
| Works against production later | yes, with a token | needs a prod DB credential on a laptop |

### 4.3 Transport and auth

**Phase 1 to 3: local stdio.** Registered in the project's `.mcp.json`
(no secrets in it; values from the shell environment):

```json
{
  "mcpServers": {
    "made-of-kb": {
      "command": "npx",
      "args": ["tsx", "apps/kb-mcp/src/index.ts"],
      "env": { "KB_API_ORIGIN": "http://localhost:3000" }
    }
  }
}
```

As built, `.mcp.json` starts `apps/kb-mcp/node_modules/.bin/tsx
apps/kb-mcp/src/index.ts`; `apps/kb-mcp` is its own package installed on
the host (`just kb-mcp`), because the root's `node_modules` lives in the
compose volume. The server reads `KB_API_ORIGIN` (loopback only),
`DEV_LOGIN_KEY` and `KB_ADMIN_EMAIL` from the environment, falling back to
`DEV_LOGIN_KEY` and `NEXT_PUBLIC_DEV_ADMIN_EMAIL` in `.env.local` as
`just login` does, and signs in through `POST /api/dev/login`
(`Authorization: Bearer <DEV_LOGIN_KEY>`, body `{ email }`), keeping the
session cookie in memory. That route is dev-only behind four fail-closed
gates (CLAUDE.md, "Dev login for agents"), and admin emails are promoted
automatically. Writes pass through `adminSessionFor`
(`src/lib/admin-guard.ts`) like any web admin write. Send
`x-made-of-client: kb-mcp` on every request so audit rows can tell MCP
writes apart (needs a column; section 9). Do not send `app`: that header
triggers the app's step-up rule.

**Phase 5: production.** How the local stdio server reaches
production (sign-in, server changes, guardrails) is section 4.4. There is no admin token today: admin
auth is a Better Auth session cookie, with step-up only for the native
app. Do not paste a browser cookie into the MCP: it carries every admin
power for the life of the session. Instead add **scoped admin tokens**:

- table `admin_tokens`: owner user id, hash of the secret, `scopes[]`,
  `expires_at` (days, not months), `last_used_at`, `revoked_at`;
- `adminSessionFor` accepts `Authorization: Bearer mo_kb_…`, resolves the
  owning admin, and checks the route against the token's scope;
- scopes: `kb:read`, `kb:audit`, `kb:propose` (file, revise and withdraw
  proposals). There is no write scope: approving and applying a proposal
  needs a signed-in admin session and refuses every token;
- tokens can never reach accounts, codes, banners, feedback, email-test,
  Combine runs, daily regenerate/reset, step-up, or any DELETE;
- minted and revoked on the Tokens tab of `/admin/kb`; audit rows record the
  token id.

A remote MCP (Streamable HTTP) is **deferred** (scope decision above). If
it comes back, it is its own small Railway service rather than routes on
`apps/server`, so a bug or load spike can't reach players, and claude.ai
or Desktop connectors need OAuth on top of Better Auth. It changes who can
write to production from where, so it is an owner decision.

### 4.4 Local stdio against production

The plan is that the MCP keeps running **on your machine as a stdio process**
(Claude Code or Claude Desktop starts it) and talks to **production over
HTTPS** at `https://madeof.app/api/admin/*`. There is no server to host, and
nothing new is exposed except a token-authenticated path into routes that
already exist. Remote MCP (Streamable HTTP) stays optional, later.

```
Claude Code ──stdio──> kb-mcp (your laptop) ──HTTPS + Bearer token──> madeof.app (Railway, sin1)
                                                                       └─ /api/admin/* → same validators, audit, reload
```

#### What production does to such a client today (checked 12 Dec 2026)

| Layer | Behaviour today | Consequence for the MCP |
| --- | --- | --- |
| Edge | Cloudflare proxy is off (`EDGE=railway`, T-0625): requests go straight to Railway's edge, no origin lock | An HTTPS client reaches the app like a browser does. If the proxy is ever turned back on, Cloudflare adds the origin-lock header itself, but **Bot Fight Mode can challenge non-browser clients**: add a WAF skip rule for `/api/admin/*` with a bearer token, or keep BFM off |
| Stealth mode | `src/middleware.ts` returns 401 `sign_in_required` for any `/api/` request without a session cookie | **Blocks a token client before any route runs.** The middleware (and `apps/server/src/gates.ts`) must let `Authorization: Bearer mo_kb_…` through on `/api/admin/` paths, leaving the real check to the route |
| CSRF check | `isCrossOriginWrite` (`src/lib/request-rules.ts`) passes requests with no `Origin` | Fine: a Node client sends none |
| Admin auth | `adminSessionFor` (`src/lib/admin-guard.ts`) accepts a Better Auth session cookie with `role=admin` only; native-app writes also need a step-up | **No way in for a token yet**: needs the token path below |
| Rate limits | `visitorKey` keys on the client IP (`X-Real-IP` now) | Add a per-token limiter so one runaway agent can't flood admin writes |
| Dev login | `/api/dev/login` is 404 in production (four gates) | Never usable against production, by design |

#### Signing in: the human logs in, the agent never sees the secret

1. **Mint**: on the Tokens tab of `/admin/kb`, an admin creates a token: label,
   scopes (default `kb:read` + `kb:audit`), expiry (default 7 days, at most
   30). The page shows the secret once.
2. **Store**: in a terminal, *you* run `npx kb-mcp login --prod` and paste
   it at a hidden prompt. It is saved outside the repo: the OS keychain
   where there is one (macOS Keychain, libsecret), else
   `~/.config/made-of/kb-mcp/prod.token` with mode 600 (WSL has no
   keychain). Never in `.mcp.json`, never in an environment variable set in
   a committed file, never typed into the agent's chat.
3. **Use**: the stdio server reads the stored token at start and adds
   `Authorization: Bearer mo_kb_…` and `x-made-of-client: kb-mcp` to each
   request. Tool results never echo headers, tokens or cookies.
4. **Later, optional**: replace steps 1–2 with a device-code flow
   (`kb-mcp login --prod` shows a code, you approve it at
   `/admin/mcp/connect` while signed in, the CLI collects the token).
   Same token underneath, no copy and paste.

Revoke from the Tokens tab; expiry does the rest. `kb-mcp logout --prod`
deletes the local copy.

#### Server changes (all small, all needed before any production use)

- `admin_tokens` table: id, owner user id (must be an admin), `label`,
  `secret_hash` (SHA-256 of a 32-byte random secret, prefix `mo_kb_`),
  `scopes[]`, `expires_at`, `last_used_at`, `last_used_ip`, `revoked_at`.
- `adminSessionFor` accepts the bearer: looks up the hash (timing-safe),
  checks expiry, revocation and that the owner is still an admin, then
  checks the route against a **scope allowlist** kept beside the routes
  (default deny: a route not listed refuses every token). Tokens never need
  step-up (that rule is for the app's short sessions), so the token path
  must be explicit and not reuse the app header.
- Middleware and `apps/server` gates: a request carrying a `mo_kb_` bearer
  on `/api/admin/` skips the stealth cookie check (cheap prefix test only;
  the route does the real check).
- Per-token rate limiter (`src/api/rate-limit.ts`), keyed `token:<id>`.
- `admin_audit` gains `client` and `token_id` (gap G6), so every
  production MCP write shows who, with what, from where.
- What a token can never reach, whatever its scopes: accounts, sign-in
  codes, banners, feedback, email tests, Combine runs and dailies,
  step-up, exports of player data, and every DELETE.

#### Client guardrails in the MCP

- **Two fixed targets, no free-form URL.** `local` (`http://localhost:3000`,
  dev login) and `prod` (`https://madeof.app`, token). A token is only ever
  sent to the origin it was stored for, so a mistyped or injected URL can't
  leak it.
- **Production is chosen per session, not per call**: the server starts
  with `--target prod` (a second `.mcp.json` entry, `made-of-kb-prod`), and
  every tool result starts with `Target: production (madeof.app)`.
- **Only what the token allows.** The prod server only registers the
  tools its token's scopes allow; with `kb:read` alone, no proposal tool
  appears.
- **Proposals only, everywhere.** There is no write tool to allow. The
  approve tool exists only for the local target, for tests (6.5).

#### Never

- **A public Postgres proxy for the MCP.** The TCP proxy opened on
  11 Dec 2026 for the run recovery was closed the same day; a KB tool on a
  database connection skips every validator, the audit log and the
  snapshot reload.
- **`railway ssh` scripts for KB edits.** That was right for a one-off
  data repair (T-0624); for the KB it bypasses the same safeguards.
  Emergencies only, with a task.
- **Pasting a browser session cookie** into the MCP or its config.

#### Testing before production

No staging environment (decided 13 Dec 2026): production is a playtest
environment. Rehearse there directly, read-only first. The exit check: a
`kb:read` token can search and audit but every proposal tool is absent; a
`kb:propose` token can file and revise proposals and nothing else, and the
approve route refuses it; a revoked token gets 401 within one request.

#### As built (T-0690)

- `admin_tokens` (migration `0040_admin_tokens`); `kb_proposals.token_id`
  and `admin_audit.token_id`. Token logic and the scope list:
  `src/lib/admin-tokens.ts` (`TOKEN_ROUTES`, default deny). The gate:
  `adminSessionFor` in `src/lib/admin-guard.ts` judges a `Bearer mo_kb_…`
  request by the token alone, never a cookie, and refuses a check that
  can't name the route. The engine refuses approve, reject and revert from
  a token as a second lock (`token_cannot_decide`).
- Routes: `GET/POST /api/admin/kb/tokens` and `POST
  /api/admin/kb/tokens/[id]/revoke` (signed-in admins only),
  `GET /api/admin/kb/tokens/me` (the token describing itself; any scope).
- Stealth bypass: `isAdminTokenRequest` in `src/lib/request-rules.ts`, a
  shape test only (Edge-safe), used by `src/middleware.ts` and
  `apps/server/src/gates.ts`.
- Limits: 120 requests a minute per token, and 6 impact dry runs a minute.
- The Tokens tab of `/admin/kb`: mint (label, scopes, 1 to 30 days), the
  secret shown once, last use and IP, revoke.
- MCP: `KB_TARGET=prod` (the `made-of-kb-prod` entry in `.mcp.json`) is
  always `https://madeof.app`; `just kb-mcp-login`, `kb-mcp-logout`,
  `kb-mcp-status`. The token is stored in a file, mode 600, under
  `~/.config/made-of/kb-mcp/` (no keychain yet; a group- or
  world-readable file is refused). Tools register by the token's scopes
  (`apps/kb-mcp/src/scopes.ts`); the approve tool never registers there.
- Tests: `src/contract/__tests__/admin-tokens.contract.test.ts` (both
  servers), `src/lib/admin-tokens.test.ts`, the token cases in
  `src/lib/admin-guard.test.ts`, and the prod cases in
  `apps/kb-mcp/src/guards.test.ts`. Local stealth mode is off, so the
  bypass is proved by unit tests and by the rehearsal.

### 4.5 What it may read

The hard rule "never send the whole graph to the browser" is about
players. Admins can already export everything (`/api/admin/export`,
`/api/admin/bulk/snapshot`). The MCP still keeps reads small, because they
land in a model's context and in transcripts:

- One item's neighbourhood per read (`items/[id]` GET shape).
- Search returns names, ids, tier, kind, status, at most 50 per page.
- Audits return findings with a cursor, not raw graph dumps; the graph
  computation stays on the server.
- Never: user rows, emails, discoveries, runs, progress, reactions. Impact
  reports carry counts only.
- Canary links are visible to the MCP (it is an admin tool) and flagged
  `isCanary` in every response so the agent never cites one as fact.

---

## 5. Proposals and review

### 5.1 The rule

Agents never write to the knowledge base. Every change an agent wants is a
**proposal**: one operation (5.3) with the values it expects to replace,
the agent's reasons and the sources it read. Proposals live in a central
list that agents may add to, revise and withdraw as much as they like. An
admin approves or rejects them in `/admin/kb` (5.6). Approval is the only
way a proposal is applied, and it applies through the same code the admin
routes use.

This holds locally too. The only difference locally is a test-only approve
tool (6.5), so the whole loop can run in tests without clicking.

### 5.2 Data model

Two content-side tables (no player data):

**`kb_proposal_batches`**: `id`, `title`, `task_id` (the pm task, e.g.
`T-0700`), `summary` (what the batch is for, written by the agent),
`created_by` (client, and the token id in production), `created_at`,
`updated_at`. A batch's status is derived from its proposals.

**`kb_proposals`**:

| Column | Holds |
| --- | --- |
| `id`, `batch_id`, `seq` | Identity and order within the batch (apply order) |
| `op` | The operation (5.3) |
| `target` | What it acts on: item, link, recipe, evidence, source, kind or theme id or code; for a new item, its slug (its id is the slug's UUIDv5, so later proposals in the batch can refer to it before it exists) |
| `payload` | The new values, validated against the same zod schemas the routes use (`@made-of/contract/admin-kb` and successors) |
| `expected` | The current values the proposal replaces, captured by the server when it is filed or revised (5.4) |
| `play_class` | N, L or C, set by the server from `op` |
| `rationale` | Why, in plain words |
| `sources` | Source codes the agent read for it (evidence and recipe proposals must cite) |
| `status` | 5.4 |
| `revision` | Bumped on every revise; approval names the revision it saw |
| `review_note`, `reviewed_by`, `reviewed_at` | The admin's decision and note; agents read the note |
| `applied_at`, `applied_audit_ids` | Set on apply; link to the `admin_audit` rows written |
| `created_at`, `updated_at` | |

The server validates a proposal when it is filed and on every revise:
schema, that its targets exist (or are created earlier in the batch),
that cited sources exist (or are added earlier in the batch), the
pictogram sanitiser, and the per-op rules (an item-level link is `n` or
`s`; a canary link never gets evidence). A reviewer only ever sees valid
proposals.

### 5.3 Operations

Named after what they do, mapped onto the admin routes' logic:

| Class | Operations |
| --- | --- |
| N | `item.text` (fact, firstAppeared, symbol, tags), `item.rename`, `item.pictogram`, `kind.pictogram`, `theme.pictogram`, `link.note`, `recipe.label`, `evidence.add`, `evidence.edit`, `source.add`, `source.edit` |
| L | `link.add` (item-level n or s), `link.remove` (item-level only), `link.confidence` (with the evidence that justifies it), `canary.*` (owner only; not built: canaries stay out of proposals) |
| C | `item.add` (always `draft`, UUIDv5 id), `item.publish`, `item.archive`, `item.structure` (tier, kind, isCombineExcluded), `recipe.add`, `recipe.parts` (add or remove parts in place), `recipe.reorder`, `theme.members` (add or remove; removal shows player counts) |

There is no delete operation for items, recipes, kinds or themes, and no
`force: true` past the T-0222 confirm.

As built (T-0695): items are named by id or by slug, so a batch can add an
item and then give it a recipe, links, membership and publishing before it
exists (its id is the slug's UUIDv5). `link.add`, `link.confidence`,
`recipe.add` and `recipe.parts` must cite sources (the proposal's
`sources`, checked to exist or be added earlier in the batch). No op
touches a canary link or item. `theme.members` runs the theme's closure
through the same code as the theme builder (`src/lib/kb-ops/theme-members.ts`).

### 5.4 Lifecycle

```
open ──revise──> open (revision + 1)
open ──withdraw (agent)──> withdrawn
open ──reject (admin, with note)──> rejected
open ──approve (admin)──> applied | stale | failed
stale / failed ──revise (agent)──> open
```

- **Open** proposals can be revised or withdrawn by the agent at any time.
  Approval names the revision the admin saw; if the agent revised it in
  between, approval refuses and the cockpit reloads it.
- **Stale**: at apply, a value in `expected` no longer matches (someone
  changed the fact, the link's confidence, the recipe's parts). Nothing is
  written. The agent revises, which captures fresh expected values, and it
  comes back as open.
- **Failed**: apply was refused by a rule (invariant check, a blocking
  impact result, a sanitiser change). Nothing is written; the reason is
  stored for the agent.
- **Rejected** and **applied** are final. Reverting an applied proposal is
  a new proposal (5.6).
- Agents can list proposals by status and read review notes, so a rejection
  teaches the next batch.

Open proposals never expire: they stay until an agent withdraws them or
an admin decides. Limits: at most 200 open proposals per batch, payloads capped per op, a
rate limit on filing and revising, and agents may only revise or withdraw
proposals their own client filed.

### 5.5 Applying

Approval runs the **apply engine** on the server:

1. Load the approved proposals in batch order. Skip any whose dependency
   (an item or source created earlier in the batch) was rejected, and mark
   them failed with that reason.
2. Check every `expected`; any mismatch marks that proposal stale and its
   dependants failed.
3. Apply the rest **in one transaction**, through shared operation
   functions extracted from the admin route handlers (`src/lib/kb-ops/`),
   so validators, the sanitiser and per-op rules are the same code the web
   admin runs.
4. Run the invariant audit against the state before; a new problem rolls
   everything back and marks the proposals failed.
5. Commit, then **one** snapshot reload (with its NOTIFY), and **one** run
   invalidation scoped to the union of themes touched by C operations. N
   and L batches end no run.
6. Write one `admin_audit` row per applied proposal with the approving
   admin, `client = kb-proposal` and the proposal id (gap G6). A changed
   Combine daily difficulty is re-measured where it always is, at the next
   schedule build (nightly, or Regenerate), for changed chains only;
   approval doesn't start it, since a cold compute takes minutes of CPU.

An admin can approve part of a batch; the rest stay open.

### 5.6 The cockpit: `/admin/kb`

One admin page for everything the agents do, linked from the admin home
with a count of open proposals (the only notification for now; no email).

- **Inbox.** Open batches, oldest first: title, pm task, counts by class,
  who filed them, and anything stale or failed. A batch whose proposals
  are all class N has **Approve** right in the inbox, without opening it.
- **Batch.** One card per proposal, showing the change in place:
  - a field change as before and after (the fact, the name);
  - evidence as its summary with its sources as links that open, stance
    and type;
  - a link as `A —f→ B` with its confidence before and after;
  - a recipe as its parts before and after, with Combine's view (promote or
    not);
  - a pictogram drawn in light and dark beside the current one;
  - the agent's rationale and sources.

  Checkboxes and **Approve selected**, **Reject selected** (with a note),
  **Approve batch**. For L and C batches, the impact report (5.7) sits on
  top: blocking results disable approval; warnings need a tick. C batches
  show the active-run count and the window advice (5.9).
- **History.** Applied and rejected proposals, filterable by item, op and
  batch. An applied N proposal has **Revert**, which files and applies the
  inverse proposal in one step (it is the admin's own action); reverting
  an L or C proposal files the inverse as a new proposal with its own
  report.
- **Audits.** The ten audit counts (6.2) with the change since last week,
  from a small daily snapshot of the counts, so you can see whether the
  work moves the numbers.
- **Tokens** (Phase 5): mint and revoke propose-only tokens.

The native app's admin screens could show the inbox later; not planned.

### 5.7 The play-impact report

Computed for L and C proposals on demand (`GET
/api/admin/kb/batches/[id]/impact`, the cockpit and `kb_batch_impact`) and
again at approval, by applying the selection inside a transaction,
measuring, and rolling back (`src/lib/kb-proposals/impact.ts`). It is not
stored when a proposal is filed: it depends on the whole selection and
goes stale as the knowledge base moves. It answers, before and after:

The **play-impact report** answers, before and after:

| Section | Content | Built from |
| --- | --- | --- |
| Invariants | New orphans and dead-end raws | `auditDb` + `newProblems` (`src/data/invariants.ts`) |
| Themes reached | Theme codes containing any touched item | `item_combine_themes` |
| Runs that would end | Count of `active` `combine_runs` per theme and mode (endless/fast/daily), banked first | `combine_runs` (count only) |
| Bundle diff per theme | Recipes added/removed, promotes added/removed, base ingredients in/out, unbuildable members, orphans, `numAges` change | `buildThemeBundle` (`src/combine/data.ts`), `validateTheme` |
| Completion | Players who would drop below 100% (membership changes) and players whose discoveries reference removed members | `countUsersCompletedAtVersion`, `countUsersAffectedByItemRemoval` (`src/combine/completion-impact.ts`) |
| Combine daily | For today and every scheduled day in `combine_dailies` of the active daily theme: are all core and bonus items still reachable? Does the difficulty key change, and for how many items? | `isReachable`, `difficultyKey` (`src/combine/manifest-solver.ts`) |
| Daily link | For today and every open scheduled day: does the shortest path still match stored `par`? Is the pair still solvable? | `checkPair` (`src/graph/link-schedule.ts`) |
| Outside the app | Item names or pictograms that appear in share/OG output: link to `/admin/share` and `/admin/pictograms` | ways of working, admin previews |

**Blocking results** (approval is disabled): any new invariant problem;
today's Combine daily or today's Link daily broken; a member of a
published theme made unbuildable. **Warning results**
(the admin ticks them): runs that would end, completion drops, scheduled
future days broken (fix with Regenerate on `/admin/combine/daily` after
apply), difficulty re-measure needed, a Daily link par change, evidence
deleted with a removed link, a member of an unpublished theme made
unbuildable, archiving an item players have found (decision 6: allowed
with confirmation; it stays in their collection as historic, T-0718).

The report has a key; approval names the key of the report the admin
ticked, and is refused (409 `impact_changed`, with the new report) if the
warnings changed since. A blocking result refuses approval (409
`impact_blocked`) and leaves the proposals open.

**Which runs end.** Only runs in themes whose playable bundle changes
(recipes, base ingredients, ages, and item tier and kind; never names,
text or pictograms), whose membership changes, or that hold an item whose
recipes were reordered. That is tighter than the per-item invalidation the
admin routes do: a C op that changes nothing Combine plays ends no run.

### 5.8 Staging

Only items have a status; recipes and links don't. So:

- **New items are created as `draft`** (the admin create route already
  does this; bulk upload does not: it inserts `live`). Draft items are not
  in the snapshot, so their recipes and links don't reach play.
- Recipes and links that touch a **live** item take effect the moment they
  are applied, so they wait in proposals, not in the database.
- Theme membership for a new item goes in the same batch that publishes
  it, so the theme's `collectionVersion` bumps once.
- To try a theme idea, use an **unpublished theme** (`isPublished = false`):
  players can't pick it. Recipes are still global, so recipe edits made to
  shape a draft theme still hit every published theme the items are in.

### 5.9 Windows

Approve C batches when few runs are active. The cockpit shows the
active-run count; approve when it is low, and never in the hour before the
local-midnight daily rollover. One C batch a day is a good default. N and
L batches need no window.

### 5.10 Hard "nevers"

- The MCP never calls a knowledge-base write route. Its **allowlist** holds
  the read and audit routes and the proposal routes, nothing else (the
  local-only approve route is the one exception, for tests).
- No delete operation exists; archive an item by proposing `item.archive`.
- No proposal carries `force: true`. If the T-0222 confirm would fire, the
  impact report shows the player counts and the admin decides.
- Never `/api/admin/bulk/apply`, Combine run routes, daily
  regenerate/reset, accounts, codes, banners, feedback or email routes.
- Approval refuses tokens: only a signed-in admin approves.
- Never change `slug`, `ENGINE_VERSION`, `src/data/*.data.ts` or seed files
  as a side effect of KB work.

---

## 6. Tool catalogue

Names are `kb_<area>_<verb>`. "Class" is from section 3. Reads and audits
(6.1, 6.2) are built. Every change goes through the proposal tools (6.3,
6.4); each takes the batch it belongs to and a `rationale`.

### 6.1 Read

| Tool | Purpose | Inputs | Backed by |
| --- | --- | --- | --- |
| `kb_item_search` | Find items by name/slug/tier/kind/status/theme | `q`, `tier?`, `kind?`, `status?`, `theme?`, `cursor?` | `GET /api/admin/kb/items` (built) |
| `kb_item_get` | One item: fields, themes, recipes with named parts and how Combine sees each, item links out, links in, evidence count per link | `id` or `slug` | `GET /api/admin/kb/item` (built) |
| `kb_link_evidence_get` | Evidence entries and sources for one link | `linkId` | `GET /api/admin/links/[id]/evidence` (built) |
| `kb_source_search` | Existing sources by code, title, authors, url, so citations are reused | `q` | `GET /api/admin/sources` (built) |
| `kb_kinds_list`, `kb_themes_list` | Vocabularies, published flag | none | `GET /api/admin/kinds`, `/api/admin/combine-themes` |
| `kb_theme_summary` | Per theme: members, recipes, promotes, base ingredients, ages, validator counts, active daily | `theme?` | `GET /api/admin/kb/theme-summary` (built) |
| `kb_pictogram_style` | The style guide text | none | `GET /api/admin/bulk/pictogram-style` |

### 6.2 Audit (all read-only)

As built, these are one tool, `kb_audit`, taking `audit` (the name after
`kb_audit_`, `recipe-shape` with a hyphen), `theme?`, `code?`, `cursor?`
and `limit?`, backed by `GET /api/admin/kb/audit/[name]`. The audit logic
is in `src/lib/kb-audit/audits.ts` (pure, unit-tested).

| Tool | Finds | Notes |
| --- | --- | --- |
| `kb_audit_evidence` | Links with no evidence; links with only one source; evidence with no source; sources with no url | Excludes canaries; group by theme so high-traffic items come first |
| `kb_audit_confidence` | `debated`/`hypothesis` links; links whose evidence has a `contradicts` stance but confidence `established` | Feeds the evidence workflow |
| `kb_audit_promotions` | One-ingredient recipes per theme; items **only** makeable by promote; promote chains (A→B→C) | The input to guideline 8.1 |
| `kb_audit_reachability` | `validateTheme` per theme: unbuildable members, orphans, excluded members; invariant audit | Same logic as `/admin/combine/themes` |
| `kb_audit_orphans` | Items that don't reach `big bang`; live items in no theme and not excluded; items with no recipes | `auditDb` |
| `kb_audit_duplicates` | Near-duplicate names (normalised, plural/singular, hyphen/space) and items sharing identical recipe sets | Reuse `normaliseKey` (`src/lib/bulk-upload/validate.ts`), the bulk planner's `fuzzy_match` key |
| `kb_audit_pictograms` | Items and kinds with no pictogram; items falling back to a generic kind; sanitiser failures | Extends `GET /api/admin/pictograms/missing` |
| `kb_audit_canaries` | Canary count, each canary's endpoints still live, any canary that is recipe-scoped (would enter Combine), any canary with evidence or on a public surface | See 8.4 |
| `kb_audit_recipe_shape` | Over 7 parts: `endgame_recipe` (info) for an end product, `oversized_ingredient` (error) when another recipe uses the item; over 36 `too_many_parts`; self-ref recipes, recipe-scoped `s` links, item-level f/w/e links | Mirrors `isPlayableRecipe`, `dropOversizedIngredients` and the f/w/e vs n/s split the UI enforces |
| `kb_audit_ids` | Items whose id is not `itemIdForSlug(slug)` | Admin-created items today (section 9) |

Audits return `{ audit, theme, summary, total, findings, cursor }`, at
most 50 findings per page; the summary counts findings per code.

### 6.3 Batches and proposals

| Tool | Does |
| --- | --- |
| `kb_batch_new` | Start a batch: title, pm task id, summary |
| `kb_batches_list` | Batches still to decide, or all, with counts by status |
| `kb_batch_get` | A batch's proposals in order, with expected values, status, review note and each target in words |
| `kb_proposals_list` | Proposals by batch, status, op or target (open, stale, failed, rejected with notes, applied) |
| `kb_proposal_revise` | Change an open, stale or failed proposal's payload or rationale; recaptures expected values |
| `kb_proposal_withdraw` | Withdraw an open proposal (agents' own only) |
| `kb_batch_impact` | The play-impact report for a batch's open proposals, or the named ones: which would apply, and what that does to play (read-only, a rolled-back dry run; built in Phase 4) |

### 6.4 Propose tools

One tool per family of operations (5.3). Phase 2 built the neutral ones as
direct writes (`kb_item_edit_text`, `kb_item_rename`, `kb_link_note`,
`kb_recipe_label`, `kb_evidence_add`, `kb_evidence_edit`,
`kb_source_add`, `kb_source_edit`, `kb_pictogram_set`); Phase 3 turns
each into a propose tool with the same inputs and checks, plus `batchId`
and `rationale`, filing a proposal instead of calling the route.

| Tool | Operations | Class |
| --- | --- | --- |
| `kb_propose_item_text`, `kb_propose_item_rename` (built) | `item.text`, `item.rename` | N |
| `kb_propose_link_note`, `kb_propose_recipe_label` (built) | `link.note`, `recipe.label` | N |
| `kb_propose_evidence` (add with `linkId`, edit with `evidenceId`; built) | `evidence.add`, `evidence.edit` | N |
| `kb_propose_source` (`action` add or edit, by code; built) | `source.add`, `source.edit` | N |
| `kb_propose_pictogram` (dry-run sanitiser first; built) | `item.pictogram`, `kind.pictogram`, `theme.pictogram` | N |
| `kb_propose_link` (`action` add, citing sources, or remove; built) | `link.add`, `link.remove` (item-level) | L |
| `kb_propose_confidence` (citing sources; built) | `link.confidence` | L |
| `kb_propose_item` (target is the slug; built) | `item.add` (draft, UUIDv5 id) | C |
| `kb_propose_publish`, `kb_propose_archive` (built) | `item.publish`, `item.archive` | C |
| `kb_propose_item_structure` (built) | `item.structure` | C |
| `kb_propose_recipe` (`action` add, parts or reorder; add and parts cite sources; built) | `recipe.add`, `recipe.parts`, `recipe.reorder` | C |
| `kb_propose_theme_members` (the closure applies; the report shows the result; built) | `theme.members` | C |
| `kb_propose_canary` (not built: canaries stay with the owner) | canary links | L |

### 6.5 Local only: approve

`kb_proposal_approve` is registered only for the local target, so tests
and local experiments can run the whole loop. It calls the same approve
route the cockpit uses, with the dev-login admin session. The production
server never registers it, and the approve route refuses tokens.

---

## 7. Workflow for one piece of KB work

1. pm task (CLAUDE.md "How to handle requests"), approach comment naming
   the items and the play classes involved.
2. Run the relevant audits; pick a batch (say, evidence for twenty links in
   Everything, or ten promotes).
3. `kb_batch_new` with the task id, then file proposals into it, citing
   what you read. Keep a batch to one kind of work so it can be reviewed
   in one sitting; keep N work apart from L and C work.
4. For L and C batches, run `kb_batch_impact` and revise until no blocking
   result remains and the warnings are worth it.
5. Landing comment on the task: the batch, what it proposes, the impact
   summary for L and C (runs that would end, promotes removed, difficulty
   items to re-measure), and what the admin should check (renames on
   `/admin/share`, pictograms on `/admin/pictograms`).
6. The admin reviews in `/admin/kb`, approves (C batches in a window), and
   afterwards regenerates any broken future Combine dailies on
   `/admin/combine/daily`.
7. Next session, `kb_proposals_list` for rejected and stale proposals: read
   the notes, revise or drop them.
8. `append_changelog` for anything players will notice once applied.

---

## 8. Editing guidelines

### 8.1 Fewer promotions, more real recipes

A **promotion** is a recipe whose playable parts (recipe-scoped f, w, n, e,
deduped, self-reference removed) number exactly one. In Combine it can't
fire by placing tiles; the player must use the promote action, which costs a
turn and reveals no pairing skill. Many of today's promotes are shorthand
for a real process with a missing ingredient.

1. **Find the missing real ingredient.** Most transformations need a second
   thing: a tool or energy (`w`: fire, a kiln, a press), a condition (`n`:
   heat, pressure, water, oxygen), or a co-ingredient (`f`: grape + yeast →
   wine). Add it if it is true and sourced.
2. **Don't invent a partner to dodge a promote.** A one-step natural change
   with no second participant stays a promote; that is what promote is for.
   Evolution chains (`e`) are often like this.
3. **Add before you remove.** Add the multi-part recipe as a new recipe (or
   add the part to the existing one), check reachability, and only then
   retire the one-part recipe, and only if it is not also true. Removing a
   promote first can strand a theme member (dead-end raw invariant).
4. **Edit in place.** Add a part to the existing recipe rather than delete
   and recreate it: the recipe id carries `reactions` and its `position`
   (0 is primary).
5. **Keep the partner in the same themes.** A recipe drops out of a theme
   if any part is outside it (`src/combine/data.ts`). If the partner is new
   to the theme, the membership change goes in the same batch.
6. **Stay at 2 to 4 parts where the science allows.** Long recipes are
   hard to find on the board. Over 7 parts is an **endgame tile**: it plays
   only for an end product (nothing else in the theme uses the item), stays
   out of generated daily lists, and suits completionist items like car or
   smartphone. An ingredient over 7 parts is dropped and dealt as a raw tile
   nobody can make: split it with an intermediate item instead (T-0733's
   patterned wafer).
7. **Prefer common partners sparingly.** If every fix uses `fire` or
   `water`, those tiles become universal keys and the board gets easier
   but duller. The promotions audit reports partner frequency.
8. **Measure.** Before and after: promotes per theme
   (`kb_audit_promotions`), the impact report's bundle diff, the daily
   difficulty re-measure count, and for endless balance the career sim
   (`npx tsx src/combine/__tests__/novelty-sim.ts everything 3 25 300`,
   ways of working). Record the numbers in the task.

### 8.2 Evidence and sources

- Every non-canary link should have at least one `supports` evidence entry
  citing at least one source. Locally 824 of 1,161 links have evidence.
- Reuse sources: search first (`kb_source_search`); never create a second
  code for the same work. Codes are `src:<first-author-surname>-<year>`.
- Prefer stable references: DOI, publisher or museum/government page,
  encyclopedia entry. Record `kind` honestly (`paper`, `review`, `book`,
  `encyclopedia`, `government`, `museum`, `university`, `industry`,
  `news`).
- **No unverified citations.** The agent must have fetched the page (or
  found the book) and the `summary` must state what that source says about
  this link, in plain words. If it can't verify, it leaves the link
  unevidenced and lists it in the landing comment.
- Record disagreement: add a `contradicts` entry rather than ignoring it.

### 8.3 Confidence

| Level | Use when |
| --- | --- |
| `established` | Textbook or encyclopedia consensus; at least two independent sources or one review |
| `strong` | One authoritative primary source, no credible disagreement |
| `debated` | Credible sources disagree (both stances recorded) |
| `hypothesis` | Proposed, not yet supported |

Lowering confidence below `strong` takes the link out of Link generation
and free play (class L). Raising needs new evidence in the same change.

### 8.4 Canaries

- Canaries are planted, plausible, false links that prove copying. They
  are visible in API responses only; item pages, search, the sitemap and
  `llms.txt` filter them (CLAUDE.md hard rule; `src/data/canaries.ts`).
- Always **item-level** (`itemId` set, no recipe): recipe-scoped links
  enter Combine. Type `f` or `n`, between items of similar tier and era,
  confidence `strong`, **no evidence**, note starting `canary:`.
- Keep the set small (three to five; there are 3 now) and keep it secret:
  the MCP never writes canary details into public docs, changelog entries
  or commit messages.
- Canary links are moves in the Daily link (no canary filter in
  `src/graph/link.ts`), so adding one is class L and goes through the
  impact report. Combine doesn't filter them either: a recipe-scoped
  canary is an ingredient whatever its flag, so flipping the flag never
  changes Combine and ends no run (T-0685). Whether that is intended is an open question
  (section 12).
- Approving a canary proposal is the owner's call.

### 8.5 Pictograms

- 32×32 inner SVG, one line, allowed elements and attributes only, colour
  only through classes `b`, `l`, `k`, `w`
  (`src/lib/bulk-upload/pictogram-style-guide.ts`, enforced by
  `packages/core/src/pictograms/sanitise.ts`).
- Read the style guide (`kb_pictogram_style`) and two or three existing
  pictograms of the same kind before drawing; match their weight.
- An item pictogram overrides its kind's; prefer fixing a kind pictogram
  when many items share a weak fallback.
- Pictograms show in share and OG images (`src/pictograms/static-svg.ts`):
  check `/admin/pictograms` and `/admin/share` in light and dark after a
  batch.
- Pictogram edits never end runs. (The comment on `invalidateAllActiveRuns`
  in `src/combine/run-store.ts` still mentions pictogram uploads; the
  pictogram apply route doesn't call it.)

### 8.6 Themes

- Theme membership is curated in Postgres (`/admin/combine/themes`);
  `isCombineExcluded` trumps it.
- Every membership change bumps `collectionVersion`: batch changes into one
  call per theme.
- Removing members is class D: players' discoveries stay but the items
  vanish from the theme's collection, and completed players drop below
  100%. Propose it with the counts; the admin decides.
- Run the validator after every proposal: no unbuildable members, few
  orphans. Use `preview-closure` to see what auto-chain would pull in.
- The active daily theme (`combine_daily_config`) is the sensitive one:
  any recipe change in it triggers a difficulty re-measure, and scheduled
  dailies must stay reachable.

### 8.7 Items, kinds and names

- New items: `draft`, UUIDv5 id from the slug, a tier and kind from the
  existing vocabulary, a one-sentence `fact`, `firstAppeared` where known,
  and at least one recipe that reaches `big bang`.
- Changing an item's `kind` into or out of `object`, `food`, `tool`,
  `part`, `information` changes which items count for ship missions.
- New kinds need a label, description and fallback pictogram; adding one is
  neutral until an item uses it.
- Rename via `name`; never touch `slug`.

---

## 9. Gaps to close before the MCP writes

| # | Gap | Why it matters | Fix |
| --- | --- | --- | --- |
| G1 (done, T-0683) | Evidence and sources can only be written by bulk upload | The main enrichment job has no safe route | Built: `GET/POST /api/admin/links/[id]/evidence`, `PATCH /api/admin/evidence/[id]`, `GET/POST /api/admin/sources`, `PATCH /api/admin/sources/[id]`; class N, no deletes, canary links refuse evidence; schemas in `@made-of/contract/admin-kb` |
| G2 (runs done, T-0631; draft default waits on section 12, decision 2) | `bulk/apply` calls `invalidateAllActiveRuns()` for any pack, and inserts new items as `live` and into the Everything theme | An evidence-only pack ends every run in every theme, against the hard rule; new items skip review | Invalidate only the themes of items whose recipes, links or membership changed; insert new items as `draft` (or make it an option) |
| G3 (done, T-0684) | `POST /api/admin/items` lets Postgres mint a random id; bulk apply uses `randomUUID()` | Ways of working: item ids are UUIDv5s; non-v5 ids are what the reseed prune once wiped (`scripts/reconcile-uuidv5-item-ids.ts`) | Use `itemIdForSlug(slug)` on both paths |
| G4 (done, T-0685) | `PATCH /api/admin/links/[id]` doesn't reload the snapshot for `confidence`, and ends runs when the canary flag flips | Link generation reads confidence from the snapshot, so the edit lags until the next reload; Combine never reads the canary flag | Reload on `confidence` and `isCanary`; end no run |
| G5 (done, T-0695) | No impact preview | Section 5.7 | The report for a batch, computed in a rolled-back transaction: `src/lib/kb-proposals/impact.ts`, `GET /api/admin/kb/batches/[id]/impact` |
| G6 (done, T-0689, T-0690) | `admin_audit` can't tell MCP writes from web writes | Review and revert | `client` (from `x-made-of-client`: `app`, `kb-mcp`; `kb-proposal` for an approval), `proposal_id` and `token_id` columns; an approval's row carries the token that filed the proposal, and `/admin/audit` shows the token's label |
| G11 (done: N ops T-0689, L and C ops T-0695) | Route handlers mix HTTP and the change itself | The apply engine must run the same logic as the routes, in one transaction | `src/lib/kb-ops/fields.ts` (normalisers and the pictogram sanitiser) and the evidence and source writers in `src/lib/kb-evidence.ts` back both the admin routes and the ops in `src/lib/kb-ops/ops.ts`; the L and C ops are in `src/lib/kb-ops/play-ops.ts`, and theme membership is shared with the theme builder's route in `src/lib/kb-ops/theme-members.ts` |
| G7 (done, T-0686) | `validateTheme` lives in `src/app/admin/...` | Server-side audits need it | Move to `packages/core` |
| G8 (done, T-0632) | Link routes end Combine runs even for item-level links (`invalidateRunsForItems` on any link POST/DELETE) | Item-level links never enter Combine, so this ends runs for no play change | Invalidate only when the link is recipe-scoped (or its canary flag flips on a recipe-scoped link) |
| G9 (done, T-0693) | Cosmetic edits (item fact, name, pictogram, firstAppeared, symbol, tags; recipe label; theme label, description, pictogram) never reloaded the snapshot | Item pages, bundles and share images kept the old text until some other reload | Every such PATCH reloads the snapshot and ends no run |
| G10 (done, T-0693) | Theme pictograms skipped the sanitiser | Unlike item and kind pictograms, any markup was stored | `PATCH combine-themes/[id]` runs `sanitisePictogram`, 400 `bad_pictogram` |

G2 and G8 are fixes to existing behaviour that already break the "never end
a player's run for a change that doesn't affect play" rule; each deserves
its own pm task.

---

## 10. Build plan

### Phase 0: decisions and API gaps

- Owner answers section 12.
- Land G1 to G4 and G7 as separate tasks, each with contract entries and
  tests (`npm test`, `just contract`).
- Exit: evidence and sources editable through admin routes; bulk apply no
  longer ends unrelated runs; admin-created items get v5 ids; tests green.

### Phase 1: read and audit, local only [DONE]

Built in T-0687: `apps/kb-mcp` (stdio, dev login, route allowlist,
`x-made-of-client: kb-mcp`), nine read tools, `kb_audit` over ten audits,
the endpoints under `/api/admin/kb/`. Tests: `src/lib/kb-audit/audits.test.ts`,
`src/contract/__tests__/admin-kb.contract.test.ts`, and in
`apps/kb-mcp` a guard test and a stdio smoke test (`just kb-mcp`).


- `apps/kb-mcp` with stdio transport, dev-login auth, route allowlist,
  `x-made-of-client: kb-mcp`.
- Read tools (6.1) and audit tools (6.2), backed by new
  `GET /api/admin/kb/audit/<name>` endpoints with cursors.
- Tests: a vitest suite for the audit functions using graph fixtures the
  existing tests cover (CLAUDE.md: test graph functions first); a smoke
  test that starts the MCP against the compose stack and lists tools.
- Exit: every audit runs against the local stack and returns paged
  findings; the MCP holds no DB credential; no write tool exists.

### Phase 2: neutral writes, local [DONE]

Superseded by the proposal model: Phase 3 turns these tools into propose
tools. The checks, the allowlist's per-route keys and the tests carry over.

Built in T-0688: `kb_item_edit_text`, `kb_item_rename`, `kb_link_note`,
`kb_recipe_label`, `kb_evidence_add`, `kb_evidence_edit`,
`kb_source_add`, `kb_source_edit` (the playbook's `kb_source_upsert`, split),
`kb_pictogram_set` (dry-run runs the sanitiser locally). The allowlist names
the body keys each write route may carry, so a neutral tool can't send a
structural field. `apps/kb-mcp/src/writes.test.ts` drives every tool over
stdio with a player's run open and checks `invalidatedRuns` is 0 and the
run stays active. `taskId` on writes waits for G6 (Phase 3).


- Tools in 6.3, each restricted to its keys.
- A test per tool proving `invalidatedRuns === 0` and that no
  `combine_runs` row changes.
- Exit: an agent can evidence a batch of links and redraw pictograms
  locally, and the audit counts move as expected.

### Phase 3: proposals and the cockpit, neutral operations [DONE]

Built in T-0689:

- Migration `0039_kb_proposals`: `kb_proposal_batches`, `kb_proposals`,
  `kb_audit_counts`; `admin_audit.client` and `proposal_id`.
- `src/lib/kb-ops/ops.ts`: the eleven N ops (5.3), each with its payload
  schema, check, current values, apply and (for edits) inverse.
  `src/lib/kb-proposals/engine.ts`: file, revise, withdraw, reject,
  approve, revert; `describe.ts` puts targets into words for review.
- Routes: `GET/POST /api/admin/kb/batches`, `GET /api/admin/kb/batches/[id]`,
  `POST .../batches/[id]/proposals|approve|reject`,
  `GET /api/admin/kb/proposals`, `GET/PATCH /api/admin/kb/proposals/[id]`,
  `POST .../proposals/[id]/withdraw|revert`; schemas in
  `@made-of/contract/admin-kb`.
- `/admin/kb`: Inbox (an all-N batch has Approve right there), History
  with Revert, Audits (totals and the change over a week; a day's counts
  are recorded when the tab is opened, so the first week shows "no record
  yet"). `/admin/kb/batches/[id]` reviews one batch;
  `/admin/kb/proposals/[id]` (linked from `/admin/audit`) jumps to its card.
  The admin home shows the count to review.
- MCP: the Phase 2 write tools are gone; batch, proposal and propose tools
  (6.3, 6.4) and the local-only `kb_proposal_approve` (6.5). The allowlist
  holds no knowledge-base write route, and approve is refused for any
  target but local.
- Tests: `src/contract/__tests__/admin-proposals.contract.test.ts` (filing
  writes nothing, approval with revisions, stale, dependency failure,
  reject with note, revert, ownership); `apps/kb-mcp/src/proposals.test.ts`
  (a batch filed over stdio, approved locally, the player's run still
  active); guard tests for the allowlist.

The plan as written:

- G6 and G11 for the N operations; `kb_proposal_batches`, `kb_proposals`
  (migration); routes to file, list, read, revise, withdraw, approve and
  reject (`/api/admin/kb/batches`, `/api/admin/kb/proposals`); the apply
  engine (5.5) with expected-value checks.
- `/admin/kb`: inbox, batch view with diffs and pictogram previews,
  approve and reject (all or selected, with notes), history with revert,
  audit counts with a weekly trend.
- MCP: the Phase 2 write tools become propose tools (6.4, N rows); batch
  and proposal tools (6.3); local-only approve (6.5). The allowlist loses
  every knowledge-base write route.
- Tests: the apply engine (stale, failed dependency, partial approval,
  one reload, no run ended); contract tests for the routes (approve
  refuses a revised proposal, approve refuses tokens once they exist);
  the stdio test files a batch, approves it locally and checks the
  result.
- Exit: an agent files a batch of evidence, an admin approves it in
  `/admin/kb`, it is applied in one transaction with no run ended, and
  nothing reaches the knowledge base without approval.

### Phase 4: play-affecting proposals and the impact report [DONE]

Built in T-0695:

- `src/lib/kb-ops/play-ops.ts`: the L ops (`link.add`, `link.remove`,
  `link.confidence`) and C ops (`item.add`, `item.publish`,
  `item.archive`, `item.structure`, `recipe.add`, `recipe.parts`,
  `recipe.reorder`, `theme.members`) of 5.3; no canary ops. Shared types
  and helpers moved to `src/lib/kb-ops/spec.ts`; the closure graph loader
  to `src/combine/closure-graph-db.ts`; theme membership writes to
  `src/lib/kb-ops/theme-members.ts`, which the theme builder's members
  route now uses too.
- `src/lib/kb-proposals/impact.ts`: the report (5.7). The engine applies
  and measures in one transaction, for the dry run (always rolled back) and
  for approval (refused on a blocking result or an unseen warning). Runs
  end only in the themes the report says change.
- `GET /api/admin/kb/batches/[id]/impact`; approve takes `impactKey`;
  revert of an L or C proposal files the inverse for review instead of
  applying it. Contract: `KbImpactReport`, `KbImpactResponse`.
- `/admin/kb`: the impact panel over a batch with L or C proposals,
  following the selection; cards for the new ops (`PlayChange.tsx`).
- MCP: `kb_batch_impact`, `kb_propose_link`, `kb_propose_confidence`,
  `kb_propose_item`, `kb_propose_publish`, `kb_propose_archive`,
  `kb_propose_item_structure`, `kb_propose_recipe`,
  `kb_propose_theme_members`; the local approve takes `impactKey`.
- Tests: `src/contract/__tests__/admin-impact.contract.test.ts` (a promote
  made a real recipe ends runs only in its theme and is put back; an
  item-level link cites sources and ends no run; a new item, its recipe
  and publishing in one batch; a member removed shows its counts; breaking
  today's dailies blocks and writes nothing; canaries refused; the theme
  builder's members route still writes); the stdio test approves an L
  batch with its report's key.

The plan as written:

- G5 and G11 for the L and C operations; the impact report (5.7) computed
  on filing and at approval; blocking and warning results in the cockpit;
  window advice and the active-run count.
- MCP: the L and C propose tools (6.4), `kb_batch_impact`.
- Tests: impact report fixtures (a promote replaced, a theme member
  removed, a canary added, today's daily broken → blocked).
- Exit: a promotions batch is proposed, its report reviewed, and approved
  with the predicted runs ended and nothing else.

### Phase 5: production

Built in T-0690 (as built: section 4.4). Left: the rehearsal on production
(steps below), which needs the push deployed and a token you mint.

Rehearsal, read-only first:

1. On `https://madeof.app/admin/kb?tab=tokens`, mint "rehearsal read"
   with Read and Audit only. Run `just kb-mcp-login` in your own terminal
   and paste it.
2. Restart Claude Code. `made-of-kb-prod` lists reads, audits and
   `kb_batch_impact`, and no propose tool. Search an item, run an audit.
3. Revoke it on the Tokens tab: the next tool call fails with the
   "refused" message.
4. Mint "rehearsal propose" with Read and Propose, log in again, file one
   small neutral batch, and approve it yourself at `/admin/kb`. Check
   `/admin/audit` shows the filing and the approval with the token's label.

The plan as written:

- Section 4.4: `admin_tokens` with the `kb:read`, `kb:audit` and
  `kb:propose` scopes, `/admin/kb` tokens tab, the bearer path in
  `adminSessionFor`, the stealth bypass in middleware and `apps/server`
  gates, the per-token limiter, `kb-mcp login --prod` with keychain or
  mode-600 storage, and a read-only rehearsal on production.
- Exit: the MCP with a `kb:propose` token files proposals in production
  and can do nothing else; an admin approves them in `/admin/kb`; every
  applied change shows in `/admin/audit` with its proposal, approver and
  token.

---

## 11. Baseline numbers (local dev DB, 12 Dec 2026)

| Measure | Count |
| --- | --- |
| Live items | 399 |
| Recipes on live items | 449 |
| One-ingredient recipes (promotes) | 131 |
| Items whose every recipe is one-ingredient | 113 |
| Links | 1,161 |
| Links with evidence | 824 |
| Confidence: established / strong / debated | 1,069 / 82 / 10 |
| Canary links | 3 |

Production will differ; the first production run should record the
production baseline in the task.

---

## 12. Open decisions for the owner

Answered on 13 Dec 2026:

- ~~Production writes~~ and ~~neutral edits in production~~: agents never
  write; every change is a proposal an admin approves in `/admin/kb`, and
  the production token is propose-only (section 5, 4.4).
- ~~Bulk approval of neutral batches~~: yes. An all-N batch can be approved
  from the inbox without opening it (5.6).
- ~~Proposal expiry~~: no. Open proposals stay until an agent withdraws
  them or an admin decides.
- ~~Being told~~: the count on the admin home is enough for now; no email.
- ~~Token lifetime~~: default 7 days, at most 30 (4.4).
- ~~Unpublishing found items~~: allowed with confirmation. The impact
  report warns, the admin ticks it, and the players who found the item
  keep it in their collection, labelled historic (T-0718; until that
  lands it drops out of collection views, though the discovery rows stay).
- ~~A staging environment~~: none. Production is a playtest environment,
  so Phase 5 is rehearsed there directly, starting read-only.

Open:

1. **Canaries in the Daily link.** Canary links are traversable moves in the
   Daily link today. Keep that, or filter canaries out of Link adjacency
   (an engine-free change, but it changes Link play)?
2. **Bulk apply defaults (G2).** Insert new items as `draft` always, or keep
   `live` as an opt-in for trusted packs? With proposals, should bulk
   upload itself become a way to file a batch?
3. **Promotion target.** Is there a goal (for example under 15% of recipes
   per theme), and are evolution (`e`) promotes exempt?
4. **Apply window.** Is "low active-run count, not near midnight, one C
   batch a day" right, or should there be a fixed weekly slot?
