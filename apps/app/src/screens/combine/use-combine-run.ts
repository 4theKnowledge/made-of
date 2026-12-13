import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, Platform, Share } from 'react-native';

import type { Tier } from '@/constants/theme';
import { deviceStore } from '@/lib/device-store';
import { haptic, type HapticEvent } from '@/lib/haptics';
import { setLastEndlessTheme } from '@/lib/last-endless';
import { clearNowPlaying, setNowPlaying } from '@/lib/now-playing';
import { preloadItemPictograms } from '@/lib/pictograms';

import { failText } from '../../../../../packages/core/src/fail-reason';
import {
  clog,
  CombineApiError,
  combineRunApi,
  type Action,
  type Affordances,
  type CatalogItem,
  type CombineView,
  type Book,
  type HintResult,
  type ItemDetail,
  type MoveResponse,
  type MoveViewResponse,
  type RunEvent,
  type RunMode,
  type TileSource,
  type TutorialEntry,
  type TutorialSignal,
  type TutorialStep,
} from './api';
import {
  applyDiff,
  dailyShare,
  dailySummary,
  endlessShareText,
  recordShareSummary,
  startLevels,
  type DailyIntroRecord,
  type DailyShareSummary,
} from './core';
import { optionKeys, pickerId } from './choice-keys';
import { bestKey, cap, dailyKeyFor, missionLabel, missionReward, rewardTitle } from './format';
import { Predictor } from './predictor';
import { sfx } from './sound';
import { NO_TOASTS, type Toasts } from './toasts';

/**
 * The controller for a Combine game. Since T-0647 most moves are predicted
 * on the device (`Predictor`: the server's own reducer over the board's
 * recipes and a blind rng) and shown at once, then sent to the server in
 * order in the background; the server deals and makes every random choice,
 * and its answers are adopted. A move that can't be predicted takes the
 * thin path below (one request, wait for the answer: D14, T-0547), as does
 * every move when the server sends no prediction data. As the thin
 * controller it holds
 * view state only: the last view the server confirmed, what's on screen
 * (that view plus at most one optimistic placement), selection and helper
 * modes, and the effects queue. Every rule decision comes back from
 * `POST /api/combine/runs/[id]/move`.
 *
 * One move at a time. A move takes one round trip (~220-290 ms on a phone,
 * T-0529), about as long as the merge animation that covers it. While one
 * is in flight, the player can still pick up a tile and drop it: that one
 * drop is queued and sent when the answer lands, if its tile is still in
 * the same slot and its cell is still free (for a place). Anything else
 * during the flight is ignored.
 * Queuing more than one, or other actions,
 * would mean guessing the next tray and board, which only the server knows.
 * A drop that can't be queued is refused (`dropTile` returns false) and the
 * tile springs home rather than staying parked over the board.
 *
 * Staying in step with the server (T-0557): every request times out (see
 * api.ts), a dropped move is retried with the same seq, and the view is
 * re-read from the server after a network error, when the app comes back
 * to the foreground, and on pull to refresh. A 409 means the server knows
 * better: a seq mismatch re-reads the view, an ended run resumes or starts
 * the slot's run, and a run left on an older engine is banked from its last
 * stored state before a fresh run starts (T-0313's notice).
 */

/** An armed board helper. Pluck is "Stash" to players (T-0596); Pull opens History instead. */
export type HelperMode = 'clear' | 'move' | 'shore' | 'pluck' | 'redraw';
/** What a board tile's long-press card can do to it (T-0628). */
export type CellActionKind = 'shore' | 'pluck' | 'clear' | 'move' | 'promote';
export type Selected = { source: TileSource; slot: number } | null;
export type CellFx = 'placed' | 'pop' | 'discover' | 'nope' | 'crumble' | 'fuse' | 'ship';

/** One step of a chain's trace: arcs from the ingredient cells to the output. */
export interface TraceStep {
  from: number[];
  to: number;
  tier: Tier;
  /** ms after the trace mounts that this step draws. */
  drawAt: number;
}
/** The web's ChainTrace: arcs drawn across a combine group's steps. */
export interface Trace {
  key: number;
  steps: TraceStep[];
  members: number[];
  tier: Tier;
  /** A single combine: the lighter, faster variant with no cell aura. */
  solo: boolean;
}

/**
 * The board's effects, as on the web (CombineBoard's `fx`): independent
 * patches, each applied and cleared on its own timer. A cell animates when
 * its entry's `key` changes.
 */
export interface Fx {
  cells: Record<number, { fx: CellFx; key: number }>;
  /** Tiles the server already moved on from that stay drawn while they animate. */
  ghosts: Record<number, { id: string; key: number }>;
  /** "+12", "shipped +5", "no recipe" rising from a cell. */
  floats: Record<number, { text: string; tone: 'pts' | 'ship' | 'nope'; key: number }>;
  /** The "×N chain" pill. */
  chain: number;
  /** The "Close call! +N" pill. */
  close: number;
  trace: Trace | null;
}

export interface Result {
  final: CombineView;
  best: number;
  newBest: boolean;
  durationMs: number | null;
  /** Daily only: position on today's leaderboard, when signed in with a handle. */
  rank: { position: number; total: number } | 'unranked' | 'loading' | 'error' | null;
  /** "N of M things discovered in <theme> so far", once the book loads. */
  discovered?: Book['discovered'];
  /** Signed in with a handle: the daily can rank. */
  handle: boolean;
}

type Phase = 'loading' | 'error' | 'played' | 'ready';

interface Optimistic {
  source: TileSource;
  slot: number;
  cell: number;
  tile: string;
  /** Onto an empty cell: draw the tile there straight away. */
  place: boolean;
}

const EMPTY_FX: Fx = { cells: {}, ghosts: {}, floats: {}, chain: 0, close: 0, trace: null };
// The web board's timeline (CombineBoard applyEvents).
const FUSE_MS = 300;
const POP_MS = 420;
const DISCOVER_MS = 720;
const CHAIN_FADE_MS = 900;
const SHIP_MS = 380;

/** The haptic under each turn headline (T-0674). */
const HEADLINE_HAPTIC = {
  complete: 'coreComplete',
  age: 'levelUp',
  best: 'newBest',
  mission: 'mission',
  tick: 'coreItem',
  star: 'bonus',
  unlock: 'unlock',
  discover: 'discovery',
} as const satisfies Record<string, HapticEvent>;

export function useCombineRun({
  mode,
  theme: themeParam,
  reduceMotion,
  tutorial = false,
  onTutorialEnd,
}: {
  mode: RunMode;
  theme: string;
  reduceMotion: boolean;
  /** The guided tutorial (T-0557): the web's lessons, replayed on the
   *  server (POST /api/combine/tutorial) instead of a stored run. */
  tutorial?: boolean;
  /** Left the tutorial: `finished` after the last lesson, else exited. */
  onTutorialEnd?: (finished: boolean) => void;
}) {
  const [day] = useState(dailyKeyFor);
  /** The run's theme: the param for endless, the server's host theme for the daily. */
  const [theme, setTheme] = useState(themeParam);
  const [best, setBestState] = useState(0);
  /** The best as play() sees it (its closure can be a render behind), and
   *  whether this game has passed it yet (T-0719: the moment plays once). */
  const bestRef = useRef(0);
  const passedBest = useRef(false);
  /** The best endless level reached in this theme (T-0723), signed in
   *  only: the head starts on offer. 1 = none. */
  const [bestLevel, setBestLevel] = useState(1);
  const setBest = (x: number) => {
    bestRef.current = x;
    setBestState(x);
  };
  const [banner, setBanner] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ id: string; data: ItemDetail | null; error: boolean } | null>(null);
  const [book, setBook] = useState<{ data: Book | null; error: boolean } | null>(null);
  const [phase, setPhaseState] = useState<Phase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<CombineView | null>(null);
  const [items, setItems] = useState<ReadonlyMap<string, CatalogItem>>(new Map());
  const [aff, setAff] = useState<Affordances>({ targets: {}, promote: [] });
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [pendingCell, setPendingCell] = useState<number | null>(null);
  const [selected, setSelected] = useState<Selected>(null);
  const [helperMode, setHelperMode] = useState<HelperMode | null>(null);
  const [moveFrom, setMoveFrom] = useState<number | null>(null);
  const [fx, setFx] = useState<Fx>(EMPTY_FX);
  const [hint, setHint] = useState<HintResult | null>(null);
  const [toasts, setToasts] = useState<Toasts>(NO_TOASTS);
  const [result, setResult] = useState<Result | null>(null);
  const [played, setPlayed] = useState<DailyShareSummary | null>(null);
  /** The daily intro's streak and results (T-0582); null signed out or unread. */
  const [dailyRecord, setDailyRecord] = useState<DailyIntroRecord | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [handle, setHandle] = useState<string | null>(null);
  const [themeName, setThemeName] = useState(cap(themeParam));

  /* The tutorial: the lesson, what the player has done in it (every entry
     the rails accepted), and where each step began, for Back. */
  const [tut, setTutState] = useState<TutorialStep | null>(null);
  const [tutNudge, setTutNudge] = useState(0);
  const [tutDone, setTutDone] = useState<ReadonlySet<number>>(new Set());
  const tutRef = useRef<TutorialStep | null>(null);
  const tutLesson = useRef(0);
  const tutLog = useRef<TutorialEntry[]>([]);
  const tutStarts = useRef<Map<number, number>>(new Map());
  const setTut = (t: TutorialStep) => {
    if (t.lesson !== tutRef.current?.lesson) tutStarts.current = new Map();
    if (!tutStarts.current.has(t.step)) tutStarts.current.set(t.step, tutLog.current.length);
    tutRef.current = t;
    setTutState(t);
  };

  const runId = useRef<string | null>(null);
  const seq = useRef(0);
  const confirmed = useRef<CombineView | null>(null);
  const shown = useRef<CombineView | null>(null);
  const itemsRef = useRef<Map<string, CatalogItem>>(new Map());
  const inFlight = useRef(false);
  /** The move in flight, so finish can wait for it to land. */
  const flight = useRef<Promise<void> | null>(null);
  const queued = useRef<{ action: Action; opt: Optimistic } | null>(null);
  const finishingRef = useRef(false);
  /** The phase, readable from callbacks without waiting for a render. */
  const phaseRef = useRef<Phase>('loading');
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const themeRef = useRef(themeParam);
  const season = useRef(0);
  const [seasonNo, setSeasonNo] = useState(0);
  const signedIn = useRef<Promise<boolean>>(Promise.resolve(false));
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const fxKey = useRef(0);
  const alive = useRef(true);
  /** This run's natural end has been sent to /finish (or is being). */
  const banked = useRef(false);
  /** Device prediction for the run (T-0647); null plays thin. */
  const pred = useRef<Predictor | null>(null);
  /** Predicted moves are being sent to the server. */
  const pumping = useRef(false);
  const settleWaiters = useRef<(() => void)[]>([]);
  /** The dropped tile of a move waiting on the server, kept drawn while
   *  earlier predicted moves are answered. */
  const waitingOpt = useRef<Optimistic | null>(null);
  const isSettled = () => !pumping.current && !pred.current?.pending.length;
  /** Every predicted move has had the server's answer. */
  const settled = () => (isSettled() ? Promise.resolve() : new Promise<void>((r) => settleWaiters.current.push(r)));

  useEffect(() => {
    alive.current = true;
    const pending = timers.current;
    return () => {
      alive.current = false;
      pending.forEach(clearTimeout);
    };
  }, []);

  const later = (ms: number, fn: () => void) => {
    if (ms <= 0) return fn();
    timers.current.push(setTimeout(() => alive.current && fn(), ms));
  };

  const show = (v: CombineView) => {
    shown.current = v;
    setView(v);
  };

  const mergeItems = (add: Record<string, CatalogItem>) => {
    const keys = Object.keys(add);
    if (keys.length === 0) return;
    const next = new Map(itemsRef.current);
    for (const k of keys) next.set(k, add[k]);
    itemsRef.current = next;
    setItems(next);
    // T-0731: fetch their pictograms now, not when a tile first shows one.
    preloadItemPictograms(keys.map((k) => add[k]));
  };

  /** For screen readers only: the web's phone layout shows no tip line. */
  const say = (text: string) => {
    AccessibilityInfo.announceForAccessibility(text);
  };
  /** A connection problem the web never has: an alert toast over the screen
   *  (T-0582), announced. It hides itself after a few seconds, except one
   *  that asks for a pull to retry, which stays until dismissed or retried. */
  const warn = (text: string) => {
    setBanner(text);
    AccessibilityInfo.announceForAccessibility(text);
    if (!/pull down/i.test(text)) later(6000, () => setBanner((b) => (b === text ? null : b)));
  };
  /** A notice (a rescued run): the same toast, a little longer, no action. */
  const notify = (text: string) => {
    setBanner(text);
    AccessibilityInfo.announceForAccessibility(text);
    later(8000, () => setBanner((b) => (b === text ? null : b)));
  };

  const name = (id: string | null | undefined) => (id ? cap(itemsRef.current.get(id)?.name ?? 'something') : 'something');

  /* ---------- loading ---------- */

  const adopt = (r: { seq: number; state: CombineView; affordances: Affordances; items: Record<string, CatalogItem>; startedAt: string | null }) => {
    clog('adopt seq', r.seq, 'tray', r.state.tray.filter(Boolean).length, 'over', r.state.over);
    seq.current = r.seq;
    confirmed.current = r.state;
    mergeItems(r.items);
    setAff(r.affordances);
    setStartedAt(r.startedAt);
    show(r.state);
  };

  /** A view read from the server (GET /move?predict=1): adopted, and the
   *  run predicted from it when it carries prediction data. */
  const adoptView = (r: MoveViewResponse) => {
    pred.current = Predictor.from(r);
    adopt(r);
  };

  /** The device best for this theme and season, raised to the account's
   *  (signed in), like the web's in-game best (T-0459 seasons). */
  const loadBest = (t: string) => {
    if (mode === 'daily' || !season.current) return;
    const key = bestKey(t, mode, season.current);
    const local = Number(deviceStore.get(key) ?? 0) || 0;
    setBest(local);
    void signedIn.current.then((yes) => (yes ? combineRunApi.serverBests() : null)).then((r) => {
      if (!alive.current) return;
      setBestLevel(r?.levels[t] ?? 1);
      const server = r?.bests[t]?.bestScore ?? 0;
      if (server <= local) return;
      deviceStore.set(key, String(server));
      setBest(server);
    });
  };

  const load = async (restart = false, startLevel = 1) => {
    passedBest.current = false;
    clog('load', mode, themeRef.current, restart ? '(restart)' : '');
    setPhase('loading');
    setError(null);
    setResult(null);
    setHint(null);
    setToasts(NO_TOASTS);
    setSelected(null);
    setHelperMode(null);
    setMoveFrom(null);
    setDetail(null);
    setBook(null);
    queued.current = null;
    inFlight.current = false;
    flight.current = null;
    finishingRef.current = false;
    setFinishing(false);
    setPendingCell(null);
    try {
      if (tutorial) {
        await loadLesson(tutLesson.current, tutLog.current);
        return;
      }
      const session = combineRunApi.session();
      signedIn.current = session.then((x) => x.signedIn);
      void session.then((x) => alive.current && setHandle(x.handle));
      let t = themeRef.current;
      if (mode === 'daily') {
        // The daily's host theme comes from the server (the active daily
        // config); a failed status read keeps the default theme.
        const status = await combineRunApi.dailyStatus(day).catch(() => null);
        setDailyRecord(status?.record ?? null);
        if (status?.theme && status.theme !== t) {
          t = status.theme;
          themeRef.current = t;
          setTheme(t);
        }
        const local = restart ? null : readDailyRecord(day);
        if (!restart && (local || status?.finished === true)) {
          // Finished on another device: the server's record shares the same way.
          const today = status?.record?.today ?? null;
          setPlayed(local ?? (today ? recordShareSummary(day, today) : null));
          setPhase('played');
          return;
        }
      }
      void combineRunApi.themes().then(
        (ts) => {
          const found = ts.find((x) => x.code === t);
          if (found && alive.current) setThemeName(found.label);
        },
        () => {},
      );
      const started = await combineRunApi.start(mode, t, mode === 'daily' ? day : null, restart, startLevel);
      if (!alive.current) return;
      // A board that closed may still be sending its last moves.
      await Promise.race([lastPump, new Promise((r) => setTimeout(r, 5000))]);
      pred.current = null;
      runId.current = started.runId;
      season.current = started.scoreSeason;
      setSeasonNo(started.scoreSeason);
      banked.current = false;
      // Play endless comes back to this theme's run (T-0659).
      if (mode === 'endless' && !tutorial) setLastEndlessTheme(t);
      clog('run', started.runId, started.resumed ? 'resumed' : 'new', 'seq', started.eventCount);
      adopt({ ...started, seq: started.eventCount });
      const pv = await combineRunApi.view(started.runId, true).catch((e: unknown) => {
        clog('no prediction data, playing thin:', e instanceof CombineApiError ? e.status : String(e));
        return null;
      });
      if (!alive.current) return;
      if (pv && runId.current === started.runId) adoptView(pv);
      loadBest(t);
      setPhase('ready');
    } catch (e) {
      if (!alive.current) return;
      const msg = loadError(e);
      setError(msg);
      AccessibilityInfo.announceForAccessibility(msg);
      setPhase('error');
    }
  };

  /** Lesson `i` replayed to `log`: the whole board, adopted. */
  const loadLesson = async (i: number, log: TutorialEntry[]) => {
    const r = await combineRunApi.tutorial(i, log);
    if (!alive.current) return;
    runId.current = 'tutorial';
    tutLesson.current = i;
    tutLog.current = log.slice(0, r.seq);
    queued.current = null;
    setSelected(null);
    setHelperMode(null);
    setMoveFrom(null);
    setToasts(NO_TOASTS);
    setHint(null);
    adopt({ seq: r.seq, state: r.state, affordances: r.affordances, items: r.items, startedAt: null });
    setTut(r.tutorial);
    setPhase('ready');
  };

  /** One non-move tutorial entry (a UI signal or an info step's button). */
  const tutorialEntry = async (entry: TutorialEntry) => {
    const lesson = tutLesson.current;
    try {
      const r = await combineRunApi.tutorial(lesson, [...tutLog.current, entry]);
      if (!alive.current || lesson !== tutLesson.current || r.rejected) return r;
      tutLog.current = [...tutLog.current, entry];
      if (!r.complete) setTut(r.tutorial);
      return r;
    } catch (e) {
      if (alive.current) warn(failText(e));
      return null;
    }
  };

  /** The board reports a UI event; only the one the step waits for counts. */
  const tutSignal = (signal: TutorialSignal, item?: string | null) => {
    const t = tutRef.current;
    if (!tutorial || !t || t.signal !== signal || (t.item && t.item !== item)) return;
    void tutorialEntry({ signal, item: item ?? null });
  };

  /** The info step's button: the next step, the next lesson, or the end. */
  const tutNext = async () => {
    const t = tutRef.current;
    if (!t?.next) return;
    setToasts(NO_TOASTS);
    const r = await tutorialEntry({ next: true });
    if (!r?.complete) return;
    setTutDone((d) => new Set(d).add(t.lesson));
    if (t.lesson + 1 < t.lessons.length) {
      tutLog.current = [];
      await loadLesson(t.lesson + 1, []).catch((e: unknown) => warn(failText(e)));
    } else onTutorialEnd?.(true);
  };

  /** Back to an earlier step of this lesson: the board as that step began
   *  (or further back, where the web's backTarget says). */
  const tutBack = (wanted: number) => {
    const t = tutRef.current;
    if (!t || wanted >= t.step || inFlight.current) return;
    const target = t.back[Math.max(0, wanted)] ?? 0;
    const at = tutStarts.current.get(target) ?? 0;
    void loadLesson(t.lesson, tutLog.current.slice(0, at)).catch((e: unknown) => warn(failText(e)));
  };

  /** Lesson `i` from the top (also the current one, to replay it). */
  const tutJump = (i: number) => {
    if (inFlight.current) return;
    tutStarts.current = new Map();
    tutRef.current = null;
    void loadLesson(i, []).catch((e: unknown) => warn(failText(e)));
  };

  /** Re-read the run's view from the server. `quiet` skips the notice on a
   *  network failure (the foreground resync). Never starts a new run itself:
   *  only a 409 that says the run is gone does, through `onConflict`. */
  const resync = async (quiet = false) => {
    const id = runId.current;
    if (!id || phaseRef.current !== 'ready' || finishingRef.current || banked.current) return;
    if (inFlight.current) return;
    if (tutorial) {
      await loadLesson(tutLesson.current, tutLog.current).catch((e: unknown) => quiet || warn(failText(e, { retry: 'pull' })));
      return;
    }
    clog('resync', id, 'seq', seq.current);
    try {
      // Predicted moves still on their way go first.
      await settled();
      const r = await combineRunApi.view(id, true);
      if (!alive.current || id !== runId.current || inFlight.current || !isSettled()) return;
      queued.current = null;
      setSelected(null);
      adoptView(r);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof CombineApiError && e.status === 409) return void onConflict(e);
      if (!quiet) warn(failText(e, { retry: 'pull' }));
    }
  };

  /** A 409 from the move or view endpoint: the server's run isn't the one
   *  on screen. */
  const onConflict = async (e: CombineApiError) => {
    const body = e.body ?? {};
    const id = runId.current;
    clog('409', body.error, 'seq', seq.current, 'expected', body.expected);
    if (pred.current) pred.current.pending.length = 0;
    if (body.engineVersionMismatch === true && id) {
      // The game was updated under this run: bank what the server last
      // stored, then start fresh on the new rules (T-0313).
      banked.current = true;
      const ok = await combineRunApi.finalizeLegacy(id).then(
        () => true,
        () => false,
      );
      if (!alive.current) return;
      if (ok) notify('Your game was banked: Combine got an update. Starting a fresh game on the new rules.');
      return void load();
    }
    if (body.error === 'run not active') {
      if (shown.current?.over || banked.current) return;
      warn('This game ended somewhere else. Picking up where the server is.');
      return void load();
    }
    // A seq that isn't next, or a race: take the server's view.
    if (!id) return;
    try {
      adoptView(await combineRunApi.view(id, true));
    } catch (err) {
      if (err instanceof CombineApiError && err.status === 409) return void onConflict(err);
      warn(failText(err, { retry: 'pull' }));
    }
  };

  // Back from the background: another device may have played, or a move
  // may have been lost with the connection. Re-read the view (T-0557).
  useEffect(() => {
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && last !== 'active') {
        clog('foreground');
        void resync(true);
      }
      last = next;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Pull to refresh (T-0558): re-read what the server holds, never a reset
   *  or a new run. On the result screen only the rank and best refresh. */
  const refresh = async () => {
    clog('pull to refresh');
    // A retry clears the alert; it comes back if this one fails too.
    setBanner(null);
    const p = phaseRef.current;
    if (p === 'loading') return;
    if (p === 'error' || p === 'played') return load();
    loadBest(themeRef.current);
    if (result || shown.current?.over) {
      if (result?.final.mode === 'daily' && result.final.daily) fetchRank(result.final.daily);
      return;
    }
    await resync();
  };

  useEffect(() => {
    // A new mode or theme is a new screen key; this runs once per screen.
    queueMicrotask(() => void load());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- moves ---------- */

  const moveWithRetry = async (action: Action): Promise<MoveResponse> => {
    if (tutorial) return tutorialMove(action);
    const predict = !!pred.current;
    const next = seq.current + 1;
    for (let attempt = 0; ; attempt++) {
      try {
        return await combineRunApi.move(runId.current!, next, action, predict);
      } catch (e) {
        // Dropped connection: send the same seq again. If the first one did
        // land, the server answers with that move's stored result.
        if (e instanceof CombineApiError && e.status === 0 && attempt < 2) {
          clog('move seq', next, 'retry', attempt + 1);
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        throw e;
      }
    }
  };

  /** A tutorial move: the step's rails decide on the server. Off the rails
   *  it's a noop and the coach card shakes (the web's nudge). */
  const tutorialMove = async (action: Action): Promise<MoveResponse> => {
    const lesson = tutLesson.current;
    const r = await combineRunApi.tutorial(lesson, [...tutLog.current, { action }]);
    if (lesson !== tutLesson.current) return { ...r, noop: true, events: [] };
    if (r.rejected) {
      setTutNudge((n) => n + 1);
      setSelected(null);
      return { ...r, noop: true, events: [] };
    }
    tutLog.current = [...tutLog.current, { action }];
    setTut(r.tutorial);
    return r;
  };

  /** Send now, or queue one drop behind the move in flight. False when the
   *  action was dropped (so a dragged tile can spring home). */
  const submit = (action: Action, opt?: Optimistic): boolean => {
    if (!runId.current || phaseRef.current !== 'ready' || finishingRef.current) return false;
    // Predicted: shown now, sent in the background (T-0647).
    const pr = pred.current;
    if (pr && !tutorial && !inFlight.current) {
      const r = pr.predict(action);
      if (r) {
        landPredicted(r, opt);
        void pump();
        return true;
      }
    }
    if (inFlight.current) {
      if (opt && !queued.current) {
        clog('queue', action.type, 'behind seq', seq.current + 1);
        queued.current = { action, opt };
        if (shown.current) show(optimistic(shown.current, opt));
        return true;
      }
      clog('refused', action.type, '(a move is in flight and one is queued)');
      return false;
    }
    flight.current = send(action, opt);
    return true;
  };

  /** "Nothing comes of that": a drop that makes nothing. */
  const showNope = (events: MoveResponse['events']) => {
    const nope = events.find((e) => e.type === 'nope');
    if (nope && nope.type === 'nope') {
      haptic('mistake');
      sfx('nope');
      setCellFx([nope.at], 'nope', 380);
      setFloat(nope.at, 'no recipe', 'nope', 900);
      say('Nothing comes of that.');
    }
  };

  /** A predicted move, shown as an answer from the server would be. */
  const landPredicted = (r: MoveResponse & { view: CombineView }, opt?: Optimistic) => {
    setToasts((x) => (x === NO_TOASTS ? x : NO_TOASTS));
    const prev = confirmed.current ?? r.view;
    if (r.noop) {
      show(prev);
      showNope(r.events);
      return;
    }
    confirmed.current = r.view;
    mergeItems(r.items);
    setAff(r.affordances);
    show(r.view);
    play(prev, r.view, r.events, opt, r.discoveries);
    if (r.view.over) queued.current = null;
  };

  /** Send the predicted moves to the server, in order, one at a time, and
   *  take in each answer. Keeps going after the board closes, so the run
   *  on the server has every move the player saw. */
  const pump = () => {
    if (pumping.current || !pred.current) return lastPump;
    const pr = pred.current;
    pumping.current = true;
    const id = runId.current!;
    const run = (async () => {
      try {
        for (;;) {
          if (pred.current !== pr || runId.current !== id) break;
          const p = pr.nextToSend();
          if (!p) break;
          let r: MoveResponse;
          try {
            r = await moveWithRetry(p.action);
          } catch (e) {
            pr.pending.length = 0;
            if (!alive.current || pred.current !== pr) break;
            haptic('mistake');
            if (e instanceof CombineApiError && e.status === 409) {
              await onConflict(e);
            } else {
              warn(failText(e, { lead: 'Your last moves didn’t happen.' }));
              later(1500, () => void resync(true));
            }
            break;
          }
          seq.current = r.seq;
          clog('answer seq', r.seq, r.noop ? 'noop' : '', r.events.map((e) => e.type).join(','));
          const res = pr.answer(r);
          if (!alive.current || pred.current !== pr) continue;
          mergeItems(r.items);
          const v = pr.current();
          mergeItems(v.items);
          const prev = shown.current ?? v.state;
          confirmed.current = v.state;
          setAff(v.affordances);
          show(waitingOpt.current ? optimistic(v.state, waitingOpt.current) : v.state);
          // As predicted: only what the server alone decides is new (the
          // deal shows in the tray, game over plays). Otherwise the
          // server's version of the move plays.
          if (res.ok) {
            if (res.extra.length) play(prev, v.state, res.extra);
          } else {
            play(prev, v.state, r.events, undefined, r.discoveries);
          }
          if (v.state.over) queued.current = null;
        }
      } finally {
        pumping.current = false;
        if (isSettled()) {
          const ws = settleWaiters.current;
          settleWaiters.current = [];
          ws.forEach((w) => w());
        } else if (pred.current === pr) void pump();
      }
    })();
    lastPump = run;
    return run;
  };

  const send = async (action: Action, opt?: Optimistic) => {
    setToasts((x) => (x === NO_TOASTS ? x : NO_TOASTS));
    inFlight.current = true;
    setPendingCell(opt ? opt.cell : null);
    if (opt && confirmed.current) show(optimistic(confirmed.current, opt));
    try {
      // Predicted moves before this one reach the server first.
      if (pred.current && !isSettled()) {
        waitingOpt.current = opt ?? null;
        await settled();
        waitingOpt.current = null;
      }
      clog('send seq', seq.current + 1, action.type);
      const r = await moveWithRetry(action);
      if (!alive.current) return;
      const prev = confirmed.current!;
      clog('answer seq', r.seq, r.noop ? 'noop' : '', r.replayed ? 'replayed' : '', r.events.map((e) => e.type).join(','));
      if (r.noop) {
        show(prev);
        showNope(r.events);
      } else {
        const pr = pred.current;
        if (pr) pr.adopt(r);
        const next = (pr ? pr.current().state : applyDiff(prev, r.diff)) as CombineView;
        confirmed.current = next;
        seq.current = r.seq;
        mergeItems(r.items);
        setAff(r.affordances);
        show(next);
        play(prev, next, r.events, opt, r.discoveries);
        if (r.hint) setHint(r.hint);
        if (next.over) queued.current = null;
      }
    } catch (e) {
      if (!alive.current) return;
      if (confirmed.current) show(confirmed.current);
      queued.current = null;
      inFlight.current = false;
      haptic('mistake');
      if (e instanceof CombineApiError && e.status === 409) {
        // Another device moved this run, it ended, or the engine changed.
        await onConflict(e);
      } else {
        warn(failText(e, { lead: 'That move didn’t happen.' }));
        // The move may still have landed: re-read the view once things settle.
        later(1500, () => void resync(true));
      }
    } finally {
      inFlight.current = false;
      waitingOpt.current = null;
      setPendingCell(null);
    }
    flushQueue();
  };

  const flushQueue = () => {
    const q = queued.current;
    queued.current = null;
    if (!q) return;
    if (finishingRef.current) return void (confirmed.current && show(confirmed.current));
    const v = confirmed.current;
    const ok =
      v &&
      !v.over &&
      !v.choosing &&
      (q.opt.source === 'hold' ? v.hold : v.tray)[q.opt.slot] === q.opt.tile &&
      (q.opt.place ? v.board[q.opt.cell] == null : v.board[q.opt.cell] != null);
    clog('flush queued', q.action.type, ok ? 'send' : 'drop (board changed)');
    if (ok) flight.current = send(q.action, q.opt);
    else if (v) show(v);
  };

  /** Effects patches, each cleared on its own timer unless a newer one replaced it. */
  const fxNext = () => (fxKey.current += 1);
  const setCellFx = (cells: readonly number[], fx: CellFx, ms: number) => {
    const key = fxNext();
    setFx((f) => {
      const next = { ...f.cells };
      for (const c of cells) next[c] = { fx, key };
      return { ...f, cells: next };
    });
    later(ms, () =>
      setFx((f) => {
        const next = { ...f.cells };
        for (const c of cells) if (next[c]?.key === key) delete next[c];
        return { ...f, cells: next };
      }),
    );
  };
  const setGhosts = (ghosts: Record<number, string>, ms: number) => {
    const key = fxNext();
    setFx((f) => {
      const next = { ...f.ghosts };
      for (const [c, id] of Object.entries(ghosts)) next[Number(c)] = { id, key };
      return { ...f, ghosts: next };
    });
    later(ms, () =>
      setFx((f) => {
        const next = { ...f.ghosts };
        for (const c of Object.keys(ghosts)) if (next[Number(c)]?.key === key) delete next[Number(c)];
        return { ...f, ghosts: next };
      }),
    );
  };
  const setFloat = (cell: number, text: string, tone: Fx['floats'][number]['tone'], ms: number) => {
    const key = fxNext();
    setFx((f) => ({ ...f, floats: { ...f.floats, [cell]: { text, tone, key } } }));
    later(ms, () =>
      setFx((f) => {
        if (f.floats[cell]?.key !== key) return f;
        const next = { ...f.floats };
        delete next[cell];
        return { ...f, floats: next };
      }),
    );
  };
  const setPill = (k: 'chain' | 'close', n: number, ms: number) => {
    setFx((f) => ({ ...f, [k]: n }));
    later(ms, () => setFx((f) => (f[k] === n ? { ...f, [k]: 0 } : f)));
  };

  /** Turn the server's events into effects, haptics and one announcement. */
  const play = (
    prev: CombineView,
    next: CombineView,
    events: RunEvent[],
    opt?: Optimistic,
    discoveries?: Record<string, { firstLifetime: boolean; fact: string | null }>,
  ) => {
    const said: string[] = [];
    // The web's toasts: the latest of each kind in this batch.
    const nextToasts: Toasts = { ...NO_TOASTS };
    // The web board's timeline: each combine fuses its ingredients
    // (FUSE_MS), then pops the output with its points (POP_MS); a ship
    // follows the pop. `t` is the cursor.
    let t = 0;
    let chain = 0;
    const tierOf = (id: string): Tier => itemsRef.current.get(id)?.tier ?? 'M';
    // Discovery precedes its combine in the engine's events.
    const discovered = new Set(events.flatMap((e) => (e.type === 'discovery' ? [e.out] : [])));
    // One headline per turn (T-0674): the biggest moment in it gets the
    // sound and the haptic, so a find that's also a list item that completes
    // the list plays the fanfare, not three effects on top of each other.
    const coreNew = next.manifest ? next.manifestFound.filter((id) => !prev.manifestFound.includes(id)) : [];
    const has = (type: RunEvent['type']) => events.some((e) => e.type === type);
    // This turn passed the player's best (T-0719): endless only, once a game.
    const best = bestRef.current;
    const beatBest =
      next.mode === 'endless' && !next.daily && best > 0 && !passedBest.current && prev.score <= best && next.score > best;
    if (beatBest) passedBest.current = true;
    const headline = has('core-complete')
      ? 'complete'
      : has('chapter-up')
        ? 'age'
        : beatBest
          ? 'best'
          : has('mission-done')
          ? 'mission'
          : coreNew.length
            ? 'tick'
            : has('bonus-found')
              ? 'star'
              : [...discovered].some((id) => discoveries?.[id]?.firstLifetime)
                ? 'unlock'
                : discovered.size
                  ? 'discover'
                  : null;
    // It lands with the first find's flash, else at once.
    let headAt: number | null = null;
    // Group consecutive combines into chains (mult rises within a chain).
    const groupOf = new Map<number, { start: number; end: number }>();
    {
      let g: { start: number; end: number } | null = null;
      events.forEach((e, i) => {
        if (e.type !== 'combine') return;
        if (g && e.mult > 1) g.end = i;
        else g = { start: i, end: i };
        groupOf.set(i, g);
      });
    }
    let trace: { steps: TraceStep[]; members: Set<number>; tier: Tier; mountAt: number } | null = null;
    // Every ingredient stays drawn from the start until its step fuses, so
    // a chain's later tiles don't vanish while the earlier steps play.
    {
      const hold: Record<number, string> = {};
      let at = 0;
      for (const e of events) {
        if (e.type === 'combine') {
          e.cells.forEach((c, i) => {
            if (e.inputs[i] && hold[c] == null && at > 0) hold[c] = e.inputs[i];
          });
          at += FUSE_MS + POP_MS;
        }
      }
      if (Object.keys(hold).length) setGhosts(hold, at);
    }
    const placed = events.find((e) => e.type === 'placed');
    if (placed) sfx('place');
    if (placed && placed.type === 'placed' && !events.some((e) => e.type === 'combine')) {
      setCellFx([placed.at], 'placed', 260);
      if (!opt) haptic('drop');
    }
    events.forEach((e, idx) => {
      switch (e.type) {
        case 'combine': {
          const fuseAt = t;
          const popAt = fuseAt + FUSE_MS;
          const n = chain;
          const ghosts: Record<number, string> = {};
          e.cells.forEach((c, i) => {
            if (e.inputs[i]) ghosts[c] = e.inputs[i];
          });
          // Phase 1: the ingredients pulse (drawn as ghosts: the server has
          // already consumed them).
          later(fuseAt, () => {
            setGhosts(ghosts, FUSE_MS);
            setCellFx(e.cells, 'fuse', FUSE_MS);
            if (e.mult > 1) setPill('chain', e.mult, FUSE_MS + POP_MS + 180);
            haptic(n === 0 && e.mult <= 1 ? 'made' : 'chain', n + 1);
            sfx('fuse', e.mult);
          });
          // Phase 2: the output pops with its points. It stays drawn through
          // the pop even if a later step (or a ship) moves it on.
          const close = (e as { close?: number }).close;
          later(popAt, () => {
            setGhosts({ [e.at]: e.out }, POP_MS);
            setCellFx([e.at], 'pop', POP_MS + 180);
            setFloat(e.at, `+${e.pts}`, 'pts', 900);
            if (close) {
              setPill('close', close, POP_MS + 180);
              sfx('discover');
            }
          });
          if (discovered.has(e.out)) {
            headAt ??= popAt + POP_MS;
            later(popAt + POP_MS, () => setCellFx([e.at], 'discover', DISCOVER_MS));
          }
          // The chain overlay: arcs from ingredients to output, every step
          // of the group drawn on one trace.
          const g = groupOf.get(idx)!;
          if (!trace || g.start === idx) trace = { steps: [], members: new Set(), tier: tierOf(e.out), mountAt: fuseAt };
          trace.steps.push({ from: [...e.cells], to: e.at, tier: tierOf(e.out), drawAt: fuseAt - trace.mountAt });
          for (const c of e.cells) trace.members.add(c);
          trace.members.add(e.at);
          trace.tier = tierOf(e.out);
          if (g.end === idx) {
            const solo = g.start === g.end;
            const arc = trace.steps.some((s) => s.from.some((c) => c !== s.to));
            if (!solo || arc) {
              const snap: Trace = { key: fxNext(), steps: trace.steps, members: [...trace.members], tier: trace.tier, solo };
              later(trace.mountAt, () => setFx((f) => ({ ...f, trace: snap })));
              later(popAt + POP_MS + CHAIN_FADE_MS, () => setFx((f) => (f.trace?.key === snap.key ? { ...f, trace: null } : f)));
            }
            trace = null;
          }
          said.push(`Made ${name(e.out)}, +${e.pts}${e.mult > 1 ? `, chain ×${e.mult}` : ''}`);
          chain += 1;
          t = popAt + POP_MS;
          break;
        }
        case 'discovery': {
          said.push(`New discovery: ${name(e.out)}`);
          const info = discoveries?.[e.out];
          // Its sound is the turn's headline (a first-ever find "unlocks", a run find "discovers").
          if (info) nextToasts.discovery = { out: e.out, recipe: e.recipe ?? [], firstLifetime: info.firstLifetime, fact: info.fact, recipeId: e.recipeId };
          break;
        }
        case 'shipped': {
          const at = t;
          later(at, () => {
            setGhosts({ [e.at]: e.out }, 480);
            setCellFx([e.at], 'ship', 480);
            setFloat(e.at, `shipped +${e.bonus}`, 'ship', 900);
            sfx('ship');
          });
          said.push(`${name(e.out)} shipped, +${e.bonus}`);
          t = at + SHIP_MS;
          break;
        }
        case 'crumble': {
          const ghosts: Record<number, string> = {};
          for (const c of e.cells) {
            const id = prev.board[c];
            if (id) ghosts[c] = id;
          }
          setGhosts(ghosts, 500);
          setCellFx(e.cells, 'crumble', 500);
          haptic('crumble');
          sfx('crumble');
          said.push(e.cells.length === 1 ? 'A tile crumbled' : `${e.cells.length} tiles crumbled`);
          break;
        }
        case 'hold-crumble':
          later(0, () => {
            haptic('crumble');
            sfx('crumble');
          });
          said.push('A held tile crumbled');
          break;
        case 'mission-done':
          said.push(`Mission done: ${missionLabel(e.mission, itemsRef.current)}`);
          // T-0722: a streak of two or more says so, with its bonus.
          if (e.mission.challenge) {
            // T-0724: the level's challenge beaten; the level up follows.
            said.push('Challenge beaten');
            nextToasts.notice = {
              kicker: 'Challenge beaten',
              title: cap(missionLabel(e.mission, itemsRef.current)),
              body: `${missionReward(e.mission)}${e.bonus ? ` · streak +${e.bonus}` : ''}, and the next level.`,
            };
            break;
          }
          nextToasts.notice = {
            kicker: (e.streak ?? 0) >= 2 ? `Mission done · ${e.streak}-mission streak` : 'Mission done',
            title: cap(missionLabel(e.mission, itemsRef.current)),
            body: `${missionReward(e.mission)}${e.bonus ? ` · streak +${e.bonus}` : ''}.${e.next ? ` Next: ${missionLabel(e.next, itemsRef.current)}.` : ''}`,
          };
          break;
        case 'mission-failed':
          later(0, () => {
            haptic('lifeLost');
            sfx('crumble');
          });
          said.push(`${e.mission.challenge ? 'Challenge' : 'Mission'} missed: a life lost, ${e.lives} left`);
          if (e.mission.challenge) {
            // T-0724: back to the usual three cards at this level.
            nextToasts.notice = {
              kicker: 'Challenge missed',
              title: cap(missionLabel(e.mission, itemsRef.current)),
              body: e.lives > 0 ? `Out of turns. ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left. Back to missions.` : 'Out of turns, and out of lives.',
            };
            break;
          }
          nextToasts.notice = {
            kicker: 'Mission missed',
            title: cap(missionLabel(e.mission, itemsRef.current)),
            body:
              e.lives > 0
                ? `Out of turns. ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left.${e.next ? ` New mission: ${missionLabel(e.next, itemsRef.current)}.` : ''}`
                : 'Out of turns, and out of lives.',
          };
          break;
        case 'chapter-up':
          said.push(next.missions ? `Level ${e.chapter + 1}` : `Chapter ${e.chapter + 1}`);
          // A missions level up opens the reward sheet instead (T-0720).
          if ((next.mode === 'endless' || next.mode === 'tutorial') && !next.daily && !next.levelReward?.length) {
            nextToasts.chapter = { chapter: e.chapter, levels: next.missions != null, grants: e.grants ?? {} };
          }
          break;
        case 'reward':
          said.push(`Took ${rewardTitle(e.reward)}`);
          break;
        case 'redraw':
          later(0, () => haptic('pick'));
          said.push(`New mission: ${missionLabel(e.next, itemsRef.current)}`);
          break;
        case 'challenge': {
          // T-0724: it lands after the level up's own moment.
          later(900, () => haptic('challenge'));
          const m = e.mission;
          said.push(`Challenge: ${missionLabel(m, itemsRef.current)}${m.turns != null ? ` in ${m.turns} turns` : ''}`);
          nextToasts.notice = {
            kicker: `Challenge · level ${next.chapter + 1}`,
            title: cap(missionLabel(m, itemsRef.current)),
            body: `${m.turns != null ? `${m.turns} turns. ` : ''}Beat it for +${m.reward.toLocaleString('en')} and the next level. Miss it and lose a life.`,
          };
          break;
        }
        case 'core-complete':
          said.push(`Core list found in ${e.turns} turns. Keep going for the bonus, or finish.`);
          nextToasts.notice = {
            title: `Daily complete in ${e.turns} turns`,
            body: 'Your turn count is locked in. Bonus items are just for the stars: keep going as long as you like, or tap End game in the ⋯ menu.',
          };
          break;
        case 'bonus-found':
          said.push(`Bonus found: ${name(e.out)}`);
          nextToasts.notice ??= { title: `Bonus: ${name(e.out)} ★`, body: 'Found a bonus item.' };
          break;
        case 'over':
          sfx('over');
          haptic('gameOver');
          said.push('Game over');
          break;
      }
    });
    if (beatBest) {
      said.push(`New best: past ${best.toLocaleString('en')}`);
      nextToasts.notice = {
        kicker: 'New best',
        title: `Past your best of ${best.toLocaleString('en')}`,
        body: 'Every point from here is a new record.',
      };
    }
    if (headline) {
      const step = next.manifest && next.manifest.length > 1 ? Math.round((4 * (next.manifestFound.length - 1)) / (next.manifest.length - 1)) : 0;
      const feel = HEADLINE_HAPTIC[headline];
      later(headAt ?? 0, () => {
        // A new best borrows the first-ever find's sound (T-0719).
        sfx(headline === 'best' ? 'unlock' : headline, step);
        haptic(feel);
      });
    }
    // Only a first-ever find gets the card, as on the web.
    if (nextToasts.discovery && !nextToasts.discovery.firstLifetime) nextToasts.discovery = null;
    if (nextToasts.chapter || nextToasts.discovery || nextToasts.notice) {
      setToasts(nextToasts);
      const d = nextToasts.discovery;
      const n = nextToasts.notice;
      if (d && !tutorial) later(4600, () => setToasts((x) => (x.discovery === d ? { ...x, discovery: null } : x)));
      if (n) later(5200, () => setToasts((x) => (x.notice === n ? { ...x, notice: null } : x)));
    }
    if (said.length) say(said.join('. ') + '.');
    else if (placed && placed.type === 'placed') AccessibilityInfo.announceForAccessibility(`Placed ${name(placed.tile)}`);
  };

  /* ---------- player intents ---------- */

  const busy = () => {
    const v = shown.current;
    // A level-up reward waits to be picked (T-0720): no play until it is.
    return !v || v.over || !!v.choosing || !!v.levelReward?.length || phase !== 'ready' || (v.mode === 'daily' && !startedAt);
  };

  /** Drop a tray or hold tile on a cell (drag or tap). */
  /** Drop a tray or hold tile on a cell (drag or tap). False when it
   *  wasn't taken, so the dragged tile goes home. */
  const dropTile = (source: TileSource, slot: number, cell: number): boolean => {
    const v = shown.current;
    if (!v || busy()) return false;
    const tile = (source === 'hold' ? v.hold : v.tray)[slot];
    if (!tile) return false;
    const place = v.board[cell] == null;
    setSelected(null);
    const ok = submit(
      place ? { type: 'place', slot, cell, source } : { type: 'drop-on', slot, cell, source },
      { source, slot, cell, tile, place },
    );
    if (ok) haptic('drop');
    return ok;
  };

  const toHold = (slot: number) => {
    const v = shown.current;
    if (!v || busy() || inFlight.current) return;
    if (!v.tray[slot] || !v.hold.some((h) => h == null)) return;
    haptic('drop');
    setSelected(null);
    submit({ type: 'hold', slot });
  };

  const tapSlot = (source: TileSource, slot: number) => {
    if (busy()) return;
    setHelperMode(null);
    setSelected((s) => {
      if (s && s.source === source && s.slot === slot) return null;
      haptic('pickup');
      return { source, slot };
    });
  };

  const tapCell = (cell: number) => {
    const v = shown.current;
    if (!v || busy()) return;
    const id = v.board[cell];
    // Redraw (T-0725) takes a mission card, not a tile: a board tap disarms it.
    if (helperMode === 'redraw') return setHelperMode(null);
    if (helperMode === 'clear') {
      if (id == null) return;
      setHelperMode(null);
      return submitIdle({ type: 'clear', cell });
    }
    if (helperMode === 'shore') {
      const c = v.crumb[cell];
      if (!id || !c || c.id !== id) return;
      setHelperMode(null);
      return submitIdle({ type: 'shore', cell });
    }
    if (helperMode === 'pluck') {
      if (id == null || !v.hold.some((h) => h == null)) return;
      setHelperMode(null);
      return submitIdle({ type: 'pluck-hold', cell });
    }
    if (helperMode === 'move') {
      if (moveFrom == null) {
        if (id == null) return setHelperMode(null);
        haptic('pickup');
        return setMoveFrom(cell);
      }
      if (moveFrom === cell) return setMoveFrom(null);
      const from = moveFrom;
      setHelperMode(null);
      setMoveFrom(null);
      haptic('drop');
      return submitIdle({ type: 'move', from, to: cell });
    }
    if (selected) return void dropTile(selected.source, selected.slot, cell);
    if (id != null && aff.promote.includes(cell)) submitIdle({ type: 'promote', cell });
  };

  /** Move helper by drag: the tile at `from` dropped on the empty cell `to` (the tap-tap path's action). */
  const moveDrop = (from: number, to: number) => {
    const v = shown.current;
    if (!v || helperMode !== 'move' || busy()) return;
    // Onto a tile too: the engine tries it as a drop on top, as tap-to-move does (T-0663).
    if (from === to || v.board[from] == null) return;
    setHelperMode(null);
    setMoveFrom(null);
    haptic('drop');
    submitIdle({ type: 'move', from, to });
  };

  /** Non-placement actions wait for the board to settle rather than queue. */
  const submitIdle = (action: Action) => {
    if (inFlight.current) return;
    void submit(action);
  };

  const helper = (which: 'hint' | 'swap' | 'undo' | 'wipe' | HelperMode) => {
    const v = shown.current;
    if (!v || busy()) return;
    setSelected(null);
    setMoveFrom(null);
    if (which === 'hint') return submitIdle({ type: 'hint' });
    if (which === 'swap') return submitIdle({ type: 'swap' });
    if (which === 'undo') return submitIdle({ type: 'undo' });
    if (which === 'wipe') {
      // The web's ConfirmDialog, as a native alert (D21; the browser's confirm in the web harness).
      const title = 'Wipe the board?';
      const body = 'Clears every tile on the board and in hold, and uses up all your helpers. Your score, level, discoveries and shelf stay. This can’t be undone.';
      if (Platform.OS === 'web') {
        if (globalThis.confirm?.(`${title}\n\n${body}`)) submitIdle({ type: 'wipe-board' });
        return;
      }
      Alert.alert(
        title,
        body,
        [
          { text: 'Keep playing', style: 'cancel' },
          { text: 'Wipe', style: 'destructive', onPress: () => submitIdle({ type: 'wipe-board' }) },
        ],
      );
      return;
    }
    setHelperMode((m) => (m === which ? null : which));
  };

  /** Pull from history: the Pull helper's pick (T-0596). The server judges it. */
  const pull = (item: string) => {
    setHelperMode(null);
    submitIdle({ type: 'pull', item });
  };

  /* ---------- detail card and collection (server-read, T-0557) ---------- */

  /** A board tile's own action from its long-press card (T-0628): the same
   *  move the armed helper sends, with the same checks as tapCell. Move
   *  arms Move with this tile already picked up. */
  const cellAction = (kind: CellActionKind, cell: number) => {
    const v = shown.current;
    if (!v || busy()) return;
    const id = v.board[cell];
    if (id == null) return;
    setSelected(null);
    setHelperMode(null);
    setMoveFrom(null);
    if (kind === 'clear') return v.clears > 0 ? submitIdle({ type: 'clear', cell }) : undefined;
    if (kind === 'shore') {
      const c = v.crumb[cell];
      return v.shore > 0 && c && c.id === id && !v.shored[cell] ? submitIdle({ type: 'shore', cell }) : undefined;
    }
    if (kind === 'pluck') {
      return v.pluck > 0 && v.hold.some((h) => h == null) ? submitIdle({ type: 'pluck-hold', cell }) : undefined;
    }
    if (kind === 'promote') return aff.promote.includes(cell) ? submitIdle({ type: 'promote', cell }) : undefined;
    if (v.mv > 0) {
      haptic('pickup');
      setHelperMode('move');
      setMoveFrom(cell);
    }
  };

  const openItem = (id: string) => {
    const rid = runId.current;
    if (!rid) return;
    haptic('pickup');
    setDetail({ id, data: null, error: false });
    if (tutorial) tutSignal('card-open', id);
    (tutorial
      ? combineRunApi.tutorial(tutLesson.current, tutLog.current, { item: id }).then((r) => {
          if (!r.detail) throw new Error('no detail');
          return { ...r.detail, items: { ...r.items, ...r.detail.items } };
        })
      : settled().then(() => combineRunApi.item(rid, id))
    ).then(
      (d) => {
        if (!alive.current) return;
        mergeItems(d.items);
        setDetail((cur) => (cur?.id === id ? { id, data: d, error: false } : cur));
      },
      () => alive.current && setDetail((cur) => (cur?.id === id ? { id, data: null, error: true } : cur)),
    );
  };

  const openBook = () => {
    const rid = runId.current;
    if (!rid) return;
    setBook({ data: null, error: false });
    if (tutorial) tutSignal('book-open');
    (tutorial
      ? combineRunApi.tutorial(tutLesson.current, tutLog.current, { book: true }).then((r) => {
          if (!r.book) throw new Error('no book');
          return r.book;
        })
      : settled().then(() => combineRunApi.book(rid))
    ).then(
      (b) => {
        if (!alive.current) return;
        mergeItems(b.items);
        setBook({ data: b, error: false });
      },
      () => alive.current && setBook({ data: null, error: true }),
    );
  };


  // A pick names the option, not its place (T-0664): before the server has
  // answered, the picker shows the phone's order, so wait for the server's
  // and send the same option's index in it.
  const choose = (i: number) => {
    const c = shown.current?.choosing;
    if (!c || isSettled()) return submitIdle({ type: 'choose', outputIndex: i });
    const key = optionKeys(c.options)[i];
    const id = pickerId(c);
    void settled().then(() => {
      const now = shown.current?.choosing;
      if (!alive.current || !now || pickerId(now) !== id) return;
      const at = optionKeys(now.options).indexOf(key);
      if (at >= 0) submitIdle({ type: 'choose', outputIndex: at });
    });
  };
  const cancelChoice = () => submitIdle({ type: 'cancel-choice' });
  /** Redraw: trade mission card `i` for a new one (T-0725). */
  const redraw = (i: number) => {
    setHelperMode(null);
    submitIdle({ type: 'redraw-mission', index: i });
  };
  /** Take level-up reward `i` (T-0720). */
  const pickReward = (i: number) => submitIdle({ type: 'pick-reward', index: i });

  const startDaily = async () => {
    if (!runId.current) return;
    try {
      const r = await combineRunApi.startDaily(runId.current);
      setStartedAt(r.startedAt ?? new Date().toISOString());
    } catch (e) {
      warn(failText(e, { lead: 'Couldn’t start the clock.' }));
    }
  };

  /* ---------- the end ---------- */

  const catalog = () => ({ theme: { name: themeName }, items: itemsRef.current });


  const fetchRank = (daily: string) => {
    const me = handle;
    if (!me) return;
    combineRunApi.leaderboard(daily, themeRef.current).then(
      (rows) => {
        const i = rows.findIndex((x) => x.handle === me);
        setResult((res) => res && { ...res, rank: i < 0 ? 'unranked' : { position: i + 1, total: rows.length } });
      },
      () => setResult((res) => res && { ...res, rank: 'error' }),
    );
  };

  /** Bank the run. `restart`: then start a fresh one in the same slot, with no result sheet (C43). */
  const finishRun = async (early: boolean, restart = false) => {
    const id = runId.current;
    if (!id || finishingRef.current) return;
    finishingRef.current = true;
    banked.current = true;
    setFinishing(true);
    // Let the move in flight land first (its answer moves the seq), and
    // drop any queued drop: the run is ending.
    queued.current = null;
    if (inFlight.current && flight.current) {
      clog('finish waits for the move in flight');
      await flight.current.catch(() => {});
    }
    try {
      // The server banks its own state: every predicted move goes first.
      if (pred.current) await settled();
      clog('finish', early ? 'early' : 'over', 'seq', seq.current);
      let r;
      try {
        r = await combineRunApi.finish(id, seq.current, early ? [{ type: 'finish' }] : []);
      } catch (e) {
        if (!(e instanceof CombineApiError && e.status === 409)) throw e;
        if (e.body?.engineVersionMismatch === true) {
          // Not over and on an old engine: bank the last stored state (T-0313).
          await combineRunApi.finalizeLegacy(id).catch(() => null);
          if (!alive.current) return;
          notify('Your game was banked: Combine got an update. Starting a fresh game on the new rules.');
          finishingRef.current = false;
          return void load();
        }
        // Our seq was behind: take the server's count and bank from there.
        adoptView(await combineRunApi.view(id, true));
        r = await combineRunApi.finish(id, seq.current, early ? [{ type: 'finish' }] : []);
      }
      pred.current = null;
      if (!alive.current) return;
      clog('finished', r.rescued ? `rescued (${r.rescued})` : r.alreadyEnded ? 'already ended' : 'banked', 'score', r.state.score);
      if (r.rescued === 'engine-version') notify('Your game was banked: Combine got an update.');
      const final = r.state;
      const key = bestKey(final.theme, final.mode, season.current);
      const before = Math.max(best, Number(deviceStore.get(key) ?? 0) || 0);
      const newBest = final.mode !== 'daily' && final.score > before;
      if (newBest) {
        deviceStore.set(key, String(final.score));
        setBest(final.score);
      }
      confirmed.current = final;
      if (restart) {
        finishingRef.current = false;
        return void load(true);
      }
      show({ ...(shown.current ?? final), ...final, over: true });
      const isDaily = final.mode === 'daily' && !!final.daily;
      if (isDaily) {
        const summary = dailySummary(final.daily!, final, catalog());
        deviceStore.set(dailyRecordKey(final.daily!), JSON.stringify(summary));
      }
      // A missions game that went further opens more head starts (T-0723).
      if (final.missions && final.mode === 'endless') {
        const reached = final.chapter + 1;
        void signedIn.current.then((yes) => yes && alive.current && setBestLevel((b) => Math.max(b, reached)));
      }
      setResult({
        final,
        best: Math.max(before, final.score),
        newBest,
        durationMs: r.durationMs ?? null,
        rank: isDaily ? (handle ? 'loading' : null) : null,
        handle: !!handle,
      });
      if (isDaily && handle) fetchRank(final.daily!);
      combineRunApi.book(id).then(
        (b) => alive.current && setResult((res) => res && { ...res, discovered: b.discovered }),
        () => {},
      );
    } catch (e) {
      clog('finish failed', e instanceof CombineApiError ? e.status : String(e));
      // Let the player try again (End run, or the Results button).
      banked.current = false;
      warn(failText(e, { lead: 'Couldn’t bank your score.' }));
    } finally {
      finishingRef.current = false;
      if (alive.current) setFinishing(false);
    }
  };

  // The "now playing" bar above the tabs (T-0552): the run carries on on
  // the server when the player closes the board, so remind them of it.
  const nowScore = view && !view.over ? (view.mode === 'daily' ? view.coreTurns ?? view.moves : view.score) : null;
  useEffect(() => {
    const id = runId.current;
    if (!id || tutorial) return;
    if (nowScore == null || phase !== 'ready') return;
    setNowPlaying({
      game: 'combine',
      id,
      title: mode === 'daily' ? 'Combine · Daily' : `Combine · ${themeName}`,
      detail: mode === 'daily' ? `${nowScore} turn${nowScore === 1 ? '' : 's'}` : `${nowScore.toLocaleString('en')} pts`,
      href: { pathname: '/combine', params: mode === 'daily' ? { mode } : { mode, theme } },
      ...(mode === 'daily' ? { expiresAt: nextLocalMidnight() } : {}),
    });
  }, [nowScore, phase, mode, theme, themeName, tutorial]);
  useEffect(() => {
    if (result && runId.current) clearNowPlaying('combine', runId.current);
  }, [result]);

  // The run ended on a move (or ended before it was banked, if the app
  // closed mid-finish): bank it.
  const over = phase === 'ready' && !!view?.over;
  useEffect(() => {
    if (!over || banked.current || result) return;
    queueMicrotask(() => void finishRun(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);

  const share = async () => {
    const payload = result
      ? result.final.mode === 'daily' && result.final.daily
        ? dailyShare(dailySummary(result.final.daily, result.final, catalog()))
        : endlessShareText(result.final, catalog())
      : played
        ? dailyShare(played)
        : null;
    if (!payload) return;
    try {
      await Share.share({ title: payload.title, message: `${payload.text}\n${payload.url}` });
    } catch {
      // Dismissed, or no share sheet (web without navigator.share).
    }
  };

  return {
    tutorial: tutorial
      ? {
          step: tut,
          nudge: tutNudge,
          done: tutDone,
          signal: tutSignal,
          next: () => void tutNext(),
          back: tutBack,
          jump: tutJump,
          exit: () => onTutorialEnd?.(false),
        }
      : null,
    day,
    theme,
    best,
    banner,
    dismissBanner: () => setBanner(null),
    detail,
    openItem,
    cellAction,
    closeItem: () => setDetail(null),
    /** The card's Evidence view for one item (T-0762); none in the tutorial. */
    loadEvidence: tutorial
      ? null
      : (id: string) => {
          const rid = runId.current;
          if (!rid) return Promise.reject(new Error('no run'));
          return settled()
            .then(() => combineRunApi.evidence(rid, id))
            .then((e) => {
              if (alive.current) mergeItems(e.items);
              return e;
            });
        },
    book,
    openBook,
    closeBook: () => setBook(null),
    refresh,
    resync: () => resync(),
    phase,
    error,
    view,
    items,
    aff,
    startedAt,
    pendingCell,
    selected,
    setSelected,
    helperMode,
    setHelperMode,
    moveFrom,
    fx,
    hint,
    dismissHint: () => setHint(null),
    toasts,
    dismissToast: (k: keyof Toasts) => setToasts((x) => ({ ...x, [k]: null })),
    result,
    played,
    dailyRecord,
    finishing,
    handle,
    themeName,
    canDrag: () => !busy(),
    dropTile,
    toHold,
    tapSlot,
    tapCell,
    /** The score season device bests are kept under (0 until a run starts). */
    season: seasonNo,
    moveDrop,
    helper,
    pull,
    choose,
    cancelChoice,
    pickReward,
    redraw,
    startDaily,
    endRun: () => void finishRun(true),
    /** Bank a run that ended but didn't bank (a failed finish). */
    bank: () => void finishRun(false),
    playAgain: () => void load(true),
    /** Head starts on offer (T-0723): levels above 1 the player may begin at. */
    headStarts: mode === 'endless' ? startLevels(bestLevel).filter((l) => l > 1) : [],
    /** A new game from a level reached (T-0723). */
    playFrom: (level: number) => void load(true, level),
    /** Restart: a scored run is banked first (C43), an empty one just replaced. */
    restartRun: () => void (view && !view.over && view.score > 0 ? finishRun(true, true) : load(true)),
    retry: () => void load(),
    share,
  };
}

export type CombineRun = ReturnType<typeof useCombineRun>;

/** The last board's move sender (T-0647): a board that reopens waits for
 *  it, so its first read of the run has every move the player made. */
let lastPump: Promise<void> = Promise.resolve();

/** The view with one tile lifted from its slot and, for a place, set down. */
function optimistic(v: CombineView, o: Optimistic): CombineView {
  const tray = v.tray.slice();
  const hold = v.hold.slice();
  if (o.source === 'hold') hold[o.slot] = null;
  else tray[o.slot] = null;
  if (!o.place) return { ...v, tray, hold };
  const board = v.board.slice();
  board[o.cell] = o.tile;
  return { ...v, tray, hold, board };
}

function nextLocalMidnight(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

function dailyRecordKey(day: string) {
  return `combine:daily:${day}`;
}

/** Today's finished daily on this device, if any (Play reads it too). */
export function readDailyRecord(day: string): DailyShareSummary | null {
  try {
    const raw = deviceStore.get(dailyRecordKey(day));
    return raw ? (JSON.parse(raw) as DailyShareSummary) : null;
  } catch {
    return null;
  }
}

function loadError(e: unknown): string {
  if (e instanceof CombineApiError) {
    if (e.status === 404) {
      console.warn('[combine] the move endpoint answered 404: it is dev-gated; set DEV_LOGIN_KEY in apps/app/.env.local and restart Metro.');
      return 'Combine isn’t available on this server yet.';
    }
    if (e.body?.reason === 'empty_manifest') return 'Today’s daily isn’t ready yet.';
    if (e.body?.error === 'day_not_open') return 'That day’s daily is closed.';
  }
  return failText(e, { lead: 'Couldn’t start the game.' });
}
