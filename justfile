# Made Of dev utilities. Run `just` to list recipes.
#
# Most recipes wrap the npm scripts in package.json. Database recipes default
# to the docker compose Postgres (localhost:5433). To use another database,
# set DATABASE_URL in your shell. (.env.local is read by Next.js itself; just
# doesn't load it, because its dotenv parser rejects some values Next accepts.)

set positional-arguments
set shell := ["bash", "-euo", "pipefail", "-c"]

export DATABASE_URL := env("DATABASE_URL", "postgres://made_of:made_of@localhost:5433/made_of")

app_url := env("APP_URL", "http://localhost:3000")

[private]
default:
    @just --list --unsorted

# ── Setup ─────────────────────────────────────────────────────────────

# Install deps, start Postgres, migrate and seed
[group('setup')]
setup: install db-up db-migrate db-seed
    @test -f .env.local || echo "note: no .env.local yet; copy .env.example and fill in secrets"

# Install npm deps from the lockfile
[group('setup')]
install:
    npm ci --no-audit --no-fund

# ── Dev ───────────────────────────────────────────────────────────────

# Start Postgres, then the Next.js dev server on :3000
[group('dev')]
dev: db-up
    npm run dev

# Run the whole stack in docker compose (db, seed, next dev)
[group('dev')]
up:
    docker compose up --build

# Start (or restart) the API server (apps/server, :4000) in compose and follow its logs
[group('dev')]
server:
    docker compose up -d --no-deps server
    docker compose logs -f server

# Run the production image locally on :3001 (origin lock: local-uat)
[group('dev')]
up-prod:
    docker compose --profile prod up --build

# Stop all compose services
[group('dev')]
down:
    docker compose --profile prod down

# Production build and start
[group('dev')]
prod: build
    npm run start

# Start the pm task UI on http://127.0.0.1:8765
[group('dev')]
pm port="8765":
    ./pm/run.sh {{ port }}

# Mint a session via POST /api/dev/login (needs DEV_LOGIN_KEY); prints cookies
[group('dev')]
login email="":
    #!/usr/bin/env bash
    set -euo pipefail
    envval() { sed -n "s/^$1=//p" .env.local 2>/dev/null | tail -1 | sed 's/^["'\'']//; s/["'\'']$//'; }
    key="${DEV_LOGIN_KEY:-$(envval DEV_LOGIN_KEY)}"
    email="${1:-$(envval NEXT_PUBLIC_DEV_ADMIN_EMAIL)}"
    [ -n "$key" ] || { echo "set DEV_LOGIN_KEY in .env.local"; exit 1; }
    [ -n "$email" ] || { echo "usage: just login <email>"; exit 1; }
    curl -sS --max-time 10 -D - -o /dev/null -X POST "{{ app_url }}/api/dev/login" \
      -H "authorization: Bearer $key" \
      -H 'content-type: application/json' \
      -d "{\"email\":\"$email\"}" | grep -i '^set-cookie' || { echo "login failed (is the dev server running?)"; exit 1; }

# ── Checks ────────────────────────────────────────────────────────────

# Everything CI runs: typecheck, lint, unit tests with the coverage gate, build
[group('check')]
ci: typecheck lint coverage build

# Needs the compose stack (`just up`). The `ci` checks run in the app container, where the
# deps live; the build runs in a throwaway one with its own .next, so it can't clobber the dev
# server's. Then contract and e2e hit the running app (.github/workflows/live.yml does the same in CI).
# Everything `ci` runs, plus the contract and e2e suites against the running app
[group('check')]
ci-full:
    docker compose exec -T app sh -c 'npm run typecheck && npm run lint && npm run test:coverage'
    docker compose run --rm --no-deps -T -e NODE_ENV=production -e DATABASE_URL=postgres://stub:stub@localhost:5432/stub -v /app/.next app npm run build
    just contract
    just e2e

# Fast pre-commit checks: typecheck, lint, test
[group('check')]
check: typecheck lint test

[group('check')]
typecheck:
    npm run typecheck

[group('check')]
lint:
    npm run lint

# Unit tests with the coverage gate (floors in vitest.config.ts; HTML report in coverage/)
[group('check')]
coverage:
    npm run test:coverage

# Run vitest once; extra args go to vitest (e.g. `just test src/combine`)
[group('check')]
test *args:
    npm test -- "$@"

# Needs `just up` or `just dev` running. E2E_BASE_URL picks the target (default :3000).
# Extra args go to playwright, e.g. `just e2e --project=desktop` or `just e2e tests/link.spec.ts`.
# End-to-end tests (Playwright, e2e/) against the running app
[group('check')]
e2e *args:
    #!/usr/bin/env bash
    set -euo pipefail
    envval() { sed -n "s/^$1=//p" .env.local 2>/dev/null | tail -1 | sed 's/^["'\'']//; s/["'\'']$//'; }
    export DEV_LOGIN_KEY="${DEV_LOGIN_KEY:-$(envval DEV_LOGIN_KEY)}"
    [ -n "$DEV_LOGIN_KEY" ] || { echo "set DEV_LOGIN_KEY in .env.local (signed-in tests mint sessions with it)"; exit 1; }
    cd e2e
    [ -d node_modules ] || npm ci --no-audit --no-fund
    npx playwright install chromium
    npx playwright test "$@"

# Needs `just up` or `just dev` running. Writes e2e/screens/out/ (gitignored); E2E_BASE_URL picks the app.
# Screen captures (9 views at 375/768/1280, light and dark) for composition checks
[group('check')]
screens *args:
    #!/usr/bin/env bash
    set -euo pipefail
    envval() { sed -n "s/^$1=//p" .env.local 2>/dev/null | tail -1 | sed 's/^["'\'']//; s/["'\'']$//'; }
    export DEV_LOGIN_KEY="${DEV_LOGIN_KEY:-$(envval DEV_LOGIN_KEY)}"
    [ -n "$DEV_LOGIN_KEY" ] || { echo "set DEV_LOGIN_KEY in .env.local (the screens sign in and pin seeds with it)"; exit 1; }
    cd e2e
    [ -d node_modules ] || npm ci --no-audit --no-fund
    npx playwright install chromium
    npx playwright test --config playwright.screens.config.ts "$@"

# Needs the compose stack (`just up`). Runs inside the app container, where the deps,
# DATABASE_URL and DEV_LOGIN_KEY live. Extra args go to vitest, e.g. `just contract link`.
# API contract tests (src/contract) over HTTP against the running app
[group('check')]
contract *args:
    docker compose exec app npm run test:contract -- "$@"

# Same as `contract`, but straight at apps/server (:4000), which forwards what it doesn't serve yet to Next.
# API contract tests against the API server
[group('check')]
contract-server *args:
    docker compose exec -e CONTRACT_BASE_URL=http://server:4000 app npm run test:contract -- "$@"

# Install the KB MCP (apps/kb-mcp, its own package on the host), then type-check and test it; the smoke test needs `just up`
[group('check')]
kb-mcp:
    cd apps/kb-mcp && npm install --no-audit --no-fund && npx tsc --noEmit -p tsconfig.json && npx vitest run

# Store a production KB MCP token (minted on /admin/kb, Tokens) at a hidden prompt; mode 600, outside the repo (T-0690)
[group('kb')]
kb-mcp-login:
    apps/kb-mcp/node_modules/.bin/tsx apps/kb-mcp/src/login.ts login --prod

# Delete the stored production KB MCP token (revoke it on /admin/kb too if it may have leaked)
[group('kb')]
kb-mcp-logout:
    apps/kb-mcp/node_modules/.bin/tsx apps/kb-mcp/src/login.ts logout --prod

# Show the stored production KB MCP token's label, scopes and expiry
[group('kb')]
kb-mcp-status:
    apps/kb-mcp/node_modules/.bin/tsx apps/kb-mcp/src/login.ts status --prod

# Run vitest in watch mode
[group('check')]
test-watch *args:
    npm run test:watch -- "$@"

# Production build (standalone)
[group('check')]
build:
    npm run build

# ── Database ──────────────────────────────────────────────────────────

# Start the compose Postgres and wait until it is healthy
[group('db')]
db-up:
    docker compose up -d --wait db

# Stop the compose Postgres (keeps data)
[group('db')]
db-stop:
    docker compose stop db

# Apply migrations
[group('db')]
db-migrate:
    npm run db:migrate

# Regenerate Drizzle migrations from src/db/schema.ts
[group('db')]
db-generate:
    npm run db:generate

# Load src/data into the DB (destructive on a non-empty DB)
[group('db')]
db-seed:
    npm run db:seed

# Seed only if the DB is empty
[group('db')]
db-seed-if-empty:
    npm run db:seed-if-empty

# Wipe the compose DB volume, then migrate and seed from scratch
[confirm("This deletes the local compose database. Continue?")]
[group('db')]
db-reset:
    docker compose rm -sf db
    docker volume rm -f "$(basename "$PWD")_db-data"
    just db-up db-migrate db-seed

# Open psql against the compose DB
[group('db')]
psql:
    docker compose exec db psql -U made_of -d made_of

# Open Drizzle Studio
[group('db')]
studio:
    npm run db:studio

# Run a one-off TS script with DATABASE_URL set (e.g. `just script inspect-recipes`)
[group('db')]
script name *args:
    npm exec --no -- tsx "scripts/$1.ts" "${@:2}"

# ── Cleanup ───────────────────────────────────────────────────────────

# Remove build output
[group('clean')]
clean:
    rm -rf .next dist-scripts
