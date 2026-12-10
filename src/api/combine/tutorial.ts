import { limiters, visitorKey, withRateLimit } from "@/api/rate-limit";
import { validateActionShape } from "@/combine/server-engine";
import { affordances, catalog, collectionBook, itemDetail, itemIds, thinClientView } from "@/combine/thin-view";
import { diffViews } from "@made-of/core/combine/move-view";
import {
  TUTORIAL_LOG_MAX,
  TutorialLogError,
  isTutorialEntry,
  replayTutorial,
  tutorialStepView,
  type TutorialEntry,
} from "@/combine/tutorial-replay";
import { tutorialBundle } from "@/combine/tutorial-bundle";

const NO_COLLECTION = { found: new Map<string, number>(), signatures: new Map<string, ReadonlySet<string>>() };

/**
 * The guided tutorial for the thin client (T-0557; open since T-0586).
 * No identity and nothing stored; rate-limited per IP with the move
 * buckets, since every step replays the lesson's log.
 *
 * Body: { lesson, log, item?, book? }. Replays `log` on the lesson's
 * preset board with the web tutorial's reducer, rails and steps (see
 * tutorial-replay.ts) and answers like POST /move (events, diff against
 * the state before the last entry, affordances, items, hint, discovery
 * facts) plus the whole view, the coach card's step, and whether the
 * last entry was refused. `item` adds that item's detail card and
 * `book` the collection, both on the tutorial's own closed bundle.
 *
 * Stateless: no identity, no run, no writes. Everything it can show is
 * the fixed tutorial bundle the web already ships to every browser.
 */
export async function POST(req: Request) {
  const key = `tutorial:${visitorKey(req)}`;
  const burst = await withRateLimit(req, limiters.combineMoveBurst, key, () => null);
  if (burst instanceof Response) return burst;
  const minute = await withRateLimit(req, limiters.combineMove, key, () => null);
  if (minute instanceof Response) return minute;
  let body: { lesson?: unknown; log?: unknown; item?: unknown; book?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const lesson = typeof body.lesson === "number" && Number.isInteger(body.lesson) ? body.lesson : -1;
  const log = Array.isArray(body.log) ? body.log : null;
  if (!log || log.length > TUTORIAL_LOG_MAX || !log.every((e) => isTutorialEntry(e, validateActionShape))) {
    return Response.json({ error: "invalid log" }, { status: 400 });
  }
  let r;
  try {
    r = replayTutorial(lesson, log as TutorialEntry[]);
  } catch (err) {
    if (err instanceof TutorialLogError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
  const bundle = tutorialBundle();
  const prevView = thinClientView(r.prev);
  const view = thinClientView(r.state);
  const afford = affordances(bundle, r.state);
  const detail =
    typeof body.item === "string" ? itemDetail(bundle, r.state, body.item, NO_COLLECTION) : null;
  const book = body.book === true ? { ...collectionBook(bundle, r.state, NO_COLLECTION), signedIn: false } : null;
  // Every find in a lesson is shown as a first: the web tutorial opens
  // the discovery card for each one.
  const found = r.events.flatMap((e) => (e.type === "discovery" ? [e.out] : []));
  const discoveries = Object.fromEntries(
    found.map((out) => [out, { firstLifetime: true, fact: bundle.items.get(out)?.fact || null }]),
  );
  return Response.json({
    seq: r.accepted,
    noop: r.rejected,
    rejected: r.rejected,
    complete: r.complete,
    events: r.events,
    diff: diffViews(prevView, view),
    state: view,
    affordances: afford,
    items: catalog(bundle, itemIds(bundle, [view, r.events, afford, r.hint, detail])),
    ...(r.hint ? { hint: r.hint } : {}),
    ...(found.length ? { discoveries } : {}),
    tutorial: tutorialStepView(r.pos, r.state),
    ...(detail ? { detail: { ...detail, code: null } } : {}),
    ...(book ? { book } : {}),
  });
}
