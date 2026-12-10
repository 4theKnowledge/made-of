/**
 * SPIKE (T-0528): benchmark the dev-only server-authoritative Combine move
 * route, POST /api/combine/runs/[id]/move.
 *
 * Run inside the app container, with the dev server up:
 *
 *   docker exec made-of-app-1 npx tsx scripts/bench-combine-move.ts
 *
 * Env: BENCH_BASE_URL (default http://localhost:3000), DEV_LOGIN_KEY
 * (required, already set in the container), BENCH_MOVES (default 100),
 * BENCH_LONG_MOVES (default 400), BENCH_COLLECTION (items in the
 * returning player's collection, default 300).
 *
 * It signs in a throwaway `bench-*@example.test` user through
 * /api/dev/login, starts pinned-seed endless runs through /runs/start, and
 * plays them one move per request. The bot sees only what a thin client
 * would: the start state, then each response's diff applied to its copy.
 * It also mirrors every move with the local reducer and counts any move
 * where the server's view differs, as a check on the diff protocol.
 *
 * Scenarios:
 *   fresh           new player, bundle rebuilt every move (what the
 *                   checkpoint route does today)
 *   fresh-cached    same seed, bundle cached in process
 *   returning-long  a player with a large collection (novelty dealer and
 *                   missions, big `lifetimeKnown`), a long run, cached
 *
 * Cleanup: the bench's runs are deleted and the account is deleted
 * through DELETE /api/account.
 *
 * BENCH_FIXTURES_ONLY=1 skips the server and only replays the recorded-run
 * fixtures (engine cost and state sizes, no network).
 */

import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { bundleForRun } from "@/combine/server-engine";
import { newGame, reduce, upgradeState, type Action, type GameState } from "@/combine/engine";
import { matchAt, matchOn } from "@/combine/match";
import { applyDiff, clientView, diffViews, stableJson, type ClientView, type ViewDiff } from "@made-of/core/combine/move-view";
import { getRunForOwner, saveRunMove } from "@/combine/run-store";
import { writeDiscoveriesFromState } from "@/combine/discoveries-writer";
import { loadBundle, loadFixtures } from "@/combine/__tests__/run-fixtures/format";
import type { ThemeBundle } from "@/combine/types";

const BASE = (process.env.BENCH_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const KEY = process.env.DEV_LOGIN_KEY ?? "";
const MOVES = Number(process.env.BENCH_MOVES ?? 100);
const LONG_MOVES = Number(process.env.BENCH_LONG_MOVES ?? 400);
const COLLECTION = Number(process.env.BENCH_COLLECTION ?? 300);
const THEME = process.env.BENCH_THEME ?? "everything";

/* ---------- http ---------- */

const ip = `10.250.${randomBytes(1)[0]}.${(randomBytes(1)[0] % 250) + 1}`;
const cookies = new Map<string, string>();

function keepCookies(res: Response) {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const i = pair.indexOf("=");
    cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const t0 = performance.now();
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": ip,
      "x-dev-key": KEY,
      cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  keepCookies(res);
  const text = await res.text();
  const ms = performance.now() - t0;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers, text, json, ms };
}

/* ---------- bot (sees only the client view + the bundle) ---------- */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickMove(v: ClientView<GameState>, bundle: ThemeBundle, rand: () => number): Action {
  if (v.choosing) return { type: "choose", outputIndex: Math.floor(rand() * v.choosing.options.length) };
  if (v.canUndo && rand() < 0.02) return { type: "undo" };
  if (v.hints > 0 && rand() < 0.03) return { type: "hint" };
  if (v.swaps > 0 && rand() < 0.03) return { type: "swap" };
  const wanted = (out: string) => {
    let w = 0;
    for (const m of v.missions ?? []) {
      if (m.kind === "make" && m.target === out) w += 3000;
      if (m.kind === "kind" && bundle.items.get(out)?.kind === m.target) w += 1500;
    }
    if (!v.found.includes(out)) w += 500;
    return w;
  };
  const opts: Array<{ action: Action; score: number }> = [];
  for (const [tiles, source] of [
    [v.tray, "tray"],
    [v.hold, "hold"],
  ] as const) {
    tiles.forEach((tile, slot) => {
      if (tile == null) return;
      for (let i = 0; i < v.board.length; i++) {
        const m = v.board[i] == null ? matchAt(bundle, v.board, i, tile, v.n) : matchOn(bundle, v.board, i, tile, v.n);
        if (!m) continue;
        opts.push({
          action: { type: v.board[i] == null ? "place" : "drop-on", slot, cell: i, source },
          score: wanted(m.recipe.out) + m.recipe.all.length * 10,
        });
      }
    });
  }
  if (opts.length) {
    opts.sort((a, b) => b.score - a.score);
    return rand() < 0.85 ? opts[0].action : opts[Math.floor(rand() * opts.length)].action;
  }
  const slot = v.tray.findIndex((t) => t != null);
  const empty = v.board.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
  if (slot >= 0 && empty.length) return { type: "place", slot, cell: empty[Math.floor(rand() * empty.length)] };
  const filled = v.board.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
  if (v.clears > 0 && filled.length) return { type: "clear", cell: filled[0] };
  if (v.swaps > 0) return { type: "swap" };
  return { type: "wipe-board" };
}

/* ---------- stats ---------- */

const pct = (xs: number[], p: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const fmt = (n: number) => (Number.isFinite(n) ? (n >= 100 ? n.toFixed(0) : n.toFixed(2)) : "-");

function report(name: string, rows: Array<Record<string, number>>, notes: string[]) {
  const cols = ["total", "server", "auth", "load", "bundle", "step", "save", "disc", "view", "resBytes", "fullView", "diff", "events", "affordances", "storedState"];
  console.log(`\n=== ${name}: ${rows.length} moves ===`);
  for (const n of notes) console.log(`  ${n}`);
  console.log(`  ${"metric".padEnd(13)}${"p50".padStart(10)}${"p95".padStart(10)}${"max".padStart(10)}`);
  for (const c of cols) {
    const xs = rows.map((r) => r[c]).filter((x) => x != null && Number.isFinite(x));
    if (!xs.length) continue;
    const unit = /Bytes|View|diff|events|affordances|State/.test(c) ? " B" : " ms";
    console.log(`  ${(c + unit).padEnd(13)}${fmt(pct(xs, 50)).padStart(10)}${fmt(pct(xs, 95)).padStart(10)}${fmt(Math.max(...xs)).padStart(10)}`);
  }
}

/* ---------- a run ---------- */

const runIds = new Set<string>();

async function playRun(opts: {
  name: string;
  seed: number;
  moves: number;
  cache: boolean;
  bundle: ThemeBundle;
  /** Start another run when one ends, until `moves` are played. */
  chain?: boolean;
}) {
  const begin = async (seed: number) => {
    const start = await post(
      "/api/combine/runs/start",
      { mode: "endless", theme: THEME, restart: true },
      { "x-dev-seed": String(seed) },
    );
    if (start.status !== 200) throw new Error(`start ${start.status}: ${start.text.slice(0, 200)}`);
    const s = start.json as { runId: string; eventCount: number; state: GameState };
    runIds.add(s.runId);
    return s;
  };
  let s = await begin(opts.seed);
  let runs = 1;
  let local = upgradeState(s.state);
  let view = clientView(local);
  let seq = s.eventCount;
  const rand = mulberry32(opts.seed);
  const rows: Array<Record<string, number>> = [];
  let mismatches = 0;
  let noops = 0;
  let discoveries = 0;
  let retried = false;
  const ends: string[] = [];
  const headers = opts.cache ? { "x-move-bundle-cache": "1" } : undefined;

  for (let i = 0; i < opts.moves; i++) {
    if (view.over) {
      // Chain runs so a long scenario keeps going past a lost run.
      ends.push(`run ${runs}: ${view.moves} turns, score ${view.score}, found ${view.found.length}`);
      if (!opts.chain) break;
      s = await begin(opts.seed + runs);
      runs++;
      local = upgradeState(s.state);
      view = clientView(local);
      seq = s.eventCount;
    }
    const action = pickMove(view, opts.bundle, rand);
    const res = await post(`/api/combine/runs/${s.runId}/move`, { seq: seq + 1, action }, headers);
    if (res.status !== 200) throw new Error(`move ${i} ${res.status}: ${res.text.slice(0, 300)}`);
    const body = res.json as {
      seq: number;
      noop: boolean;
      diff: ViewDiff;
      events: Array<{ type: string }>;
      bytes: Record<string, number>;
      timings: Record<string, number>;
    };
    const timing = Object.fromEntries(
      (res.headers.get("server-timing") ?? "")
        .split(",")
        .map((p) => p.trim().match(/^(\w+);dur=([\d.]+)$/))
        .filter((m): m is RegExpMatchArray => m != null)
        .map((m) => [m[1], Number(m[2])]),
    );
    rows.push({
      total: res.ms,
      server: timing.total,
      auth: timing.auth,
      load: timing.load,
      bundle: timing.bundle,
      step: timing.step,
      save: timing.save,
      disc: timing.disc,
      view: timing.view,
      resBytes: Buffer.byteLength(res.text),
      ...body.bytes,
    });
    if (body.noop) noops++;
    if (body.events.some((e) => e.type === "discovery")) discoveries++;
    view = applyDiff(view, body.diff);
    // Mirror with the local reducer (the same code the server ran).
    const mirrored = reduce(local, opts.bundle, action).state;
    if (!body.noop) local = mirrored;
    if (stableJson(clientView(local)) !== stableJson(view)) {
      mismatches++;
      if (process.env.BENCH_DEBUG) {
        const a = clientView(local) as unknown as Record<string, unknown>;
        const b = view as unknown as Record<string, unknown>;
        const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => stableJson(a[k]) !== stableJson(b[k]));
        console.log(`mismatch at move ${i} (${action.type}):`, keys.map((k) => `${k}: local=${JSON.stringify(a[k])?.slice(0, 120)} server=${JSON.stringify(b[k])?.slice(0, 120)}`));
      }
      view = clientView(local);
    }
    // Once per run: resend the same move, which must replay, not reapply.
    if (!retried && !body.noop) {
      retried = true;
      const again = await post(`/api/combine/runs/${s.runId}/move`, { seq: body.seq, action }, headers);
      const r = again.json as { replayed?: boolean };
      if (again.status !== 200 || !r.replayed) throw new Error(`retry did not replay: ${again.status} ${again.text.slice(0, 200)}`);
    }
    seq = body.seq;
  }
  report(opts.name, rows, [
    `${runs} run(s) from seed ${opts.seed}; bundle cache ${opts.cache ? "on" : "off"}; lifetimeKnown ${local.lifetimeKnown.length}`,
    ...ends,
    `last: ${view.moves} turns, score ${view.score}, found ${view.found.length}, history ${view.history.length}, over ${view.over}`,
    `noops ${noops}, moves with a discovery ${discoveries}, view mismatches vs local reducer ${mismatches}`,
  ]);
  return rows;
}

/* ---------- the same server half, in this process (no Next) ---------- */

/** The route's work minus HTTP and the session lookup: read the row,
 *  build or reuse the bundle, reduce, conditional UPDATE, discoveries on a
 *  find, view + diff + JSON. Shows what the server half costs without the
 *  dev server's per-request overhead. */
async function playInProcess(opts: { name: string; seed: number; moves: number; userId: string; bundle: ThemeBundle }) {
  const start = await post("/api/combine/runs/start", { mode: "endless", theme: THEME, restart: true }, { "x-dev-seed": String(opts.seed) });
  if (start.status !== 200) throw new Error(`start ${start.status}`);
  const { runId } = start.json as { runId: string };
  runIds.add(runId);
  const owner = { kind: "user" as const, id: opts.userId };
  const rand = mulberry32(opts.seed);
  const rows: Array<Record<string, number>> = [];
  for (let i = 0; i < opts.moves; i++) {
    const t0 = performance.now();
    const run = (await getRunForOwner(runId, owner))!;
    const t1 = performance.now();
    const bundle = await bundleForRun("endless", THEME, null);
    const prev = upgradeState(run.stateJson as unknown as GameState);
    if (prev.over) break;
    const tBot = performance.now();
    const action = pickMove(clientView(prev), opts.bundle, rand);
    const botMs = performance.now() - tBot;
    const t2 = performance.now();
    const res = reduce(prev, bundle, action);
    const t3 = performance.now();
    const saved = await saveRunMove(runId, res.state, run.eventCount);
    if (!saved) throw new Error("save raced");
    const t4 = performance.now();
    if (res.events.some((e) => e.type === "discovery")) await writeDiscoveriesFromState(opts.userId, res.state);
    const t5 = performance.now();
    const body = JSON.stringify({ events: res.events, diff: diffViews(clientView(prev), clientView(res.state)) });
    const t6 = performance.now();
    rows.push({
      server: t6 - t0 - botMs,
      load: t1 - t0,
      bundle: t2 - t1 - botMs,
      step: t3 - t2,
      save: t4 - t3,
      disc: t5 - t4,
      view: t6 - t5,
      resBytes: body.length,
      storedState: JSON.stringify(res.state).length,
    });
  }
  const cached = rows.map((r) => r.server - r.bundle);
  report(opts.name, rows, [
    `server = load + bundle + step + save + disc + view; with a cached bundle: p50 ${fmt(pct(cached, 50))} ms, p95 ${fmt(pct(cached, 95))} ms, max ${fmt(Math.max(...cached))} ms`,
  ]);
}

/* ---------- recorded fixtures: engine-only worst case ---------- */

function fixtureWorstCase() {
  const steps: number[] = [];
  const stored: number[] = [];
  const views: number[] = [];
  const diffs: number[] = [];
  let worst = { name: "", stored: 0 };
  const slow: Array<{ ms: number; what: string }> = [];
  const diffByKey = new Map<string, number>();
  let biggestView = { bytes: 0, keys: [] as Array<[string, number]> };
  let worstHidden: Array<[string, number]> = [];
  for (const f of loadFixtures()) {
    const bundle = loadBundle(f.bundle);
    let state = newGame(f.start.theme, bundle, f.start).state;
    for (const a of f.actions) {
      const t0 = performance.now();
      const out = reduce(state, bundle, a);
      const next = out.state;
      const ms = performance.now() - t0;
      steps.push(ms);
      slow.push({ ms, what: `${f.name} ${a.type} -> ${out.events.map((e) => e.type).join(",") || "(no events)"}` });
      const d = diffViews(clientView(state), clientView(next));
      for (const [k, v] of Object.entries(d.set)) diffByKey.set(k, (diffByKey.get(k) ?? 0) + JSON.stringify(v).length);
      const vw = clientView(next) as unknown as Record<string, unknown>;
      const vb = JSON.stringify(vw).length;
      if (vb > biggestView.bytes) biggestView = { bytes: vb, keys: Object.entries(vw).map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0] as [string, number]) };
      const bytes = JSON.stringify(next).length;
      stored.push(bytes);
      if (bytes > worst.stored) {
        worst = { name: f.name, stored: bytes };
        worstHidden = Object.entries(next as unknown as Record<string, unknown>)
          .filter(([k]) => !(k in clientView(next)))
          .map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0] as [string, number]);
      }
      views.push(JSON.stringify(clientView(next)).length);
      diffs.push(JSON.stringify(diffViews(clientView(state), clientView(next))).length);
      state = next;
    }
  }
  console.log(`\n=== recorded fixtures (engine only, ${steps.length} actions over ${loadFixtures().length} runs) ===`);
  console.log(`  step ms        p50 ${fmt(pct(steps, 50))}  p95 ${fmt(pct(steps, 95))}  max ${fmt(Math.max(...steps))}`);
  console.log(`  storedState B  p50 ${fmt(pct(stored, 50))}  p95 ${fmt(pct(stored, 95))}  max ${fmt(Math.max(...stored))} (${worst.name})`);
  console.log(`  fullView B     p50 ${fmt(pct(views, 50))}  p95 ${fmt(pct(views, 95))}  max ${fmt(Math.max(...views))}`);
  console.log(`  diff B         p50 ${fmt(pct(diffs, 50))}  p95 ${fmt(pct(diffs, 95))}  max ${fmt(Math.max(...diffs))}`);
  console.log(`  slowest steps: ${slow.sort((a, b) => b.ms - a.ms).slice(0, 6).map((x) => `${fmt(x.ms)} ms ${x.what}`).join("\n                 ")}`);
  const totalDiff = [...diffByKey.values()].reduce((a, b) => a + b, 0);
  console.log(`  diff bytes by key (share of all diff bytes): ${[...diffByKey].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k} ${((100 * v) / totalDiff).toFixed(0)}%`).join(", ")}`);
  console.log(`  biggest view (${biggestView.bytes} B) by key: ${biggestView.keys.sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  console.log(`  largest stored state, server-only fields: ${worstHidden.sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}

/* ---------- main ---------- */

async function main() {
  if (process.env.BENCH_FIXTURES_ONLY === "1") {
    fixtureWorstCase();
    process.exit(0);
  }
  if (!KEY) throw new Error("DEV_LOGIN_KEY is not set");
  const email = `bench-move-${randomBytes(5).toString("hex")}@example.test`;
  const login = await fetch(`${BASE}/api/dev/login`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ email }),
  });
  if (!login.ok) throw new Error(`dev login failed: ${login.status}`);
  keepCookies(login);
  const db = getDb();
  const [u] = await db.select({ id: schema.authUser.id }).from(schema.authUser).where(eq(schema.authUser.email, email));

  try {
    const bundle = await bundleForRun("endless", THEME, null);
    console.log(`theme ${THEME}: ${bundle.items.size} items, ${bundle.recipes.length} recipes, ${bundle.outputs.size} outputs`);
    // Warm the route (dev compiles it on first hit).
    await playRun({ name: "warm-up (ignore)", seed: 7, moves: 3, cache: false, bundle });

    // Framework floor: the same route answering 404 at its first line (no
    // dev key), so routing, middleware and fetch overhead with zero work.
    const floor: number[] = [];
    for (let i = 0; i < 50; i++) {
      const r = await post(`/api/combine/runs/${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}/move`, {}, { "x-dev-key": "" });
      if (r.status !== 404) throw new Error(`floor probe: ${r.status}`);
      floor.push(r.ms);
    }
    console.log(`\nframework floor (404 at the route's first line), 50 requests: p50 ${fmt(pct(floor, 50))} ms, p95 ${fmt(pct(floor, 95))} ms, max ${fmt(Math.max(...floor))} ms`);

    await playRun({ name: "fresh, bundle rebuilt per move", seed: 4242, moves: MOVES, cache: false, bundle });
    await playRun({ name: "fresh, bundle cached", seed: 4242, moves: MOVES, cache: true, bundle });

    // A returning player: a big endless collection, so the stored state
    // carries a large lifetimeKnown and the novelty dealer and missions run.
    const collection = [...bundle.outputs].sort().slice(0, COLLECTION);
    if (collection.length) {
      await db
        .insert(schema.combineDiscoveries)
        .values(collection.map((itemId) => ({ userId: u.id, itemId, scope: "endless" as const, recipeSignatures: [] })))
        .onConflictDoNothing();
    }
    // Endless runs start with the collection loaded server-side, so the
    // local bundle's view of lifetimeKnown comes from the start response.
    await playRun({ name: `returning player (${collection.length} collected), long run, bundle cached`, seed: 9091, moves: LONG_MOVES, cache: true, bundle, chain: true });

    await playInProcess({ name: "in-process server half (no HTTP, no session), returning player, bundle rebuilt per move", seed: 4242, moves: MOVES, userId: u.id, bundle });
    fixtureWorstCase();
  } finally {
    if (runIds.size) await db.delete(schema.combineRuns).where(inArray(schema.combineRuns.id, [...runIds]));
    const del = await fetch(`${BASE}/api/account`, {
      method: "DELETE",
      headers: { "cf-connecting-ip": ip, cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    });
    if (!del.ok) console.error(`account delete failed: ${del.status}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
