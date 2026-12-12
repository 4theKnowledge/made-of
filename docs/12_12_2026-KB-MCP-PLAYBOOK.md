# Knowledge-base MCP server: playbook

Status: proposal (T-0630). Nothing here is built yet.

This is the design and how-to for an MCP server that lets an agent (Claude
Code, Claude Desktop) enrich, refine and audit the Made Of knowledge base:
facts, evidence and sources, recipes, themes, pictograms and canaries. It
starts local (stdio, against a local or chosen app origin) and can later run
remotely behind admin auth.

The one constraint that shapes everything: **KB tools must not change a
player's collection, score or run, or the rules of play, unless an admin
approves that change knowingly, and even then never delete player data.**

Read with: `CLAUDE.md` (hard rules, content model),
`docs/10_12_2026-WAYS-OF-WORKING.md` (Data and contracts, API routes,
admin previews), `pm/ways_of_working.md`.

---

## 1. Recommendations in brief

1. **A local stdio MCP server in its own workspace, `apps/kb-mcp`**, built on
   the TypeScript MCP SDK (`@modelcontextprotocol/sdk`) and zod. It is an
   **HTTP client of the existing admin API**, never a database client. That
   keeps the invariant audit, the SVG sanitiser, the admin audit log, the
   snapshot reload (and its NOTIFY to the other process), and the run
   invalidation rules that every admin route already applies.
2. **Every tool has a play class** (neutral, Link-sensitive,
   Combine-affecting, destructive; section 3). Neutral tools write
   directly. Everything else is **dry-run by default** and returns a
   **play-impact report** (section 5) before anything is written.
3. **Play-affecting work travels as a changeset**: a list of operations the
   agent proposes, that an admin reviews (with its impact report) and
   applies in one go, in a quiet window. The agent never applies its own
   play-affecting changeset in production.
4. **No deletes.** Items are archived (status `draft`), never deleted:
   deleting an item cascades away every player's `combine_discoveries` row
   for it (`src/db/schema.ts`, `combineDiscoveries.itemId` is
   `onDelete: "cascade"`). Recipes are edited in place, not deleted and
   recreated.
5. **Never touch player tables.** No tool reads or writes `combine_discoveries`,
   `progress`, `combine_runs`, `link_runs`, `reactions`, `auth_*` or
   `users` rows; impact reports get **counts** from server endpoints, never
   rows.
6. **Close five gaps in the admin API first** (section 9): there is no
   evidence/source CRUD outside bulk upload; bulk apply ends every active
   run even for evidence-only packs and inserts items as `live`; admin
   item creation mints random ids instead of UUIDv5; link confidence edits
   don't reload the snapshot; there is no impact-preview endpoint.
7. **Fewer promotions** is the headline editing guideline: 131 of 449
   recipes in the local dev DB are one-ingredient recipes (promotes), and
   113 items can only be made by promoting. Replace them with realistic,
   sourced multi-ingredient recipes where the science supports it
   (section 8.1).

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
| Combine bundle | For each in-theme item, each recipe's **recipe-scoped f, w, n and e** links (item-level links never enter Combine). 1-part recipes become promotes; >7 parts and self-ref collapses are dropped (`isPlayableRecipe`, `src/combine/parts.ts`). A recipe whose parts aren't all in the theme is dropped. | `src/combine/data.ts` |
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

Every MCP write tool declares one class. The class decides the safeguards.

| Class | Meaning | Examples | Today's routes |
| --- | --- | --- | --- |
| **N: neutral** | Changes what players read, not what they can do. No run ends. | `fact`, `firstAppeared`, `symbol`, `tags`, `name` (slug unchanged), item/kind/theme pictograms, theme label/description, link `note`, evidence entries, sources, recipe `label` | `items/[id]` PATCH treats these as cosmetic; recipe label; theme label/description/pictogram; pictogram bulk apply (no invalidation) |
| **L: Link-sensitive** | No Combine effect, but can change the Daily link's moves or par | Creating or removing an **item-level** link (n, s), changing a link's `confidence`, adding a canary link | `links` POST/DELETE (today these also end Combine runs for the touched items' themes) |
| **C: Combine-affecting** | Changes recipes, bundle membership or missions. Ends in-flight runs of the touched themes. | Recipe-scoped links (f, w, n, e), recipe create/delete/reorder, item `tier`, `kind`, `status`, `isCombineExcluded`, `isCanary`, theme membership, `closure_config`, `is_published` | All of these invalidate runs today |
| **D: destructive** | Can remove player data or progress | Item delete (cascades discoveries), recipe delete (orphans `reactions` on that recipe id), removing theme members (`force: true` past the T-0222 confirm), unpublishing an item players have found, kind delete | `items/[id]` DELETE, `items/bulk-delete`, `recipes/[id]` DELETE, theme DELETE |

Rules per class:

| | N | L | C | D |
| --- | --- | --- | --- | --- |
| Agent may apply directly (local) | yes | dry-run first | via changeset only | **never** |
| Agent may apply directly (production) | yes, with a `kb:neutral` token (Phase 4) | no: changeset | no: changeset | no tool exists |
| Impact report required | no | yes (Link section) | yes (full) | n/a |
| Who applies | agent | admin | admin, in a window | not offered; archive instead |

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

The server reads `KB_API_ORIGIN`, `DEV_LOGIN_KEY` and `KB_ADMIN_EMAIL`
from the environment and signs in through `POST /api/dev/login`
(`Authorization: Bearer <DEV_LOGIN_KEY>`, body `{ email }`), keeping the
session cookie in memory. That route is dev-only behind four fail-closed
gates (CLAUDE.md, "Dev login for agents"), and admin emails are promoted
automatically. Writes pass through `adminSessionFor`
(`src/lib/admin-guard.ts`) like any web admin write. Send
`x-made-of-client: kb-mcp` on every request so audit rows can tell MCP
writes apart (needs a column; section 9). Do not send `app`: that header
triggers the app's step-up rule.

**Phase 4: production and remote.** How the local stdio server reaches
production (sign-in, server changes, guardrails) is section 4.4. There is no admin token today: admin
auth is a Better Auth session cookie, with step-up only for the native
app. Do not paste a browser cookie into the MCP: it carries every admin
power for the life of the session. Instead add **scoped admin tokens**:

- table `admin_tokens`: owner user id, hash of the secret, `scopes[]`,
  `expires_at` (days, not months), `last_used_at`, `revoked_at`;
- `adminSessionFor` accepts `Authorization: Bearer mo_kb_…`, resolves the
  owning admin, and checks the route against the token's scope;
- scopes: `kb:read`, `kb:audit`, `kb:neutral` (class N writes),
  `kb:propose` (create changesets, never apply);
- tokens can never reach accounts, codes, banners, feedback, email-test,
  Combine runs, daily regenerate/reset, step-up, or any DELETE;
- minted and revoked from a new `/admin/tokens` page; audit rows record the
  token id.

A remote MCP (Streamable HTTP) can then be a thin route group on
`apps/server` that takes the same bearer token. This changes who can write
to production, so it is an owner decision (section 12).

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

1. **Mint**: on a new `/admin/tokens` page, an admin creates a token: label,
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

Revoke from `/admin/tokens`; expiry does the rest. `kb-mcp logout --prod`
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
- **Read-only unless the token says otherwise.** The prod server only
  registers the tools its token's scopes allow, so an agent can't even see
  a write tool it can't use.
- **Writes ask you.** Don't add the prod write tools to Claude Code's
  allowed tools: each one then needs your approval in the permission
  prompt. Class L and C changes in production are proposals only
  (section 5.2): an admin applies them in `/admin/kb/changesets`.
- **Dry-run first, always.** Every prod write tool takes `dryRun`
  (default true) and returns the diff and impact report; a second call
  with `dryRun: false` and the report's `planId` applies exactly that plan.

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

Railway has one environment today. Before Phase 4, either add a
`staging` environment (a Railway environment fork with a copy of the
production database, its own domain, `EDGE=railway`, stealth on), or
rehearse against a local database restored from a production dump. The
exit check is the same: a `kb:read` token can search and audit but every
write tool is absent; a `kb:neutral` token can add evidence and nothing
else; a revoked token gets 401 within one request.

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

## 5. Safeguards

### 5.1 Dry-run and the impact report

Every L, C tool and every changeset takes `dryRun` (default `true`). A dry
run applies the change inside a transaction, measures, and rolls back. The
bulk uploader already does this (`DryRunRollback` in
`src/lib/bulk-upload/apply.ts`); the impact endpoint reuses the pattern.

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

**Blocking results** (the apply tool refuses, no override in the MCP):
any new invariant problem; today's Combine daily or today's Link daily
broken; a theme member made unbuildable. **Warning results** (admin
confirms): runs that would end, completion drops, scheduled future days
broken (fix with Regenerate on `/admin/combine/daily` after apply),
difficulty re-measure needed.

### 5.2 Changesets

A changeset is a JSON document: a title, the pm task id, a list of
operations named after the admin routes (`item.create`, `item.patch`,
`recipe.create`, `link.create`, `link.delete`, `theme.members`,
`evidence.add`, …), and the last dry-run impact report.

- Phase 1 to 3: stored as files in a gitignored `kb-changesets/` folder and
  attached to the pm task in a comment summary.
- Later: a `kb_changesets` table, listed at `/admin/kb/changesets` with the
  impact report, applied by an admin with one button.
- Apply runs **all operations in one transaction**, one snapshot reload,
  and one invalidation scoped to the union of touched themes. Applying the
  same operations one route call at a time ends the same runs several
  times over and leaves a half-applied state if one fails.
- Apply re-runs the dry-run first and refuses if the report changed in a
  blocking way since review.

### 5.3 Staging

Only items have a status; recipes and links don't. So:

- **New items are created as `draft`** (the admin create route already
  does this; bulk upload does not: it inserts `live`). Draft items are not
  in the snapshot, so their recipes and links don't reach play.
- Recipes and links that touch a **live** item take effect the moment they
  are written. Stage them in a changeset, not in the database.
- Theme membership for a new item is added in the same changeset that
  publishes it, so the theme's `collectionVersion` bumps once.
- To try a theme idea, use an **unpublished theme** (`isPublished = false`):
  players can't pick it. Recipes are still global, so recipe edits made to
  shape a draft theme still hit every published theme the items are in.

### 5.4 Windows

Batch C changesets and apply them when few runs are active. The impact
report shows the active-run count; apply when it is low, and never in the
hour before the local-midnight daily rollover. One changeset a day is a
good default. Neutral edits need no window.

### 5.5 Hard "nevers" in the MCP

- Never call `DELETE` on items, recipes, themes or kinds, or
  `items/bulk-delete`. Archive: set the item to `draft`.
- Never send `force: true` to a theme route. If the T-0222 confirm comes
  back, report it and stop.
- Never call `/api/admin/bulk/apply` for evidence-only or pictogram work
  (it ends every active run, section 9), and never with items whose
  decision is `insert` (they land `live`).
- Never call Combine run routes, daily regenerate/reset, accounts, codes,
  banners, feedback or email routes. The MCP client holds an **allowlist**
  of admin routes; anything else is a programming error.
- Never change `slug`, `ENGINE_VERSION`, `src/data/*.data.ts` or seed files
  as a side effect of KB work.

---

## 6. Tool catalogue

Names are `kb_<area>_<verb>`. "Class" is from section 3. All writes take an
optional `taskId` that is copied into the changeset and the audit tag.

### 6.1 Read

| Tool | Purpose | Inputs | Backed by |
| --- | --- | --- | --- |
| `kb_item_search` | Find items by name/slug/tier/kind/status/theme | `q`, `tier?`, `kind?`, `status?`, `theme?`, `cursor?` | `GET /api/admin/items` (add `kind`, `theme`, cursor) |
| `kb_item_get` | One item: fields, recipes with parts, item links, incoming links, themes, evidence count per link | `id` or `slug` | `GET /api/admin/items/[id]`, `items/[id]/themes` |
| `kb_link_evidence_get` | Evidence entries and sources for one link | `linkId` | new: `GET /api/admin/links/[id]/evidence` |
| `kb_source_search` | Existing sources by code, title, url, so citations are reused | `q` | new: `GET /api/admin/sources` |
| `kb_kinds_list`, `kb_themes_list` | Vocabularies, theme sizes, published flag, active daily theme | none | `GET /api/admin/kinds`, `/api/admin/combine-themes` |
| `kb_theme_bundle_summary` | Per theme: recipe count, promotes, base ingredients, ages, validator result | `theme` | new: `GET /api/admin/kb/theme-summary` |
| `kb_pictogram_style` | The style guide text | none | `GET /api/admin/bulk/pictogram-style` |

### 6.2 Audit (all read-only)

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
| `kb_audit_recipe_shape` | Recipes over 7 parts (dropped from play), self-ref recipes, recipe-scoped `s` links, item-level f/w/e links | Mirrors `isPlayableRecipe` and the f/w/e vs n/s split the UI enforces |
| `kb_audit_ids` | Items whose id is not `itemIdForSlug(slug)` | Admin-created items today (section 9) |

Audits return `{ findings, total, cursor }`, at most 50 findings per page.

### 6.3 Neutral writes (class N, apply directly)

| Tool | Does | Backed by | Safeguards |
| --- | --- | --- | --- |
| `kb_item_edit_text` | `fact`, `firstAppeared`, `symbol`, `tags` | `PATCH /api/admin/items/[id]` with only those keys | Tool rejects any other key, so the route never sees a structural field |
| `kb_item_rename` | `name` only | same | Slug untouched; reminds the agent to check `/admin/share` |
| `kb_link_note` | Link `note` | `PATCH /api/admin/links/[id]` with `note` only | |
| `kb_evidence_add`, `kb_evidence_edit` | Add or edit an evidence entry on a link, citing existing or new sources | new endpoints (section 9) | Source must have a url or a book/paper reference; see 8.2 |
| `kb_source_upsert` | Add a source; fix a broken url | new endpoint | Never changes a source's `code` |
| `kb_pictogram_set` | Item, kind or theme pictogram | `PATCH items/[id]` / `kinds/[id]` / `combine-themes/[id]` with `pictogram` only, or `bulk/pictograms/plan` + `apply` | Sanitiser runs server-side; a dry-run returns the rendered SVG for review; see 8.5 |
| `kb_recipe_label` | Recipe `label` | `PATCH /api/admin/recipes/[id]` with `label` only | |

### 6.4 Proposals (classes L and C, changeset only)

| Tool | Does | Class |
| --- | --- | --- |
| `kb_changeset_new` | Start a changeset tied to a pm task | none |
| `kb_propose_item` | New item (always `draft`, UUIDv5 id) with recipes and links | C on publish |
| `kb_propose_recipe` | Add a recipe, or add/remove parts within an existing one | C |
| `kb_propose_link` | Item-level link (n, s) | L |
| `kb_propose_confidence` | Change a link's confidence, with the evidence that justifies it | L |
| `kb_propose_theme_members` | Add/remove theme members, optionally with closure preview (`combine-themes/[id]/preview-closure`) | C (removal also D: needs explicit admin confirm) |
| `kb_propose_publish` / `kb_propose_archive` | Move an item to `live` or back to `draft` | C |
| `kb_propose_item_structure` | `tier`, `kind`, `isCombineExcluded` | C |
| `kb_propose_canary` | A canary link (owner only to apply) | L |
| `kb_changeset_impact` | Dry-run the whole changeset and return the impact report | read-only |
| `kb_changeset_show` | The operations and last report, for pasting into the pm task | read-only |

There is deliberately no `kb_changeset_apply` tool in production. Locally
it exists, so the full loop can be tested against a disposable DB.

---

## 7. Workflow for one piece of KB work

1. pm task (CLAUDE.md "How to handle requests"), approach comment naming
   the items and the play classes involved.
2. Run the relevant audits; pick a batch (say, ten promotes in the
   Everyday theme).
3. Neutral edits (evidence, facts, pictograms): apply directly. Check
   pictograms on `/admin/pictograms` and renames on `/admin/share`.
4. Play-affecting edits: build a changeset, run `kb_changeset_impact`,
   iterate until no blocking results remain and the warnings are worth it.
5. Landing comment on the task: what was applied directly, the changeset
   file, its impact report summary (runs that would end, promotes removed,
   difficulty items to re-measure), and what the admin must do.
6. Admin applies the changeset in a window, then regenerates any broken
   future Combine dailies on `/admin/combine/daily` and checks the theme
   on `/admin/combine/themes`.
7. `append_changelog` for anything players will notice (new items, new
   recipes, a theme change).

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
   to the theme, the membership change goes in the same changeset.
6. **Stay at 2 to 4 parts where the science allows.** Over 7 the recipe is
   dropped from play; long recipes are hard to find on the board.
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
  impact report. Whether that is intended is an open question
  (section 12).
- Applying a canary change is the owner's call; the agent may only audit
  and propose.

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
| G1 | Evidence and sources can only be written by bulk upload | The main enrichment job has no safe route | `GET/POST/PATCH /api/admin/links/[id]/evidence`, `GET/POST/PATCH /api/admin/sources`, all class N (snapshot reload for `hasEvidence`, no invalidation), contract entries |
| G2 | `bulk/apply` calls `invalidateAllActiveRuns()` for any pack, and inserts new items as `live` and into the Everything theme | An evidence-only pack ends every run in every theme, against the hard rule; new items skip review | Invalidate only the themes of items whose recipes, links or membership changed; insert new items as `draft` (or make it an option) |
| G3 | `POST /api/admin/items` lets Postgres mint a random id; bulk apply uses `randomUUID()` | Ways of working: item ids are UUIDv5s; non-v5 ids are what the reseed prune once wiped (`scripts/reconcile-uuidv5-item-ids.ts`) | Use `itemIdForSlug(slug)` on both paths |
| G4 | `PATCH /api/admin/links/[id]` doesn't reload the snapshot for `confidence` | Link generation reads confidence from the snapshot, so the edit lags until the next reload | Reload on `confidence` too (no run invalidation needed) |
| G5 | No impact preview | Section 5.1 | `POST /api/admin/kb/impact` taking a changeset, applying it in a rolled-back transaction, returning the report; `POST /api/admin/kb/changesets` later |
| G6 | `admin_audit` can't tell MCP writes from web writes | Review and rollback | Add a `client` column filled from `x-made-of-client` (and the token id in Phase 4) |
| G7 | `validateTheme` lives in `src/app/admin/...` | Server-side audits need it | Move to `packages/core` |
| G8 | Link routes end Combine runs even for item-level links (`invalidateRunsForItems` on any link POST/DELETE) | Item-level links never enter Combine, so this ends runs for no play change | Invalidate only when the link is recipe-scoped (or its canary flag flips on a recipe-scoped link) |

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

### Phase 1: read and audit, local only

- `apps/kb-mcp` with stdio transport, dev-login auth, route allowlist,
  `x-made-of-client: kb-mcp`.
- Read tools (6.1) and audit tools (6.2), backed by new
  `GET /api/admin/kb/audit/<name>` endpoints with cursors.
- Tests: a vitest suite for the audit functions using graph fixtures the
  existing tests cover (CLAUDE.md: test graph functions first); a smoke
  test that starts the MCP against the compose stack and lists tools.
- Exit: every audit runs against the local stack and returns paged
  findings; the MCP holds no DB credential; no write tool exists.

### Phase 2: neutral writes, local

- Tools in 6.3, each restricted to its keys.
- A test per tool proving `invalidatedRuns === 0` and that no
  `combine_runs` row changes.
- Exit: an agent can evidence a batch of links and redraw pictograms
  locally, and the audit counts move as expected.

### Phase 3: changesets and impact

- G5 and G6; proposal tools (6.4); changeset files; local-only apply that
  runs in one transaction with one scoped invalidation.
- Tests: impact report fixtures (a promote replaced, a theme member
  removed, a canary added, today's daily broken → blocked).
- Exit: a promotions batch can be proposed, its report reviewed, and
  applied locally with the predicted runs ended and nothing else.

### Phase 4: production

- Section 4.4 in full: `admin_tokens`, `/admin/tokens`, the bearer path in
  `adminSessionFor`, the stealth bypass in middleware and `apps/server`
  gates, the per-token limiter, `kb-mcp login --prod` with keychain or
  mode-600 storage, and a staging rehearsal.
- Scoped admin tokens and `/admin/tokens`; `kb_changesets` table and
  `/admin/kb/changesets` review page with apply; optionally a Streamable
  HTTP endpoint on `apps/server`.
- Exit: the MCP with a `kb:neutral` + `kb:propose` token can enrich
  production evidence and file changesets, cannot apply them, and every
  write shows in `/admin/audit` with its client and token.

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

Production will differ; the first Phase 1 run should record the
production baseline in the task.

---

## 12. Open decisions for the owner

1. **Production writes.** Is a scoped admin token (Phase 4) acceptable, or
   should production changes only ever travel as changesets an admin
   applies by hand? This changes who can write to production.
2. **Neutral edits in production.** May the agent apply class N edits
   (evidence, facts, pictograms) directly with a token, or should those
   also go through review?
3. **Canaries in the Daily link.** Canary links are traversable moves in the
   Daily link today. Keep that, or filter canaries out of Link adjacency
   (an engine-free change, but it changes Link play)?
4. **Bulk apply defaults (G2).** Insert new items as `draft` always, or keep
   `live` as an opt-in for trusted packs?
5. **Promotion target.** Is there a goal (for example under 15% of recipes
   per theme), and are evolution (`e`) promotes exempt?
6. **Apply window.** Is "low active-run count, not near midnight, one C
   changeset a day" right, or should there be a fixed weekly slot?
7. **A staging environment.** Add a Railway `staging` environment
   (a forked copy of production, paid by usage) to rehearse Phase 4, or
   rehearse on a local restore of a production dump?
8. **Token lifetime.** Default 7 days and at most 30, or shorter for
   tokens with write scopes?
9. **Unpublishing found items.** Archiving an item that players have
   discovered drops it from the live snapshot, so it can vanish from their collection views (their discovery rows stay). Allowed with confirmation, or
   never for items with discoveries (use `isCombineExcluded` instead)?
