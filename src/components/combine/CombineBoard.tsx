"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  hasHelperMove,
  hasOrganicFinishingMove,
  hasHistory,
  newGame,
  reduce,
  canWipe,
} from "@/combine/engine";
import type { Action, Event, GameState } from "@/combine/engine";
import { runStateDiverged } from "@/combine/state-compare";
import { matchOn } from "@/combine/match";
import { findHint as pureFindHint, type HintResult } from "@/combine/hint";
import { ensureContext, suspend as suspendAudio, hasContext } from "@/combine/audio/core";
import { fadeOutMusic, startMusic } from "@/combine/audio/music";
import { fx as playFx } from "@/combine/audio/sfx";
import { dailySeed, freshEndlessSeed } from "@/combine/rng";
import { useRouter } from "next/navigation";
import { dailyForDay, localDayKey, type DailyDayInfo } from "@made-of/core/combine/daily-window";
import { hydrateBundle, type SerialisedBundle } from "@/combine/serialise";
import {
  hydrateGame,
  loadBest,
  loadSeenAges,
  saveSeenAges,
  loadDailyDone,
  loadGame,
  loadLastMode,
  loadSound,
  saveBest,
  saveDailyDone,
  saveGame,
  clearDailySave,
  saveSound,
  loadNewUnlocks,
  addNewUnlocks,
  clearNewUnlock,
  type DailyResult,
  type MusicTrack,
  type SfxPack,
} from "@/combine/storage";
import { useCollection } from "@/combine/useCollection";
import { useCombineRun, type ReconcileEvent } from "@/combine/useCombineRun";
import { useReactions } from "@/combine/useReactions";
import {
  LESSONS,
  type TutorialPos,
  type TutorialSignal,
  advanceStep,
  backTarget,
  currentStep,
  hasSeenTutorialLocal,
  lessonState,
  markTutorialSeenLocal,
  signalStep,
  tutorialAllows,
} from "@/combine/tutorial";
import { tutorialBundle } from "@/combine/tutorial-bundle";
import { TutorialOverlay } from "@/components/combine/TutorialOverlay";
import { shareText } from "@/combine/share";
import {
  dailyShare,
  dailyShareText,
  dailyTurns,
  endlessShareText,
  fastShareText,
  resolveItemName,
} from "@made-of/core/combine/share";
import type { ThemeBundle } from "@/combine/types";
import type { Mode, ThemeKey } from "@made-of/core/combine/types";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ResponsiveSheet } from "@/components/common/ResponsiveSheet";
import { ButtonGroup } from "@/components/common/ButtonGroup";
import { HowToPlay } from "@/components/common/HowToPlay";
import { combineHowToPlay } from "@/components/combine/board-parts/howToPlay";
import { CombineDebugPanel } from "@/components/combine/CombineDebugPanel";
import {
  computeMastery,
  computePreview,
  type ChainTrace,
  type Fx,
  type MasteryInfo,
} from "@/components/combine/board-parts/types";
import { vibrate } from "@/components/combine/board-parts/util";
import { ManifestGrid } from "@/components/combine/board-parts/ManifestGrid";
import { NextDailyCountdown } from "@/components/combine/board-parts/NextDailyCountdown";
import {
  OnboardingDemo,
} from "@/components/combine/board-parts/onboarding";
import {
  AgePromoToast,
  ChapterToast,
  DailyNoticeToast,
  DiscoveryToast,
  HintToast,
  ToastStack,
} from "@/components/combine/board-parts/toasts";
import { cap } from "@made-of/core/taxonomy";
import { HistorySheet } from "@/components/combine/board-parts/overlays/HistorySheet";
import {
  FeedbackSheet,
  type FeedbackPrefill,
} from "@/components/common/FeedbackSheet";
import { JourneySheet } from "@/components/combine/board-parts/overlays/JourneySheet";
import { ChoicePicker } from "@/components/combine/board-parts/overlays/ChoicePicker";
import { CollectionBook } from "@/components/combine/board-parts/overlays/CollectionBook";
import { DetailCard } from "@/components/combine/board-parts/overlays/DetailCard";
import { ShoredTileSheet } from "@/components/combine/board-parts/overlays/ShoredTileSheet";
import { StaleDailyPromptSheet } from "@/components/combine/board-parts/overlays/StaleDailyPromptSheet";
import { GameOverCard } from "@/components/combine/board-parts/overlays/GameOverCard";
import { DebugPanel } from "@/components/combine/board-parts/overlays/DebugPanel";

import { SoundMenu } from "@/components/combine/board-parts/overlays/SoundMenu";
import { ModeThemePicker } from "@/components/combine/board-parts/overlays/ModeThemePicker";
import {
  ModeIntro,
  markModeIntroSeen,
  modeIntroSeen,
} from "@/components/combine/board-parts/overlays/ModeIntro";
import { ChapterBar } from "@/components/combine/board-parts/board/ChapterBar";
import { missionLabel, missionReward } from "@/combine/missions";
import { HistoryRow } from "@/components/combine/board-parts/board/HistoryRow";
import { Board } from "@/components/combine/board-parts/board/Board";
import { ReachableColumn } from "@/components/combine/board-parts/board/ReachableColumn";
import { RecipesButton } from "@/components/combine/board-parts/board/RecipesButton";
import { reachableNow } from "@/combine/progression";
import { BoardErrorBoundary } from "@/components/combine/board-parts/board/BoardErrorBoundary";
import { BoardPlaceholder } from "@/components/combine/board-parts/board/BoardPlaceholder";
import { DragGhost } from "@/components/combine/board-parts/board/DragGhost";
import { Hold } from "@/components/combine/board-parts/board/Hold";
import { TipLine } from "@/components/combine/board-parts/board/TipLine";
import { track } from "@/lib/analytics/track";
import { useDailyPending } from "@/components/combine/useDailyPending";
import { TopBar } from "@/components/combine/board-parts/board/TopBar";
import { Tray } from "@/components/combine/board-parts/board/Tray";

const DEBUG_TOOLS_KEY = "madeof:cbdebugtools";

interface Props {
  /** Endless/classic bundles keyed by theme code. Server ships only the
   *  bundles needed for the active render — usually the active theme plus
   *  the daily host (which may be the same). */
  bundles: Record<string, SerialisedBundle>;
  /** Fast-mode bundles (2-part recipes only, single band). Served alongside
   *  classic bundles so the same CombineBoard can swap modes without a
   *  round-trip. Fast runs are score-only — no collection unlocks. */
  fastBundles: Record<string, SerialisedBundle>;
  /** Daily-mode bundles. A theme without a dailyConfig serialises a bundle
   *  identical to its endless one; a theme with a config gets a bundle with
   *  capped ages, scaled ageNeed, and a guest-ingredient pool. */
  dailyBundles: Record<string, SerialisedBundle>;
  /** Today's daily discovery target, resolved from the day's payload.
   *  Null if no daily is scheduled or the row predates the target-list
   *  feature — in either case the engine falls back to the legacy
   *  age-progression end. */
  dailyTarget?: number | null;
  /** Every daily that is "today" somewhere right now, by day key
   *  (T-0436). The board picks the device's local date. Each entry carries
   *  the payload seed (compared against a save's `initialSeed` so an admin
   *  reset drops a stale save), the find list, bonus row and dealer
   *  partner-bias. A day with an empty find list (T-0329) soft-blocks
   *  Daily; a day missing from the map means the page is older than the
   *  player's day, and the board refreshes once. */
  dailies?: Record<string, DailyDayInfo>;
  /** The server's UTC day key: the board's day until it mounts and reads
   *  the device's local date. */
  serverDay: string;
  /** Feature flag — when false, hide every daily entry point (deep-link
   *  resolution, auto-open on first visit, theme-menu Daily option).
   *  Server-side gate runs `env flag OR isAdmin()` before passing. */
  dailyEnabled?: boolean;
  /** Server-provided admin flag. Only mounts the debug panel entry point.
   *  The reducer trusts the flag UI-side; real security is at the admin
   *  session check that produced this. */
  admin?: boolean;
  /** Is the current visitor signed in? Gates "suggest recipe" in the
   *  feedback sheet; the server still enforces, this just shapes the UI. */
  signedIn?: boolean;
  /** Active theme code — comes from ?t= on /combine. Defaults to the
   *  historical "everything" theme when unset. CombineBoard renders one
   *  theme at a time; switching themes reloads the page. */
  activeTheme?: string;
  /** Initial mode — comes from ?m= on /combine. Only "fast" is honoured;
   *  other values are ignored and the normal resume logic runs. Lets a
   *  theme-switch nav land directly in the right mode. */
  initialMode?: Mode;
  /** True when ?t= was present and resolved to a published theme. Signals
   *  that the player explicitly asked for this theme (via the theme-menu
   *  reload), so the mount-time resume logic must honour it and not
   *  hijack the board into a stale lastMode="daily"/"fast" slot. */
  themeFromUrl?: boolean;
  /** Theme hosting today's daily puzzle. May differ from `activeTheme` —
   *  daily is always the admin-configured host regardless of what the
   *  player picked for endless/fast. Defaults to "everything" so legacy
   *  behaviour is preserved when unset. */
  dailyHostTheme?: string;
  /** Themes available to the player in the mode+theme picker. Only
   *  published themes with at least one member are included. */
  publishedThemes?: Array<{
    code: string;
    label: string;
    description: string | null;
    pictogram: string | null;
    collectionVersion: number;
  }>;
  /** Server-read `authUser.hasSeenCombineTutorial` for signed-in users.
   *  When false, the Combine landing shows a dismissible "Try the
   *  tutorial" nudge; when true, the nudge is suppressed. Anon users get
   *  a localStorage fallback (`madeof:cbtut`). */
  userHasSeenTutorial?: boolean;
  /** Current signed-in user's handle, if any. Used by the GameOverCard
   *  on completed daily runs to look up the player's rank on today's
   *  leaderboard. Null for anon players. */
  currentUserHandle?: string | null;
  /** T-0228 — server-side hint about whether this viewer has any active
   *  saved Combine run. Signed-in viewers get `true`/`false`; guests get
   *  `null` (unknown). When unknown or true, CombineBoard shows a shimmer
   *  skeleton on first paint so there's no empty-board flash before the
   *  resume effect loads a save. When `false`, we skip straight to the
   *  fresh starter state. */
  hasActiveRunHint?: boolean | null;
}

// Shared empty set for the DetailCard's `madeSignatures` prop so the common
// "no signatures recorded yet" case keeps a stable reference.
const EMPTY_SIG_SET: ReadonlySet<string> = new Set();

// T-0217 Slice 1b: shape returned by GET /api/me/combine/theme-completion.
// Kept inline — one consumer (this file), one producer (route handler).
interface ThemeCompletionRow {
  themeCode: string;
  completedVersion: number;
  completedAt: string;
  itemCount: number;
}

/** The top-level client component that owns engine state. */
export function CombineBoard({
  bundles: serialised,
  fastBundles: fastSerialised,
  dailyBundles: dailySerialised,
  dailyTarget = null,
  dailies = {},
  serverDay,
  dailyEnabled = true,
  admin = false,
  signedIn = false,
  activeTheme = "everything",
  initialMode,
  themeFromUrl = false,
  dailyHostTheme = "everything",
  publishedThemes = [],
  userHasSeenTutorial = false,
  currentUserHandle = null,
  hasActiveRunHint = null,
}: Props) {
  // Local-midnight dailies (T-0436): the board's daily is the device's
  // local date. The server can't know it, so render with its UTC key until
  // mount, then follow the local date (checked each minute so a tab left
  // open over midnight moves on). Effects and callbacks that start or
  // resume a daily read `localDayKey()` directly.
  const [dailyDay, setDailyDay] = useState(serverDay);
  useEffect(() => {
    const tick = () => setDailyDay(localDayKey());
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);
  const curDaily = dailyForDay(dailies, dailyDay);
  const dailyManifestEmpty = curDaily.empty || curDaily.missing;
  // The page only carries days that were open when it was rendered. If the
  // local day isn't among them (tab left open past midnight), fetch fresh
  // page data once per day.
  const router = useRouter();
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!dailyEnabled || !curDaily.missing || dailyDay === serverDay) return;
    if (refreshedFor.current === dailyDay) return;
    refreshedFor.current = dailyDay;
    router.refresh();
  }, [dailyEnabled, curDaily.missing, dailyDay, serverDay, router]);
  const bundles = useMemo<Record<ThemeKey, ThemeBundle>>(() => {
    const out: Record<ThemeKey, ThemeBundle> = {};
    for (const [code, s] of Object.entries(serialised)) out[code] = hydrateBundle(s);
    return out;
  }, [serialised]);
  const fastBundles = useMemo<Record<ThemeKey, ThemeBundle>>(() => {
    const out: Record<ThemeKey, ThemeBundle> = {};
    for (const [code, s] of Object.entries(fastSerialised)) out[code] = hydrateBundle(s);
    return out;
  }, [fastSerialised]);
  const dailyBundles = useMemo<Record<ThemeKey, ThemeBundle>>(() => {
    const out: Record<ThemeKey, ThemeBundle> = {};
    for (const [code, s] of Object.entries(dailySerialised)) out[code] = hydrateBundle(s);
    return out;
  }, [dailySerialised]);
  /** Bundle a game should run against given its target theme/mode/daily key.
   *  Centralises the three-way pick so all call sites stay in sync. */
  const pickBundle = useCallback(
    (theme: ThemeKey, mode: Mode, daily: string | null): ThemeBundle => {
      if (mode === "fast") return fastBundles[theme];
      // The tutorial runs on its own fixed bundle (T-0400).
      if (mode === "tutorial") return tutorialBundle();
      if (daily) return dailyBundles[theme];
      return bundles[theme];
    },
    [bundles, fastBundles, dailyBundles],
  );
  // The initial render must be deterministic across SSR and the first
  // client paint — read nothing that depends on window/localStorage here.
  // A deterministic 6×6 seed=42 game is used as the hydration target;
  // after mount we may replace it with a saved game or kick off a daily,
  // both of which happen in an effect below.
  const initial = useMemo(
    () => newGame(activeTheme, bundles[activeTheme], { seed: 42, size: 6 }).state,
    [activeTheme, bundles],
  );

  const [state, setState] = useState<GameState>(initial);
  // T-0228: while `loaded=false` we overlay a shimmer skeleton over the
  // board + trays so the mount-time resume doesn't visibly swap a
  // populated save into an empty placeholder board. Starts `true` only
  // when the server has told us (confidently) that there's no save to
  // restore — otherwise we show shimmer until the resume effect flips
  // it. The initial value is derived from a prop so SSR + first client
  // render agree (no hydration mismatch).
  const [loaded, setLoaded] = useState<boolean>(hasActiveRunHint === false);
  // Active bundle follows mode + daily flag: fast uses the 2-part projection,
  // daily uses the (potentially capped) dailyBundles, endless uses the full
  // bundle. Daily and endless may be identical if the theme has no dailyConfig.
  const bundle = pickBundle(state.theme, state.mode, state.daily);
  // Collection is partitioned by scope: endless (both endless themes share
  // one bucket) vs. daily (its own bucket so daily puzzles are a fair start,
  // not fed by endless grinding). See useCollection for the full contract.
  const collectionScope = state.daily ? "daily" : "endless";
  const {
    collection,
    signatures: collectionSignatures,
    authed: collectionAuthed,
    isPending: collectionPending,
    record: recordDiscoveries,
  } = useCollection(collectionScope);
  // Server-authoritative run lifecycle. The local reducer + localStorage
  // still own transient UI state (best scores, tutorial flag); this hook
  // owns the authoritative run record and scoring path.
  const run = useCombineRun();
  // Per-theme best scores + today's daily result. Loaded in an effect so
  // SSR/hydration stay deterministic. Fast mode keeps its own best record
  // so the two score curves don't contaminate each other.
  const [best, setBest] = useState<Record<ThemeKey, number>>({ [activeTheme]: 0 });
  const [fastBest, setFastBest] = useState<Record<ThemeKey, number>>({ [activeTheme]: 0 });
  const [dailyDone, setDailyDone] = useState<DailyResult | null>(null);
  // T-0217 Slice 1b: theme-completion rows per user. Fetched once for
  // signed-in viewers; signed-out viewers never hit the endpoint (it
  // returns 401 and completions don't persist for them anyway).
  const [themeCompletions, setThemeCompletions] = useState<
    ReadonlyArray<ThemeCompletionRow>
  >([]);
  useEffect(() => {
    if (!collectionAuthed) {
      setThemeCompletions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me/combine/theme-completion", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const j = (await res.json()) as { completions?: ThemeCompletionRow[] };
        if (cancelled) return;
        setThemeCompletions(Array.isArray(j.completions) ? j.completions : []);
      } catch {
        // swallow — completion UI is best-effort and the server reconciles
        // on POST
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [collectionAuthed]);
  // Pick the newest row for the active theme (the GET endpoint returns
  // oldest-first, so a reduce on createdAt max keeps re-completions honest).
  const currentThemeCompletion = useMemo<ThemeCompletionRow | null>(() => {
    let best: ThemeCompletionRow | null = null;
    for (const row of themeCompletions) {
      if (row.themeCode !== state.theme) continue;
      if (!best || row.completedVersion > best.completedVersion) best = row;
    }
    return best;
  }, [themeCompletions, state.theme]);
  // T-0217 slice 3: codes the user has completed AT the current theme
  // collection_version. Drives the ✓ chip in ModeThemePicker. Picks the
  // newest completion row per theme and compares to the picker's version.
  const completedThemeCodes = useMemo<ReadonlySet<string>>(() => {
    if (!collectionAuthed) return new Set<string>();
    const newestByTheme = new Map<string, number>();
    for (const row of themeCompletions) {
      const prev = newestByTheme.get(row.themeCode);
      if (prev == null || row.completedVersion > prev) {
        newestByTheme.set(row.themeCode, row.completedVersion);
      }
    }
    const out = new Set<string>();
    for (const t of publishedThemes) {
      const seen = newestByTheme.get(t.code);
      if (seen != null && seen === t.collectionVersion) out.add(t.code);
    }
    return out;
  }, [collectionAuthed, themeCompletions, publishedThemes]);
  // When a theme's numAges has grown since the player last saw it, surface
  // a one-time banner with the new age's label. Keyed by theme → label.
  const [newAgeBanner, setNewAgeBanner] = useState<Partial<Record<ThemeKey, string>>>({});


  // On mount: load best scores + today's daily result, and resume the
  // endless save if any (daily resume lives on the user's explicit tap
  // of the Daily button in ThemeMenu).
  //
  // When server runs are on, we wait for `run.ready` before deciding —
  // if the server has an active run for this slot, it wins over the
  // local path. When the flag is off, `run.ready` flips true with no
  // server context and we fall through to the localStorage flow.
  // In-app "daily not played" nudge (T-0428).
  const dailyPendingLocal = useDailyPending();
  const didResume = useRef(false);
  // Flips with didResume so effects that wait on the resume re-run
  // (T-0462: the server-slot effect).
  const [resumeDone, setResumeDone] = useState(false);
  useEffect(() => {
    if (didResume.current) return;
    if (!run.ready) return;
    didResume.current = true;
    setResumeDone(true);
    // T-0228: flip the skeleton off once the resume path has decided on a
    // state. Batched with any setState() call below so the real tiles
    // appear in the same React commit as the skeleton leaves — no extra
    // frame of the empty placeholder.
    setLoaded(true);
    setBest({ [activeTheme]: loadBest(activeTheme) });
    setFastBest({ [activeTheme]: loadBest(activeTheme, "fast") });
    const localDay = localDayKey();
    const localDaily = dailyForDay(dailies, localDay);
    const localDailyBlocked = localDaily.empty || localDaily.missing;
    setDailyDone(loadDailyDone(localDay));
    // Age-promotion banner: compare each theme's live numAges to what we
    // last showed on this device. On first ever visit (seen=0), skip —
    // the banner is for the moment *after* the player has already played
    // through N ages, not an unsolicited onboarding popup.
    const banners: Partial<Record<ThemeKey, string>> = {};
    for (const theme of Object.keys(bundles) as ThemeKey[]) {
      const b = bundles[theme];
      const curr = b.theme.ages.length;
      const seen = loadSeenAges(theme);
      if (seen > 0 && curr > seen) {
        banners[theme] = b.theme.ages[curr - 1] ?? String(curr);
      }
      // Prime seen on first visit so we don't banner later.
      if (seen === 0) saveSeenAges(theme, curr);
    }
    if (Object.keys(banners).length) setNewAgeBanner(banners);
    // Deep link: ?d=<dayKey> on /combine starts today's daily. Yesterday's
    // keys fall through to the regular endless resume (today's daily will
    // still be a tap away from the theme menu).
    // Gated by `dailyEnabled`: when the feature flag is off for this
    // viewer, we skip the deep-link resolution and fall through to the
    // endless path — shared daily share URLs just land on endless.
    const sp =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    // ?m=daily (T-0427, reminder emails and the in-app dot) means "today's
    // daily", the same as ?d=<today>.
    const deepLinkDay = sp?.get("d") ?? (initialMode === "daily" ? localDay : null);
    if (initialMode === "daily") {
      const src = sp?.get("src");
      track({
        name: "combine_daily_deeplink",
        properties: { src: src === "email" || src === "push" || src === "inapp" ? src : "other" },
      });
    }
    // Empty-manifest daily (T-0329): skip the deep-link daily branch and
    // fall through to the endless resume path so the player isn't dropped
    // into an unwinnable run from a shared ?d= URL.
    const deepLinkSaved =
      dailyEnabled && !localDailyBlocked && deepLinkDay && deepLinkDay === localDay
        ? loadGame(dailyBundles[dailyHostTheme], { daily: deepLinkDay, expectedSeed: localDaily.seed })
        : null;
    // Finished today and no review save left: don't mint a replay (same
    // rule as startDaily); fall through to the normal resume path.
    const deepLinkDone = !admin && deepLinkDay ? loadDailyDone(deepLinkDay) : null;
    if (
      dailyEnabled &&
      !localDailyBlocked &&
      deepLinkDay &&
      deepLinkDay === localDay &&
      (deepLinkSaved || !deepLinkDone)
    ) {
      const day = deepLinkDay;
      const dailyBundle = dailyBundles[dailyHostTheme];
      const saved = deepLinkSaved;
      setState(
        saved
          ? hydrateGame(saved)
          : newGame(dailyHostTheme, dailyBundle, {
              daily: day,
              size: 6,
              seed: dailySeed(day),
              manifest: localDaily.manifest,
              manifestPartnerBias: localDaily.partnerBias,
              bonus: localDaily.bonus,
            }).state,
      );
      return;
    }
    // Resume priority on plain /combine:
    //   1. If ?m=fast was set in the URL, prefer a fast run (resume save
    //      if any, else start fresh). Lets theme-switch nav land in fast.
    //   2. If ?t= resolved to a published theme (themeFromUrl), the player
    //      explicitly picked that theme in endless via the theme menu —
    //      resume its endless save or start fresh. Must beat the lastMode
    //      checks below so a stale daily/fast pointer can't hijack the
    //      user's selection.
    //   3. `lastMode` pointer (saveGame writes it on every tick) — hydrate
    //      whichever slot the player was actually in before the refresh.
    //      Prevents a stale fast save from hijacking a player who moved
    //      on to endless or daily.
    //   4. Fallback priority for first-ever visits / pre-pointer players:
    //      fast → endless → today's daily.
    //   5. Fall through to the deterministic fresh endless in `initial`.
    if (initialMode === "fast") {
      const fastSave = loadGame(fastBundles[activeTheme], { daily: null, mode: "fast" });
      if (fastSave) {
        setState(hydrateGame(fastSave));
      } else {
        setState(newGame(activeTheme, fastBundles[activeTheme], { mode: "fast", size: 6 }).state);
      }
      return;
    }
    if (initialMode === "tutorial") {
      // Deep-link into the tutorial: lesson 1 on the fixed tutorial
      // bundle. Never resumed (tutorial runs aren't persisted). Exiting
      // starts a fresh endless run since there's nothing to go back to.
      setState(lessonState(0, activeTheme));
      setTut({ lesson: 0, step: 0 });
      setTutorialNudgeOpen(false);
      return;
    }
    const today = localDay;
    if (themeFromUrl) {
      const endlessSave = loadGame(bundles[activeTheme], { daily: null });
      if (endlessSave && endlessSave.theme === activeTheme) {
        setState(hydrateGame(endlessSave));
      } else {
        setState(
          newGame(activeTheme, bundles[activeTheme], {
            seed: freshEndlessSeed(),
            size: 6,
          }).state,
        );
      }
      return;
    }
    const lastMode = loadLastMode();
    // Admins bypass the dailyDone lock so they can replay today's daily
    // for playtesting. Non-admin players still get the single-attempt
    // behaviour (loadDailyDone truthy → skip auto-resume).
    if (lastMode === "daily" && dailyEnabled && (admin || !loadDailyDone(today))) {
      const dailyBundle = dailyBundles[dailyHostTheme];
      const saved = loadGame(dailyBundle, { daily: today, expectedSeed: localDaily.seed });
      if (saved) {
        setState(hydrateGame(saved));
        return;
      }
    }
    if (lastMode === "fast") {
      const fastSave = loadGame(fastBundles[activeTheme], { daily: null, mode: "fast" });
      if (fastSave) {
        setState(hydrateGame(fastSave));
        return;
      }
    }
    if (lastMode === "endless") {
      const endlessSave = loadGame(bundles[activeTheme], { daily: null });
      if (endlessSave) {
        setState(hydrateGame(endlessSave));
        return;
      }
    }
    const fastSave = loadGame(fastBundles[activeTheme], { daily: null, mode: "fast" });
    if (fastSave) {
      setState(hydrateGame(fastSave));
      return;
    }
    const endlessSave = loadGame(bundles[activeTheme], { daily: null });
    if (endlessSave) {
      setState(hydrateGame(endlessSave));
      return;
    }
    if (dailyEnabled && !localDailyBlocked && (admin || !loadDailyDone(today))) {
      const dailyBundle = dailyBundles[dailyHostTheme];
      const saved = loadGame(dailyBundle, { daily: today, expectedSeed: localDaily.seed });
      setState(
        saved
          ? hydrateGame(saved)
          : newGame(dailyHostTheme, dailyBundle, {
              daily: today,
              size: 6,
              seed: dailySeed(today),
              manifest: localDaily.manifest,
              manifestPartnerBias: localDaily.partnerBias,
              bonus: localDaily.bonus,
            }).state,
      );
    }
  }, [activeTheme, initialMode, themeFromUrl, dailyHostTheme, bundles, dailyBundles, fastBundles, dailies, dailyEnabled, run.ready, admin]);

  // T-0333: prior-day daily run recovery. A one-shot probe asks the
  // server for an owner's most-recent abandoned daily (dailyKey < today).
  // If found, we render a Save-score / Discard sheet. Gated on signedIn —
  // anon runs don't write to `progress`, so there's nothing to bank.
  // Dismissals (scrim / Esc) only clear local state; the server row
  // stays `active` and the prompt re-fires on next reload until the
  // player picks Save or Discard. That's deliberate — we want the
  // overhang to resolve, not silently dismiss.
  const [staleDaily, setStaleDaily] = useState<{
    runId: string;
    dailyKey: string;
    score: number;
    moves: number;
    manifestFound: number;
    manifestSize: number;
  } | null>(null);
  const [staleDailyBusy, setStaleDailyBusy] = useState(false);
  const staleDailyChecked = useRef(false);
  useEffect(() => {
    if (staleDailyChecked.current) return;
    if (!signedIn) return;
    staleDailyChecked.current = true;
    (async () => {
      try {
        const res = await fetch(`/api/combine/runs/stale-daily?today=${localDayKey()}`, {
          method: "GET",
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as {
          run: {
            runId: string;
            dailyKey: string;
            score: number;
            moves: number;
            manifestFound: number;
            manifestSize: number;
          } | null;
        };
        if (!body.run) return;
        // Zero-interaction runs are noise — close them silently so the
        // player isn't nagged for a tap on /combine they immediately
        // backed out of. Mirrors the planning note's threshold.
        if (body.run.moves === 0 && body.run.score === 0) {
          void fetch(`/api/combine/runs/${body.run.runId}/finalize-stale`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "discard", today: localDayKey() }),
          }).catch(() => {
            // best-effort — if the cleanup POST fails, the next mount
            // re-fires the same no-op path
          });
          return;
        }
        setStaleDaily(body.run);
      } catch {
        // network blip — try again on the next mount
      }
    })();
  }, [signedIn]);

  const onStaleDailySave = useCallback(() => {
    if (!staleDaily) return;
    setStaleDailyBusy(true);
    (async () => {
      try {
        await fetch(`/api/combine/runs/${staleDaily.runId}/finalize-stale`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "save", today: localDayKey() }),
        });
      } catch {
        // POST failed — leave staleDaily set so the user can retry.
        setStaleDailyBusy(false);
        return;
      }
      setStaleDailyBusy(false);
      setStaleDaily(null);
    })();
  }, [staleDaily]);

  const onStaleDailyDiscard = useCallback(() => {
    if (!staleDaily) return;
    setStaleDailyBusy(true);
    (async () => {
      try {
        await fetch(`/api/combine/runs/${staleDaily.runId}/finalize-stale`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "discard", today: localDayKey() }),
        });
      } catch {
        setStaleDailyBusy(false);
        return;
      }
      setStaleDailyBusy(false);
      setStaleDaily(null);
    })();
  }, [staleDaily]);

  // Server run alignment. Each time the local state settles on a fresh
  // (mode, theme, dailyKey) slot, register a matching server run. The
  // start endpoint is resume-by-default — if the server already has an
  // active run for the slot, we adopt its state; otherwise it mints a
  // new row. When the feature flag is off, start() returns null and
  // nothing changes. We intentionally use state.mode/theme/daily (not
  // the URL params) so a switchTheme / startFast call lines up with
  // the server slot it just moved to.
  //
  // Guard with didResume so we don't fire before the mount-time resume
  // has run; also skip over/fresh-initial states (seed=42) since those
  // aren't "the player's run" yet.
  //
  // T-0462: this used to miss two cases.
  //  - A fresh load: the resume sets a new state with the same
  //    mode/theme as the SSR placeholder, so none of the deps changed and
  //    the effect never re-ran. `resumeDone` is in the deps for that.
  //  - A new run in the same slot after game over: the slot ref still
  //    matched. It's cleared when a run ends.
  // A fresh endless/fast run takes the server's state: both sides mint
  // their own seed (T-0199), and a board that differs from the server's
  // would be swapped by the first /checkpoint 409. A game already under
  // way locally with no server run behind it stays local: registering it
  // would mint a fresh server run and that 409 would wipe the board.
  const serverSlotRef = useRef<string>("");
  useEffect(() => {
    if (!didResume.current) return;
    if (state.over) {
      serverSlotRef.current = "";
      return;
    }
    // Deterministic SSR placeholder: don't register that.
    if (state.rng.rs === 42 && state.score === 0 && state.moves === 0) return;
    // Tutorial / other non-persisted modes don't register server runs —
    // the server route only accepts endless | fast | daily.
    if (state.mode !== "endless" && state.mode !== "fast" && state.mode !== "daily") return;
    const mode: "endless" | "fast" | "daily" = state.mode;
    const slot = `${mode}|${state.theme}|${state.daily ?? ""}`;
    if (serverSlotRef.current === slot) return;
    serverSlotRef.current = slot;
    if (mode !== "daily" && state.moves > 0 && !run.hasServerSlot(slot)) return;
    void run.start({ mode, theme: state.theme, dailyKey: state.daily }).then((res) => {
      if (res && !res.resumed && mode !== "daily") {
        // Fresh server run: adopt its board if the player hasn't moved
        // yet (T-0462 / T-0199). If they have, keep theirs.
        const cur = stateRef.current;
        if (cur.mode === mode && cur.theme === state.theme && cur.moves === 0 && !cur.over) {
          setState(res.state);
          resetTransient();
        }
        return;
      }
      // Daily resume (T-0411): the local state was hydrated from
      // localStorage, but `start()` has just rebased the hook's event
      // count onto the server's stored run. If the two states differ (a
      // local save ahead of the last flushed checkpoint, say), every later
      // action would replay on a different board with matching counts, so
      // no 409 would ever fire: the player sees one game, the leaderboard
      // records another. Server truth wins, same as the T-0181 reconcile.
      //
      // Daily only: endless/fast fresh starts still use a client-minted
      // seed (T-0199), so adopting there would swap every endless board on
      // reload. Fresh (non-resumed) dailies share `dailySeed` and match.
      if (!res?.resumed || mode !== "daily" || res.state?.over) return;
      const cur = stateRef.current;
      if (cur.mode !== "daily" || cur.daily !== state.daily) return;
      if (!runStateDiverged(cur, res.state)) return;
      setState(res.state);
      resetTransient();
    });
    // On a fresh slot the local state is already what the player sees;
    // start() returns the server's view. If the server drifts later,
    // /checkpoint returns 409 and the hook reconciles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.mode, state.theme, state.daily, state.over, resumeDone]);
  const [selectedSlot, setSelectedSlot] = useState<{
    source: "tray" | "hold";
    slot: number;
  } | null>(null);
  const [helpersOpen, setHelpersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Clear-mode: next tap on a full cell removes that tile.
  const [clearMode, setClearMode] = useState(false);
  // Move-mode: null = inactive. {from:null} = pick a tile. {from:cell} = pick
  // the destination.
  const [moveMode, setMoveMode] = useState<{ from: number | null } | null>(
    null,
  );
  // Shore-mode: next tap on a crumbling tile resets its counter.
  const [shoreMode, setShoreMode] = useState(false);
  // Pluck-mode: next tap on a board tile lifts it into hold.
  const [pluckMode, setPluckMode] = useState(false);
  // History picker (T-0393): pull something you've had into hold.
  const [historyOpen, setHistoryOpen] = useState(false);
  // Wipe-board confirmation dialog.
  const [wipeConfirm, setWipeConfirm] = useState(false);
  // End-run confirmation dialog — endless/fast only, see engine `finish`.
  const [endRunConfirm, setEndRunConfirm] = useState(false);
  // Hint toast — a card with a recipe to try when nothing fits.
  const [hintToast, setHintToast] = useState<HintResult | null>(null);
  const [fx, setFx] = useState<Fx>({});
  const [discovery, setDiscovery] = useState<{
    out: string;
    recipe: string[];
    firstLifetime: boolean;
    recipeId?: string;
  } | null>(null);
  const [dailyNotice, setDailyNotice] = useState<{ title: string; body: string; kicker?: string } | null>(null);
  const [chapterToast, setChapterToast] = useState<{
    chapter: number;
    sample: string[];
    grants: { mv: number; swap: number; clear: number; hint: number; shore: number; pluck: number; pull?: number };
  } | null>(null);
  // Admin-only debug panel visibility. Only ever flipped from the FAB
  // button below the board, which itself only renders when the server
  // said this session is admin.
  const [debugOpen, setDebugOpen] = useState(false);
  // Admin: hide the debug FAB entirely (More → Debug → Show debug tools). Persisted
  // per browser; defaults on. Hydrated in an effect so SSR markup matches.
  const [debugToolsOn, setDebugToolsOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(DEBUG_TOOLS_KEY) === "0") setDebugToolsOn(false);
    } catch {}
  }, []);
  const toggleDebugTools = () => {
    const next = !debugToolsOn;
    setDebugToolsOn(next);
    if (!next) setDebugOpen(false);
    try {
      localStorage.setItem(DEBUG_TOOLS_KEY, next ? "1" : "0");
    } catch {}
  };
  // Feedback sheet (summoned from "Report this recipe" on DiscoveryToast).
  const [feedback, setFeedback] = useState<FeedbackPrefill | null>(null);
  // Admin-only forced "last chance" state. Session-only; when true, the
  // dialog fires and the board border adopts its last-chance styling as if
  // the live predicate had flipped.
  const [previewLastChance, setPreviewLastChance] = useState(false);
  // The tile pressed and currently being held / dragged. Mirrors the
  // prototype's cbDrag record. Ghost x/y are in viewport coords.
  const [drag, setDrag] = useState<{
    slot: number;
    source: "tray" | "hold" | "board";
    x: number;
    y: number;
    tileWidth: number;
    overCell: number | null;
    overOk: boolean;
    /** True while the pointer is over the hold zone. When set, `overCell`
     *  will be null — only one of the two is active at a time. */
    overHold: boolean;
  } | null>(null);
  const [infoTile, setInfoTile] = useState<string | null>(null);
  // When the info card was opened by tapping a board tile (not a shelf /
  // tray / hold tile), carry the originating cell so we can expose a
  // "promote" affordance scoped to that cell. Null for non-board sources.
  const [infoCell, setInfoCell] = useState<number | null>(null);
  // Cell under the shored-tile action sheet (long-press on a shored tile).
  // Null when the sheet is closed. Separate from infoCell because the sheet
  // offers "see info" as one of its choices rather than being the info view.
  const [shoredSheetCell, setShoredSheetCell] = useState<number | null>(null);
  // Per-scope set of items the player unlocked recently and hasn't yet
  // acknowledged. Mirrors localStorage; survives reloads. Items leave
  // when the player opens their DetailCard or the Collection book.
  const [newUnlocks, setNewUnlocks] = useState<Set<string>>(() => new Set());
  const newUnlocksScopeRef = useRef<"endless" | "daily" | null>(null);

  // Hydrate the per-scope "new unlocks" badge set from localStorage when
  // the active scope changes (daily ↔ endless). Fast mode shares the
  // endless scope's state but can't add new entries (sfx skip below).
  useEffect(() => {
    if (newUnlocksScopeRef.current === collectionScope) return;
    newUnlocksScopeRef.current = collectionScope;
    setNewUnlocks(loadNewUnlocks(collectionScope));
  }, [collectionScope]);

  // Opening the DetailCard counts as "seeing" the item, so clear its
  // ★-new badge. Fast mode never adds badges, so the clear path is a
  // no-op there.
  useEffect(() => {
    if (!infoTile) return;
    if (!newUnlocks.has(infoTile)) return;
    const changed = clearNewUnlock(collectionScope, infoTile);
    if (!changed) return;
    setNewUnlocks((prev) => {
      if (!prev.has(infoTile)) return prev;
      const next = new Set(prev);
      next.delete(infoTile);
      return next;
    });
  }, [infoTile, newUnlocks, collectionScope]);
  const [themeOpen, setThemeOpen] = useState(false);
  // Sound settings. Loaded on mount from localStorage, then applied to the
  // live audio graph. SoundMenu dispatches updates up to the parent so the
  // audio context sees them without needing a bus.
  const [sound, setSound] = useState<{
    music: MusicTrack;
    sfxPack: SfxPack;
    vol: number;
  }>({ music: "piano", sfxPack: "classic", vol: 80 });
  useEffect(() => {
    setSound(loadSound());
  }, []);

  // Apply sound settings to the live audio graph if it exists. Music starts
  // only after the first user gesture (browsers block earlier starts); the
  // pointerdown listener below handles that first-run case.
  useEffect(() => {
    if (!hasContext()) return;
    ensureContext({ ...sound, vol: sound.vol / 100 });
    if (sound.music === "off") fadeOutMusic();
    else startMusic({ busyGetter: () => state.chapter });
  }, [sound, state.chapter]);

  // First user gesture: create the audio context and start music if the
  // user has chosen a track. Browsers block audio until a gesture; Safari is
  // the pickiest — it rejects resume() calls outside the gesture call stack
  // and ships new contexts in "suspended". We listen on both pointerdown and
  // touchstart (Safari sometimes fires touchstart before pointerdown and we
  // want to catch whichever arrives first), and we keep listening until the
  // context is actually `running` — otherwise a first gesture that landed on
  // a spot Safari doesn't treat as "activating" leaves audio silently dead.
  useEffect(() => {
    const onGesture = () => {
      const core = ensureContext({ ...sound, vol: sound.vol / 100 });
      if (sound.music !== "off") {
        startMusic({ busyGetter: () => state.chapter });
      }
      if (core && core.ctx.state === "running") {
        document.removeEventListener("pointerdown", onGesture);
        document.removeEventListener("touchstart", onGesture);
      }
    };
    document.addEventListener("pointerdown", onGesture, { passive: true });
    document.addEventListener("touchstart", onGesture, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", onGesture);
      document.removeEventListener("touchstart", onGesture);
    };
    // We intentionally use the latest `sound` and `state.chapter` captured on
    // mount; the effect above handles later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pause music when the tab is hidden, and silence it before the page is
  // torn down. Both paths fade the music bus first so already-scheduled
  // oscillators don't get cut off mid-cycle (which clicks on close).
  //
  // The pending-suspend timer lives in a ref so an effect re-run (triggered
  // by `sound` or `state.chapter` changing while the tab is hidden) can't
  // orphan it — otherwise the new onVis closure wouldn't cancel the
  // old setTimeout and the context would get re-suspended right after we
  // resume on return, leaving the scheduler ticking into silence.
  const suspendTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const clearSuspendTimer = () => {
      if (suspendTimerRef.current != null) {
        window.clearTimeout(suspendTimerRef.current);
        suspendTimerRef.current = null;
      }
    };
    const silence = () => {
      clearSuspendTimer();
      const fade = fadeOutMusic();
      const core = hasContext()
        ? ensureContext({ ...sound, vol: sound.vol / 100 })
        : null;
      if (!core) return;
      suspendTimerRef.current = window.setTimeout(() => {
        suspendAudio(core);
        suspendTimerRef.current = null;
      }, Math.ceil(fade * 1000) + 20);
    };
    const onVis = () => {
      if (document.hidden) {
        silence();
      } else if (sound.music !== "off" && hasContext()) {
        clearSuspendTimer();
        startMusic({ busyGetter: () => state.chapter });
      }
    };
    const onHide = () => silence();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
    };
  }, [sound, state.chapter]);
  const [bookOpen, setBookOpen] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  const [experimentsOpen, setExperimentsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // First-run onboarding: a non-interactive ghost-hand demo overlay. Kept
  // around as a "watch it again" affordance from the "..." menu, but no
  // longer auto-opens on first visit — the guided tutorial (below) is the
  // new first-run path. Players who want the old animated walkthrough can
  // still summon it via setOnboardOpen(true) from the More menu.
  const [onboardOpen, setOnboardOpen] = useState(false);
  // Guided tutorial state. `tutorialStep` is non-null while the tutorial
  // run is active; it advances in `act` after every reducer tick. The
  // `tutorialNudgeOpen` flag controls the dismissible landing chip shown
  // to first-time players (signed-in: gated by server-read flag; anon:
  // localStorage fallback).
  const [tut, setTut] = useState<TutorialPos | null>(null);
  const [tutorialNudgeOpen, setTutorialNudgeOpen] = useState(false);
  // Bumped when the rails reject an action; shakes the coach card.
  const [tutNudge, setTutNudge] = useState(0);
  // The run the player was in when they started the tutorial, restored
  // when they finish or exit it. Null when there's nothing to go back to.
  const preTutorial = useRef<GameState | null>(null);
  // Lessons finished this session, ticked in the coach's lesson list.
  const [tutDone, setTutDone] = useState<ReadonlySet<number>>(() => new Set());
  useEffect(() => {
    // Suppress on server-first paint; also suppress if a run is already
    // scripted (e.g. deep-linked ?m=tutorial — handled separately below).
    if (typeof window === "undefined") return;
    if (userHasSeenTutorial) return;
    if (hasSeenTutorialLocal()) return;
    // Don't surface the nudge mid-run — only when the player lands on a
    // fresh board / finished state. The deterministic SSR seed=42 counts
    // as fresh; so does `over`.
    const fresh =
      state.moves === 0 || state.over || (state.rng.rs === 42 && state.score === 0);
    if (!fresh) return;
    setTutorialNudgeOpen(true);
  }, [userHasSeenTutorial, state.moves, state.over, state.rng.rs, state.score]);
  const [agesOpen, setAgesOpen] = useState(false);
  // Game-over summary card. Opens automatically when the run ends; the
  // player can dismiss it to review the final board (especially useful for
  // a finished daily they re-entered from the theme menu).
  const [overCardOpen, setOverCardOpen] = useState(false);
  // Daily run timer. `startedAt` is captured when the player confirms the
  // Start-daily dialog (so the clock doesn't tick while they're deciding
  // whether to engage). `durationMs` is sealed when the run ends and
  // threaded through to /finish + GameOverCard. Null for endless/fast.
  const dailyStartRef = useRef<number | null>(null);
  const [dailyDurationMs, setDailyDurationMs] = useState<number | null>(null);
  // Start-daily gate. When the daily deep-link fires and there is no
  // saved in-progress daily, the board is hidden behind a Start sheet
  // until the player taps "Start". Resumes bypass the gate — the player
  // already committed when they started earlier. Admins bypass the
  // dailyDone lock entirely (admin replay for playtesting).
  const [dailyStartPending, setDailyStartPending] = useState(false);
  // Detect "entered a fresh daily" via the auto-resume path (deep link,
  // last-mode pointer, fallback). A game that's daily + has no moves +
  // hasn't ticked the clock yet means the player hasn't committed yet.
  //
  // T-0247: the primary "has committed?" signal is the server's
  // `run.context.startedAt` — it survives reloads and clearing
  // localStorage, closing the peek-and-reload exploit. The in-memory
  // `dailyStartRef` is still consulted as a fallback for the brief
  // window before the server run has loaded (no `run.context` yet).
  // `state.moves > 0` is a soft fallback too — once the player has
  // placed a tile, don't re-show the sheet even if the server was
  // unreachable.
  const serverStartedAt = run.context?.startedAt ?? null;
  useEffect(() => {
    if (!state.daily) {
      setDailyStartPending(false);
      return;
    }
    if (state.over) return;
    if (!didResume.current) return;
    // Hard signals the player has already committed to this run.
    if (serverStartedAt) return;
    if (state.moves > 0) return;
    if (dailyStartRef.current != null) return;
    setDailyStartPending(true);
    // We intentionally only re-run when the daily identity, run status,
    // or the server's startedAt signal changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.daily, state.over, serverStartedAt]);
  // Rehydrate the local run-timer anchor from the server's `startedAt`.
  // Without this, a reload mid-daily leaves `dailyStartRef` null → the
  // finish handler sends `durationMs=null` → the end-card shows "—" for
  // time even though the server-authoritative duration is correct. Only
  // seed when we don't already have a local anchor so the in-session
  // clock keeps ticking from its original Date.now() stamp.
  useEffect(() => {
    if (!state.daily) return;
    if (state.over) return;
    if (dailyStartRef.current != null) return;
    if (!serverStartedAt) return;
    const parsed = Date.parse(serverStartedAt);
    if (Number.isFinite(parsed)) {
      dailyStartRef.current = parsed;
    }
  }, [state.daily, state.over, serverStartedAt]);
  // C43: set by Restart on a scored run (see the effect after restartTheme).
  const restartAfterFinishRef = useRef(false);
  const prevOverRef = useRef(false);
  useEffect(() => {
    if (state.over && !prevOverRef.current && !state.debug && state.mode !== "tutorial" && !restartAfterFinishRef.current) {
      setOverCardOpen(true);
    }
    prevOverRef.current = state.over;
  }, [state.over, state.debug, state.mode]);
  // Pending clears so overlapping actions don't orphan timers.
  const timers = useRef<number[]>([]);
  useEffect(() => () => {
    for (const t of timers.current) window.clearTimeout(t);
    fadeOutMusic();
  }, []);

  const scheduleClear = useCallback((patch: Partial<Fx>, delay: number) => {
    const id = window.setTimeout(() => {
      setFx((cur) => {
        const next: Fx = { ...cur };
        for (const k of Object.keys(patch) as (keyof Fx)[]) {
          delete next[k];
        }
        return next;
      });
    }, delay);
    timers.current.push(id);
  }, []);

  const applyEvents = useCallback(
    (events: Event[]) => {
      // Combine events animate in two phases per step: a fuse pulse on the
      // ingredient cells (300ms), then a pop/burst on the output cell
      // (420ms). Chain steps queue after each other, so we build a timeline
      // of fx patches and schedule them with setTimeout.
      let latestDiscovery:
        | { out: string; recipe: string[]; firstLifetime: boolean; recipeId?: string }
        | null = null;
      let latestChapterUp: {
        chapter: number;
        sample: string[];
        grants: { mv: number; swap: number; clear: number; hint: number; shore: number; pluck: number; pull?: number };
      } | null = null;
      let latestDailyNotice: { title: string; body: string; kicker?: string } | null = null;

      // Outputs discovered in this batch — used to flash the forming cell
      // when the matching combine pops. (Discovery event precedes its combine
      // in the engine's event order.)
      const discoveredOuts = new Set<string>();

      // Immediate (non-combine) patch — placed/nope/crumble/discovery/chapter-up.
      const immediate: Fx = {};
      // Timeline of combine phases, each scheduled relative to time 0.
      const schedule: Array<{ at: number; patch: Fx; clearAt: number; clearKeys: (keyof Fx)[] }> = [];
      let cursor = 0;
      const FUSE_MS = 300;
      const POP_MS = 420;
      const DISCOVER_MS = 720;
      const CHAIN_FADE_MS = 900;

      // Group consecutive combine events into chains. Each `combine`
      // carries `mult` — a run starts at mult=1 and increments; a reset
      // (next mult<=current) ends the chain. We build one ChainTrace per
      // group so the overlay can draw the whole path across steps.
      type Group = { startIdx: number; endIdx: number; startAt: number };
      const groups: Group[] = [];
      {
        let current: Group | null = null;
        let localCursor = 0;
        for (let i = 0; i < events.length; i++) {
          const e = events[i];
          if (e.type === "combine") {
            if (current && e.mult > 1) {
              current.endIdx = i;
            } else {
              if (current) groups.push(current);
              current = { startIdx: i, endIdx: i, startAt: localCursor };
            }
            localCursor += FUSE_MS + POP_MS;
          } else if (e.type === "placed" || e.type === "nope") {
            // non-combine, non-blocking
          } else if (e.type === "shipped") {
            localCursor += 380;
          }
        }
        if (current) groups.push(current);
      }
      // Index of combine event → its group. Every combine (even a solo
      // one) gets a group so the overlay can draw its arcs; the group's
      // length tells us whether to render the full-fat chain visuals or
      // the lighter solo variant.
      const eventGroup = new Map<number, Group>();
      for (const g of groups) {
        for (let i = g.startIdx; i <= g.endIdx; i++) eventGroup.set(i, g);
      }

      // Per-group accumulator — the trace mounted at the group's start
      // grows as later steps in the same chain fire.
      const groupTrace = new Map<Group, { trace: ChainTrace; mountAt: number }>();

      for (let eIdx = 0; eIdx < events.length; eIdx++) {
        const e = events[eIdx];
        if (e.type === "placed") {
          immediate.placed = e.at;
          playFx("place");
          vibrate(6);
        } else if (e.type === "nope") {
          immediate.nope = e.at;
          playFx("nope");
          vibrate([8, 40, 8]);
        } else if (e.type === "combine") {
          const ghosts = new Map<number, string>();
          for (let k = 0; k < e.cells.length; k++) {
            ghosts.set(e.cells[k], e.inputs[k] ?? "");
          }
          // Phase 1: fuse pulse on ingredient cells (with ghost tiles so the
          // player sees them glow while the engine has already consumed them).
          const fusePatch: Fx = {
            fuse: new Set(e.cells),
            fuseGhosts: ghosts,
          };
          if (e.mult > 1) fusePatch.chain = e.mult;
          const fuseAt = cursor;
          schedule.push({
            at: fuseAt,
            patch: fusePatch,
            clearAt: fuseAt + FUSE_MS,
            clearKeys: ["fuse", "fuseGhosts"],
          });
          // Audio + haptic at the fuse strike.
          const sfxDelay = fuseAt;
          const scheduleAudio = (fn: () => void) => {
            if (sfxDelay <= 0) fn();
            else {
              const id = window.setTimeout(fn, sfxDelay);
              timers.current.push(id);
            }
          };
          scheduleAudio(() => {
            playFx("fuse", e.mult);
            vibrate(e.mult > 1 ? [15, 30, 25] : 14);
          });

          // Phase 2: pop + burst on the output cell. If this combine's result
          // was immediately shipped (terminal, consumed in the same reduce),
          // the engine has nulled the cell — pass popGhost so the UI still
          // has something to pop before the ship animation starts.
          const popAt = fuseAt + FUSE_MS;
          const nextIsShip = events.indexOf(e) + 1 < events.length &&
            events[events.indexOf(e) + 1].type === "shipped" &&
            (events[events.indexOf(e) + 1] as { at: number }).at === e.at;
          const popPatch: Fx = {
            pop: e.at,
            burst: { at: e.at, pts: e.pts, mult: e.mult },
          };
          if (nextIsShip) popPatch.popGhost = e.out;
          if (e.close) popPatch.close = e.close;
          if (e.close) {
            const id = window.setTimeout(() => {
              playFx("discover");
              vibrate([10, 30, 10, 30, 40]);
            }, popAt);
            timers.current.push(id);
          }
          schedule.push({
            at: popAt,
            patch: popPatch,
            clearAt: popAt + POP_MS + 180,
            clearKeys: ["pop", "burst", "popGhost", "chain", "close"],
          });
          // If this combine's output is a new discovery, fire a sparkle
          // pulse on the forming cell right after the pop lands.
          if (discoveredOuts.has(e.out)) {
            const discoverAt = popAt + POP_MS;
            schedule.push({
              at: discoverAt,
              patch: { discover: e.at },
              clearAt: discoverAt + DISCOVER_MS,
              clearKeys: ["discover"],
            });
          }

          // Chain overlay: when this combine is part of a multi-step
          // chain, accumulate a trace that the <ChainOverlay> renders as
          // arcs between ingredients and output across all steps.
          const group = eventGroup.get(eIdx);
          if (group) {
            const outTier = bundle.items.get(e.out)?.tier ?? "M";
            let entry = groupTrace.get(group);
            if (!entry) {
              const trace: ChainTrace = {
                steps: [],
                members: new Set<number>(),
                tier: outTier,
                startedAt: 0,
                solo: group.endIdx === group.startIdx,
              };
              entry = { trace, mountAt: fuseAt };
              groupTrace.set(group, entry);
            }
            entry.trace.steps.push({
              from: [...e.cells],
              to: e.at,
              tier: outTier,
              drawAt: fuseAt - entry.mountAt,
            });
            for (const c of e.cells) entry.trace.members.add(c);
            entry.trace.members.add(e.at);
            // The final output tier wins visual priority.
            entry.trace.tier = outTier;
            // If this is the last step of the group, schedule the mount
            // + clear now that the trace is complete. Skip solo traces
            // where no ingredient cell differs from the output — e.g. a
            // 2-tile drop-on-top combines at a single cell, so there's
            // no meaningful arc to draw. Chains always render.
            if (eIdx === group.endIdx) {
              const hasSpatialArc = entry.trace.steps.some((s) =>
                s.from.some((c) => c !== s.to),
              );
              if (!entry.trace.solo || hasSpatialArc) {
                const finalPopEnd = popAt + POP_MS;
                const traceSnapshot: ChainTrace = {
                  steps: entry.trace.steps,
                  members: entry.trace.members,
                  tier: entry.trace.tier,
                  startedAt: entry.mountAt,
                  solo: entry.trace.solo,
                };
                schedule.push({
                  at: entry.mountAt,
                  patch: { trace: traceSnapshot },
                  clearAt: finalPopEnd + CHAIN_FADE_MS,
                  clearKeys: ["trace"],
                });
              }
            }
          }

          cursor = popAt + POP_MS;
        } else if (e.type === "shipped") {
          // The ship animation starts right after the pop finishes.
          const shipAt = cursor;
          schedule.push({
            at: shipAt,
            patch: { shipped: { at: e.at, bonus: e.bonus, out: e.out } },
            clearAt: shipAt + 480,
            clearKeys: ["shipped"],
          });
          const id = window.setTimeout(() => playFx("ship"), shipAt);
          timers.current.push(id);
          cursor = shipAt + 380;
        } else if (e.type === "crumble") {
          immediate.crumble = new Set(e.cells);
          playFx("crumble");
        } else if (e.type === "hold-crumble") {
          playFx("crumble");
        } else if (e.type === "discovery") {
          const firstLifetime = !collection.has(e.out);
          latestDiscovery = {
            out: e.out,
            recipe: e.recipe,
            recipeId: e.recipeId,
            firstLifetime,
          };
          discoveredOuts.add(e.out);
          // Separate sound grammar: age-find plays "discover", lifetime
          // unlock plays the louder "unlock" so the two moments feel
          // different even before the modal toast appears.
          window.setTimeout(
            () => playFx(firstLifetime ? "unlock" : "discover"),
            250,
          );
        } else if (e.type === "chapter-up") {
          latestChapterUp = { chapter: e.chapter, sample: e.sample, grants: e.grants };
          playFx("age");
          vibrate([15, 30, 15, 30, 30]);
        } else if (e.type === "core-complete") {
          latestDailyNotice = {
            title: `Daily complete in ${e.turns} turns`,
            body: "Your turn count is locked in. Bonus items are just for the stars: keep going as long as you like, or tap End run in the ⋯ menu.",
          };
          playFx("age");
        } else if (e.type === "mission-done") {
          // T-0458: one notice per batch; the latest mission wins.
          latestDailyNotice = {
            kicker: "Mission done",
            title: cap(missionLabel(e.mission, bundle)),
            body: `${missionReward(e.mission)}.${e.next ? ` Next: ${missionLabel(e.next, bundle)}.` : ""}`,
          };
          playFx("discover");
        } else if (e.type === "mission-failed") {
          // T-0459: out of turns, a life lost.
          latestDailyNotice = {
            kicker: "Mission missed",
            title: cap(missionLabel(e.mission, bundle)),
            body:
              e.lives > 0
                ? `Out of turns. ${e.lives} ${e.lives === 1 ? "life" : "lives"} left.${e.next ? ` New mission: ${missionLabel(e.next, bundle)}.` : ""}`
                : "Out of turns, and out of lives.",
          };
          playFx("crumble");
        } else if (e.type === "bonus-found") {
          const name = bundle.items.get(e.out)?.name ?? "Bonus item";
          latestDailyNotice ??= { title: `Bonus: ${cap(name)} ★`, body: "Found a bonus item." };
        } else if (e.type === "over") {
          playFx("over");
        }
      }

      // Only surface the modal discovery toast for lifetime-new unlocks —
      // these are the long-tail-progression moments. Age discoveries
      // (first-this-run, already in lifetime collection) still fire the
      // per-cell sparkle via `fx.discover` and bump the shelf; the toast
      // was reading as a "new to your collection" moment to players even
      // when it was just "you made this again in this run".
      if (latestDiscovery && latestDiscovery.firstLifetime) {
        setDiscovery(latestDiscovery);
        // The tutorial teaches the card, so it stays up until the player
        // closes it or moves on (cleared in `act` / `tutNext`).
        if (state.mode !== "tutorial") {
          const id = window.setTimeout(() => setDiscovery(null), 4600);
          timers.current.push(id);
        }
        // Persist a ★-new badge for this item (cleared when the player
        // opens its DetailCard). Fast mode skips — its scope has no
        // lifetime collection.
        if (state.mode !== "fast") {
          const added = addNewUnlocks(collectionScope, [latestDiscovery.out]);
          if (added.length) {
            setNewUnlocks((prev) => {
              const next = new Set(prev);
              for (const id of added) next.add(id);
              return next;
            });
          }
        }
      }
      if (latestChapterUp) {
        setChapterToast(latestChapterUp);
      }
      if (latestDailyNotice) {
        setDailyNotice(latestDailyNotice);
        const id = window.setTimeout(() => setDailyNotice(null), 5200);
        timers.current.push(id);
      }

      if (Object.keys(immediate).length) {
        setFx((cur) => ({ ...cur, ...immediate }));
        if (immediate.placed != null) scheduleClear({ placed: 0 }, 260);
        if (immediate.nope != null) scheduleClear({ nope: 0 }, 380);
        if (immediate.crumble) scheduleClear({ crumble: undefined }, 500);
      }

      for (const step of schedule) {
        const applyId = window.setTimeout(() => {
          setFx((cur) => ({ ...cur, ...step.patch }));
        }, step.at);
        timers.current.push(applyId);
        const clearId = window.setTimeout(() => {
          setFx((cur) => {
            const next: Fx = { ...cur };
            for (const k of step.clearKeys) delete next[k];
            return next;
          });
        }, step.clearAt);
        timers.current.push(clearId);
      }
    },
    [scheduleClear, collection, bundle.items, collectionScope, state.mode],
  );

  // Apply an action: run reduce once, update state, and route events.
  // Kick off the guided tutorial (T-0400): lesson 1 on the fixed
  // tutorial bundle. The current run is parked and restored on exit; the
  // tutorial never touches save slots or the server run endpoints.
  const startTutorial = useCallback(() => {
    if (state.mode !== "tutorial") preTutorial.current = state;
    setState(lessonState(0, state.theme));
    setTut({ lesson: 0, step: 0 });
    setTutNudge(0);
    setTutorialNudgeOpen(false);
  }, [state]);

  // Dismiss the landing nudge and record the "seen" flag so it doesn't
  // reappear on refresh / future visits. Anon → localStorage; signed-in
  // → server endpoint (best-effort; failures are silently ignored since
  // the UX degradation is just "nudge shows again next time").
  const dismissTutorialNudge = useCallback(() => {
    setTutorialNudgeOpen(false);
    markTutorialSeenLocal();
    if (signedIn) {
      void fetch("/api/combine/tutorial-seen", { method: "POST" }).catch(() => {
        // ignore — localStorage fallback keeps the UX reasonable
      });
    }
  }, [signedIn]);

  const act = useCallback(
    (action: Action) => {
      // Tutorial rails (T-0400): each step accepts only the action it
      // teaches. Anything else is a no-op plus a nudge on the coach card.
      const onRails = tut != null && state.mode === "tutorial";
      if (onRails && !tutorialAllows(tut, action, state)) {
        setTutNudge((n) => n + 1);
        setSelectedSlot(null);
        return;
      }
      if (onRails) {
        // Cards from the last move are read by now; don't leave them
        // over the board.
        setDiscovery(null);
        setHintToast(null);
      }
      const r = reduce(state, bundle, action);
      setState(r.state);
      applyEvents(r.events);
      setSelectedSlot(null);
      if (onRails) {
        const next = advanceStep(tut, r.state);
        if (next !== tut) setTut(next);
      }
      // Mirror the action to the server if a run is active. The server
      // runs the same reducer on its side at checkpoint time and
      // validates the state matches. No-op when the feature is off, and
      // also no-op for tutorial runs (they're purely local).
      if (r.state.mode !== "tutorial") {
        run.push(action);
      }

      // If the game just ended, write best + daily done. Fast mode has its
      // own best bucket — see storage.saveBest. Tutorial runs are
      // disposable; never write their score or server-finish them.
      if (r.state.over && !state.over && r.state.mode !== "tutorial") {
        const isFast = r.state.mode === "fast";
        const prevBest = isFast
          ? fastBest[r.state.theme] ?? 0
          : best[r.state.theme] ?? 0;
        if (r.state.score > prevBest) {
          saveBest(r.state.theme, r.state.score, r.state.mode);
          if (isFast) {
            setFastBest((b) => ({ ...b, [r.state.theme]: r.state.score }));
          } else {
            setBest((b) => ({ ...b, [r.state.theme]: r.state.score }));
          }
          r.state.newBest = true;
        }
        // Seal the daily duration before `/finish` runs so the client
        // sends the same number it displays on the end card. For non-
        // daily runs the timer stays null — the server stores null on
        // `progress.result.durationMs` and the card renders "—".
        let sealedDurationMs: number | null = null;
        if (r.state.daily && dailyStartRef.current != null) {
          sealedDurationMs = Math.max(0, Date.now() - dailyStartRef.current);
          setDailyDurationMs(sealedDurationMs);
        }
        // Local end-of-run snapshot, kept for comparison with the server's
        // recorded state once /finish answers (T-0411).
        const local = r.state;
        const dailyResultFrom = (s: GameState): DailyResult => {
          const bestShelfId =
            [...s.shelf].sort((a, b) => {
              const ta = bundle.items.get(a)?.tier ?? "M";
              const tb = bundle.items.get(b)?.tier ?? "M";
              const tv: Record<string, number> = {
                F: 1,
                N: 1,
                M: 2,
                C: 3,
                P: 4,
                S: 5,
              };
              return (tv[tb] ?? 2) - (tv[ta] ?? 2);
            })[0] ?? null;
          return {
            key: s.daily ?? "",
            score: s.score,
            chapter: s.chapter,
            chapterName: bundle.theme.ages[s.chapter] ?? "",
            made: s.made,
            top: bestShelfId ? bundle.items.get(bestShelfId)?.name ?? null : null,
            found: s.found.length,
            longest: s.longest,
            shelf: s.shelf.length,
            coreFound: s.manifestFound.length,
            coreSize: s.manifest?.length ?? 0,
            bonusFound: s.bonusFound.length,
            bonusSize: s.bonus?.length ?? 0,
            turns: dailyTurns(s),
          };
        };
        // /finish writes the progress row server-side using the
        // replay-validated event log. Anon runs (no server-backed
        // context) just end locally — a signed-out player's best is
        // still kept in localStorage via the saveBest() call above.
        if (run.serverBacked) {
          void (async () => {
            const result = await run.finish(
              [],
              sealedDurationMs != null ? { durationMs: sealedDurationMs } : {},
            );
            // Prefer the server-authoritative durationMs — matches what
            // the leaderboard ranks by, and survives a reload because the
            // leaderboard fetch later re-reads it (T-0340).
            if (result?.durationMs != null) {
              setDailyDurationMs(result.durationMs);
            }
            // T-0411: the progress row is written from the server's replay.
            // If that disagrees with what the player saw, show the recorded
            // run so the end card matches the leaderboard instead of
            // promising a result that was never banked. Daily only, for the
            // same T-0199 reason as the resume check.
            const recorded = result?.state;
            if (
              local.mode === "daily" &&
              recorded?.over &&
              runStateDiverged(local, recorded)
            ) {
              setState({
                ...recorded,
                newBest: local.newBest && recorded.score >= local.score,
              });
              if (recorded.daily) {
                const dr = dailyResultFrom(recorded);
                saveDailyDone(dr);
                setDailyDone(dr);
              }
            }
          })();
        }
        if (r.state.daily) {
          const dr = dailyResultFrom(r.state);
          saveDailyDone(dr);
          setDailyDone(dr);
        }
      }
      // Record new discoveries into the lifetime collection. For signed-in
      // users this persists to Postgres; for signed-out users it accumulates
      // in memory only (lost on next game / reload — this is the gated
      // behaviour that makes signing in valuable).
      //
      // "Discovered" = outputs you've made (discovery events) ∪ base
      // ingredients you've used in a combo (combine event inputs that aren't
      // outputs anywhere in the theme). Base tiles that only ever sit in the
      // tray — never consumed — stay uncollected on purpose.
      //
      // Fast mode is score-only — the engine suppresses `discovery` events,
      // but `combine` event inputs would still leak base ingredients into
      // the lifetime collection without this gate. Classic progression must
      // never be shortcutted by combo-dense fast runs.
      if (r.state.mode !== "fast" && r.state.mode !== "tutorial") {
        // Two record kinds: `make` (combine event → tag with signature so
        // mastery can track which variant was used), and `unlock-only`
        // (base-ingredient leak from combine inputs → no signature, since
        // it's not a make). Discovery events alone don't carry inputs so
        // mastery rides exclusively on combine events; the output appears
        // in both discovery and combine events on the same make, so
        // mastering happens on the first time an output is made. Dedupe
        // the unlock-only ids to keep payloads tight.
        const records: Array<{ id: string; signature?: string }> = [];
        const unlockOnly = new Set<string>();
        for (const e of r.events) {
          if (e.type === "combine") {
            records.push({ id: e.out, signature: e.inputSignature });
            for (const id of e.inputs) {
              if (!bundle.outputs.has(id)) unlockOnly.add(id);
            }
          }
        }
        for (const id of unlockOnly) records.push({ id });
        if (records.length) recordDiscoveries(records);
      }
    },
    [state, bundle, applyEvents, best, fastBest, recordDiscoveries, run, tut],
  );

  // Save after every settled state transition. Skip while a choice is open
  // or a drag is in flight so we don't persist half-moves. Also skip while
  // a fresh daily is sitting behind the Start gate: writing its unstarted
  // state to the daily slot would make the next startDaily() tap take the
  // resume branch (clock-running, no gate) instead of re-showing the gate.
  useEffect(() => {
    if (!didResume.current) return;
    if (state.choosing) return;
    if (dailyStartPending) return;
    saveGame(state);
  }, [state, dailyStartPending]);

  const resetTransient = useCallback(() => {
    setFx({});
    setDiscovery(null);
    setChapterToast(null);
    setInfoTile(null);
    setInfoCell(null);
    setSelectedSlot(null);
  }, []);

  // T-0181: register the reconcile callback once setState + the
  // transient-UI setters are in scope. Fires when the server returns
  // a 409 (drift, engine version mismatch, or run-ended). The server's
  // state is authoritative; we swap it in and clear any UI that
  // depended on the pre-reconcile reducer state (fx animations,
  // discovery toast, choose dialog). The run alignment effect below
  // picks up the fresh (mode, theme, daily) tuple and re-registers
  // with the server on the next tick.
  //
  // `setOnReconcile` is stable (useCallback-wrapped in the hook), but
  // `run` itself isn't — depend on the method directly to avoid
  // re-registering every render.
  const setOnReconcile = run.setOnReconcile;
  // Kept-fresh state mirror so the reconcile handler (registered once)
  // can read the current GameState at the moment reconcile fires,
  // specifically for the engine-version → finalizeLegacy path.
  const stateRef = useRef(state);
  stateRef.current = state;
  const finalizeLegacy = run.finalizeLegacy;
  const runStart = run.start;
  const [legacyFinalizeNotice, setLegacyFinalizeNotice] = useState(false);
  useEffect(() => {
    const onReconcile = (event: ReconcileEvent) => {
      // Engine-version is special: the run stopped under a reducer we
      // don't ship anymore. We can't replay it, but /finalize-legacy
      // banks the server's last checkpoint of it before we drop the run
      // (T-0313; the server ignores our local state, T-0517).
      if (event.reason === "engine-version" && event.runId) {
        const runId = event.runId;
        const snapshot = stateRef.current;
        void finalizeLegacy(runId, snapshot).then((ok) => {
          if (ok) setLegacyFinalizeNotice(true);
        });
      }
      if (event.state) {
        setState(event.state);
        resetTransient();
      }
      // For run-ended / run-invalidated / engine-version the hook
      // dropped its context. Clearing the slot ref alone isn't enough
      // because the slot-alignment effect only re-fires when state deps
      // change — kick a fresh /start explicitly so the server mints a
      // v{CURRENT} row under the player before the next action.
      if (event.reason === "run-ended" || event.reason === "engine-version") {
        serverSlotRef.current = "";
        const cur = stateRef.current;
        if (
          !cur.over &&
          (cur.mode === "endless" || cur.mode === "fast" || cur.mode === "daily")
        ) {
          void runStart({ mode: cur.mode, theme: cur.theme, dailyKey: cur.daily });
        }
      }
    };
    setOnReconcile(onReconcile);
    return () => {
      setOnReconcile(null);
    };
  }, [setOnReconcile, resetTransient, finalizeLegacy, runStart]);

  // Starter pool for endless `newGame` calls (T-0302). The engine's seed
  // tiles default to `bundle.base`; for Everything that's a small set of
  // fundamental atoms, so successive Play Agains show the same handful of
  // starters. Union in the player's discovered mid items from the lifetime
  // endless collection so later runs start from a wider cast. The engine
  // still guarantees ≥2 base picks so atoms always have a seat.
  const endlessStarterPool = useCallback(
    (theme: ThemeKey): string[] => {
      const b = bundles[theme];
      if (!b) return [];
      const midSet = new Set(b.mid);
      const out: string[] = [];
      for (const id of collection.keys()) {
        if (midSet.has(id)) out.push(id);
      }
      return out;
    },
    [bundles, collection],
  );

  // T-0457: the novelty dealer needs the endless collection. `collection`
  // follows the current run's scope, so coming from a daily there is no
  // endless collection to hand over; the server run (which loads it from
  // the DB) is authoritative either way.
  const endlessLifetime = useCallback(
    (): string[] => (collectionScope === "endless" ? [...collection.keys()] : []),
    [collection, collectionScope],
  );

  const switchTheme = useCallback(
    (which: ThemeKey) => {
      // If we're already playing this theme in endless, nothing to do.
      if (which === state.theme && state.mode === "endless") return;
      // Save the current game before swapping; try to resume the chosen
      // theme's endless save, otherwise start fresh. switchTheme always
      // lands on classic (switching themes implies leaving the fast
      // sprint); the fast slot is preserved by saveGame so refreshing
      // or coming back via startFast still finds it.
      saveGame(state);
      const nextBundle = bundles[which];
      const saved = loadGame(nextBundle, { daily: null });
      if (saved && saved.theme === which) {
        setState(hydrateGame(saved));
      } else {
        setState(
          newGame(which, nextBundle, {
            seed: freshEndlessSeed(),
            size: 6,
            starterPool: endlessStarterPool(which),
            lifetimeKnown: endlessLifetime(),
          }).state,
        );
      }
      resetTransient();
    },
    [state, bundles, resetTransient, endlessStarterPool, endlessLifetime],
  );

  const restartTheme = useCallback(
    (which: ThemeKey, nextMode: Mode) => {
      const nextBundle = nextMode === "fast" ? fastBundles[which] : bundles[which];
      setState(
        newGame(which, nextBundle, {
          mode: nextMode,
          seed: freshEndlessSeed(),
          size: 6,
          starterPool: nextMode === "endless" ? endlessStarterPool(which) : undefined,
          lifetimeKnown: nextMode === "endless" ? endlessLifetime() : undefined,
        }).state,
      );
      resetTransient();
    },
    [bundles, fastBundles, resetTransient, endlessStarterPool, endlessLifetime],
  );

  // C43: Restart on a scored run banks it first; once /finish has
  // settled, start the fresh run without showing the end card.
  const wasFinishingRef = useRef(false);
  useEffect(() => {
    if (restartAfterFinishRef.current && wasFinishingRef.current && !run.finishing && state.over) {
      restartAfterFinishRef.current = false;
      setOverCardOpen(false);
      restartTheme(state.theme, state.mode);
    }
    wasFinishingRef.current = run.finishing;
  }, [run.finishing, state.over, state.theme, state.mode, restartTheme]);
  const startFast = useCallback(
    (which: ThemeKey) => {
      // Save the current game first so switching from classic → fast
      // doesn't lose the in-flight endless run (and vice versa — the new
      // fast run will overwrite its own slot on next state tick).
      saveGame(state);
      setState(
        newGame(which, fastBundles[which], {
          mode: "fast",
          seed: freshEndlessSeed(),
          size: 6,
        }).state,
      );
      resetTransient();
    },
    [state, fastBundles, resetTransient],
  );

  const startDaily = useCallback(() => {
    // Feature-flag guard: when daily is gated off for this viewer the
    // UI should never surface the entry point, but any stray callback
    // (stale onClick ref, keyboard shortcut) short-circuits here too.
    if (!dailyEnabled) return;
    // T-0329: empty-manifest daily — picker greys out the tile; this is
    // the belt check in case the confirm fires anyway (stale state,
    // keyboard).
    const day = localDayKey();
    const dd = dailyForDay(dailies, day);
    if (dd.empty || dd.missing) return;
    // Admins bypass the dailyDone lock so they can replay today's daily
    // as many times as they want for playtesting. Regular players still
    // get the single-attempt behaviour.
    const done = admin ? null : loadDailyDone(day);
    const dailyBundle = dailyBundles[dailyHostTheme];
    const saved = loadGame(dailyBundle, { daily: day, expectedSeed: dd.seed });
    if (saved) {
      // Resume path: the player's clock is already running from their
      // first Start-daily tap; no gate shown and no new timer started.
      // (If `dailyStartRef.current` was cleared by a reload, we accept
      //  the clock drift — resumed-runs show time from this mount.)
      saveGame(state);
      setState(hydrateGame(saved));
      if (dailyStartRef.current == null) {
        dailyStartRef.current = Date.now();
      }
      setDailyDurationMs(null);
    } else if (done) {
      // Done, but the final state is no longer in storage (older save or
      // storage got cleared). Nothing to resume into; keep the current
      // game as-is so the player doesn't accidentally start a replay.
      return;
    } else {
      // Fresh daily: hide the board behind a Start sheet so the player
      // doesn't see the tiles before committing to the run. The timer
      // starts only when they confirm — see `confirmStartDaily`.
      saveGame(state);
      setState(
        newGame(dailyHostTheme, dailyBundle, {
          daily: day,
          size: 6,
          seed: dailySeed(day),
          manifest: dd.manifest,
          manifestPartnerBias: dd.partnerBias,
          bonus: dd.bonus,
        }).state,
      );
      dailyStartRef.current = null;
      setDailyDurationMs(null);
      setDailyStartPending(true);
    }
    resetTransient();
  }, [bundles, dailyBundles, dailyHostTheme, state, resetTransient, dailies, dailyEnabled, admin]);

  // Player tapped "Start" on the Start-daily sheet. Stamps the clock
  // locally + server-side (T-0247: `run.markStartedDaily()` so a
  // reload can't replay the peek exploit) and reveals the board.
  // Idempotent — the server endpoint is a no-op on a second call.
  const markStartedDaily = run.markStartedDaily;
  const confirmStartDaily = useCallback(() => {
    if (!dailyStartPending) return;
    dailyStartRef.current = Date.now();
    setDailyDurationMs(null);
    setDailyStartPending(false);
    // Server-side commit (T-0247). Fire-and-forget: the local gate
    // flip is enough for immediate UI; the server stamp survives
    // reload. Failures leave the player with a fresh clock on reload,
    // which is the pre-T-0247 behaviour — acceptable fallback.
    void markStartedDaily();
  }, [dailyStartPending, markStartedDaily]);

  // Player tapped "Not ready" on the Start-daily sheet — back out
  // without starting the clock. Mirrors the mount-time fallback
  // ladder (fast → endless → fresh endless for activeTheme) rather
  // than restoring a snapshot, because the prior state could be a
  // stale previous-day daily that we never want to walk the player
  // back onto.
  const cancelStartDaily = useCallback(() => {
    if (!dailyStartPending) return;
    setDailyStartPending(false);
    dailyStartRef.current = null;
    setDailyDurationMs(null);
    // Wipe any daily save that leaked to storage while the gate was up.
    // Without this, a subsequent startDaily() tap would find a save and
    // take the resume branch (clock-running, no gate) instead of the
    // fresh-daily branch that shows the gate again.
    clearDailySave();
    const fastSave = loadGame(fastBundles[activeTheme], { daily: null, mode: "fast" });
    if (fastSave) {
      setState(hydrateGame(fastSave));
      resetTransient();
      return;
    }
    const endlessSave = loadGame(bundles[activeTheme], { daily: null });
    if (endlessSave) {
      setState(hydrateGame(endlessSave));
      resetTransient();
      return;
    }
    setState(
      newGame(activeTheme, bundles[activeTheme], {
        seed: freshEndlessSeed(),
        size: 6,
        starterPool: endlessStarterPool(activeTheme),
        lifetimeKnown: endlessLifetime(),
      }).state,
    );
    resetTransient();
  }, [dailyStartPending, activeTheme, bundles, fastBundles, resetTransient, endlessStarterPool, endlessLifetime]);

  // Admin "Replay daily" — restart today's daily server-side with
  // restart:true and reset the local engine to a fresh daily state. Not
  // offered to non-admins (the button on GameOverCard is gated on the
  // `isAdmin` prop).
  const replayDaily = useCallback(() => {
    if (!admin) return;
    const day = localDayKey();
    const dd = dailyForDay(dailies, day);
    const dailyBundle = dailyBundles[dailyHostTheme];
    if (!dailyBundle) return;
    // Nuke local daily-done so the fresh run doesn't resume into the
    // finished state. Then mint a fresh engine run and let the
    // slot-alignment effect POST /runs/start with the current state —
    // the server already ends the old run on restart:true semantics.
    try {
      window.localStorage.removeItem("madeof:cbdaily");
    } catch {
      // ignore — the done record is a UI gate, not a hard dependency
    }
    setDailyDone(null);
    setState(
      newGame(dailyHostTheme, dailyBundle, {
        daily: day,
        size: 6,
        seed: dailySeed(day),
        manifest: dd.manifest,
        manifestPartnerBias: dd.partnerBias,
        bonus: dd.bonus,
      }).state,
    );
    dailyStartRef.current = null;
    setDailyDurationMs(null);
    setDailyStartPending(true);
    setOverCardOpen(false);
    resetTransient();
  }, [admin, dailyBundles, dailyHostTheme, dailies, resetTransient]);

  const shareDaily = useCallback(async () => {
    const dr = dailyDone;
    if (!dr) return;
    // Legacy stored results may hold a raw uuid in `top`; resolve to a name
    // if we can, otherwise drop the field so we never leak a uuid.
    const topDisplay = (() => {
      if (!dr.top) return null;
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dr.top);
      if (!isUuid) return dr.top.charAt(0).toUpperCase() + dr.top.slice(1);
      const resolved = resolveItemName(dr.top, bundles[dailyHostTheme] ?? bundles[activeTheme]);
      return resolved && resolved !== dr.top ? resolved : null;
    })();
    await shareText(
      dailyShare({
        key: dr.key,
        score: dr.score,
        made: dr.made,
        best: topDisplay,
        found: dr.found,
        longest: dr.longest,
        shelf: dr.shelf,
        coreFound: dr.coreFound,
        coreSize: dr.coreSize,
        bonusFound: dr.bonusFound,
        bonusSize: dr.bonusSize,
        turns: dr.turns,
      }),
    );
  }, [dailyDone, bundles, dailyBundles, activeTheme, dailyHostTheme]);

  const onCellTap = useCallback(
    (cell: number) => {
      // A trailing click from a completed board drag (move helper) must
      // not re-enter the tap paths below. endDrag sets this flag.
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      // In a finished run (e.g. reviewing today's completed daily), the
      // board is inert except for tapping a tile to open its info card.
      if (state.over) {
        const target = state.board[cell];
        if (target != null) {
          setInfoTile(target);
          setInfoCell(cell);
        }
        return;
      }
      // Clear mode: tap a full cell to remove it.
      if (clearMode) {
        if (state.board[cell] == null) return;
        act({ type: "clear", cell });
        setClearMode(false);
        return;
      }
      // Shore mode: tap a crumbling tile to reset its counter.
      if (shoreMode) {
        const v = state.board[cell];
        const c = state.crumb[cell];
        if (!v || !c || c.id !== v) return;
        act({ type: "shore", cell });
        setShoreMode(false);
        return;
      }
      // Pluck mode: tap a board tile to lift it into hold.
      if (pluckMode) {
        if (state.board[cell] == null) return;
        if (!state.hold.some((v) => v == null)) return;
        act({ type: "pluck-hold", cell });
        setPluckMode(false);
        return;
      }
      // Move mode: tap-to-select / tap-target in addition to drag. Mirrors
      // the tray's two-tap flow so touch users who don't drag can still use
      // the helper.
      //   - from == null, full cell  → select it
      //   - from == cell             → deselect (stay in mode)
      //   - from != null, any cell   → attempt move; engine rejects illegal
      //                                targets with a `nope` event. Stay in
      //                                mode on nope so the player can pick
      //                                another target; exit on success.
      //   - from == null, empty cell → exit mode (unchanged behavior)
      if (moveMode) {
        if (moveMode.from == null) {
          if (state.board[cell] == null) {
            setMoveMode(null);
            return;
          }
          setMoveMode({ from: cell });
          return;
        }
        if (moveMode.from === cell) {
          setMoveMode({ from: null });
          return;
        }
        const from = moveMode.from;
        const target = state.board[cell];
        const tile = state.board[from];
        if (tile == null) {
          setMoveMode(null);
          return;
        }
        const legal =
          target == null
            ? true
            : Boolean(matchOn(bundle, state.board, cell, tile, state.n));
        if (!legal) {
          // Keep the source selected so the player can try another cell.
          // The engine would emit `nope` if we dispatched; skip the trip.
          return;
        }
        act({ type: "move", from, to: cell });
        setMoveMode(null);
        return;
      }
      // No tray tile selected: a bare tap on a full board tile promotes
      // it (1-input recipes — star → supernova, etc.). Non-promotable
      // tiles are inert on tap; long-press opens the info card instead,
      // mirroring how the tray works (tap = act, long-press = inspect).
      if (selectedSlot == null) {
        const target = state.board[cell];
        if (target == null) return;
        const canPromote = (bundle.byIngredient.get(target) ?? []).some(
          (r) => r.all.length === 1 && r.all[0] === target,
        );
        if (canPromote) act({ type: "promote", cell });
        return;
      }
      const target = state.board[cell];
      if (target == null) {
        act({
          type: "place",
          slot: selectedSlot.slot,
          cell,
          source: selectedSlot.source,
        });
      } else {
        act({
          type: "drop-on",
          slot: selectedSlot.slot,
          cell,
          source: selectedSlot.source,
        });
      }
    },
    [
      act,
      bundle,
      selectedSlot,
      state.board,
      state.crumb,
      state.hold,
      state.n,
      state.over,
      clearMode,
      moveMode,
      shoreMode,
      pluckMode,
    ],
  );

  // When a drag completed via drop or a long-press fired, we don't want
  // the trailing click to toggle selection. Set when either path consumes
  // the pointerup, cleared on the next pointerdown.
  const suppressClick = useRef(false);

  const onSlotTap = useCallback(
    (source: "tray" | "hold", slot: number) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      if (state.over) return;
      setSelectedSlot((s) =>
        s && s.source === source && s.slot === slot ? null : { source, slot },
      );
    },
    [state.over],
  );

  // Escape closes the top overlay in prototype order: info card, discovery
  // toast, age toast, hint toast, helpers menu, helper mode, selected tray
  // tile. Doesn't dismiss the choice picker (the engine is paused and
  // needs a decision).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Cancellable picker (promote) → back out and restore via snapshot.
      // Non-cancellable choosing stays modal.
      if (state.choosing?.cancellable) {
        act({ type: "cancel-choice" });
        return;
      }
      if (infoTile) {
        setInfoTile(null);
        setInfoCell(null);
        return;
      }
      if (discovery) {
        setDiscovery(null);
        return;
      }
      if (chapterToast) {
        setChapterToast(null);
        return;
      }
      if (hintToast) {
        setHintToast(null);
        return;
      }
      if (themeOpen) {
        setThemeOpen(false);
        return;
      }
      if (bookOpen) {
        setBookOpen(false);
        return;
      }
      if (soundOpen) {
        setSoundOpen(false);
        return;
      }
      if (helpersOpen) {
        setHelpersOpen(false);
        return;
      }
      if (moreOpen) {
        setMoreOpen(false);
        return;
      }
      if (clearMode) {
        setClearMode(false);
        return;
      }
      if (moveMode) {
        // First Escape drops the tap-selected source (if any); second
        // Escape exits the mode. Mirrors tray selection → mode exit.
        if (moveMode.from != null) setMoveMode({ from: null });
        else setMoveMode(null);
        return;
      }
      if (shoreMode) {
        setShoreMode(false);
        return;
      }
      if (pluckMode) {
        setPluckMode(false);
        return;
      }
      if (wipeConfirm) {
        setWipeConfirm(false);
        return;
      }
      if (endRunConfirm) {
        setEndRunConfirm(false);
        return;
      }
      if (selectedSlot != null) {
        setSelectedSlot(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    act,
    state.choosing,
    infoTile,
    discovery,
    chapterToast,
    hintToast,
    themeOpen,
    bookOpen,
    soundOpen,
    helpersOpen,
    moreOpen,
    clearMode,
    moveMode,
    shoreMode,
    pluckMode,
    wipeConfirm,
    endRunConfirm,
    selectedSlot,
  ]);

  // Drag state is held in a ref for the hot path (pointermove), mirrored
  // to React state only when the over-cell changes so cells can light up.
  const dragRef = useRef<{
    slot: number;
    source: "tray" | "hold" | "board";
    x0: number;
    y0: number;
    moved: boolean;
    tileWidth: number;
    holdTimer: number | null;
    overCell: number | null;
    overHold: boolean;
  } | null>(null);

  const endDrag = useCallback(() => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.holdTimer != null) window.clearTimeout(d.holdTimer);
    const snapshot = drag;
    setDrag(null);
    if (!d.moved) return; // tap: handled on click
    suppressClick.current = true;
    if (state.over) return;
    // Board-sourced drag = move helper. Drop on a valid destination fires
    // the `move` action; anything else is a snap-back (no state change).
    if (d.source === "board") {
      if (snapshot?.overCell != null && snapshot.overOk) {
        act({ type: "move", from: d.slot, to: snapshot.overCell });
      }
      setMoveMode(null);
      return;
    }
    // Drop onto the hold zone: tray → hold stashes; hold → hold is a no-op.
    if (snapshot?.overHold) {
      if (d.source === "tray") {
        act({ type: "hold", slot: d.slot });
      }
      return;
    }
    if (snapshot?.overCell != null && snapshot.overOk) {
      const cell = snapshot.overCell;
      const target = state.board[cell];
      if (target == null) {
        act({ type: "place", slot: d.slot, cell, source: d.source });
      } else {
        act({ type: "drop-on", slot: d.slot, cell, source: d.source });
      }
    } else {
      setSelectedSlot(null);
    }
  }, [act, drag, state.board, state.over]);

  // Capture the drop target under the pointer and whether a drop there is
  // valid. Returns the board cell (and whether a combine would form) OR a
  // hold-zone hit — never both.
  const captureOver = useCallback(
    (x: number, y: number): { cell: number | null; ok: boolean; hold: boolean } => {
      const el = document.elementFromPoint(x, y);
      const d = dragRef.current;
      if (d == null) return { cell: null, ok: false, hold: false };
      // Hold-zone hit: only accept from the tray and only if there's room.
      if (el?.closest("[data-cbholdzone]")) {
        if (d.source !== "tray") return { cell: null, ok: false, hold: false };
        const roomy = state.hold.some((v) => v == null);
        return { cell: null, ok: roomy, hold: true };
      }
      const cellEl = el?.closest("[data-cb]") as HTMLElement | null;
      if (!cellEl) return { cell: null, ok: false, hold: false };
      const cell = Number(cellEl.dataset.cb);
      const tile =
        d.source === "board"
          ? state.board[d.slot]
          : (d.source === "hold" ? state.hold : state.tray)[d.slot];
      if (tile == null) return { cell, ok: false, hold: false };
      // Board-sourced drag: the source cell is never a drop target.
      if (d.source === "board" && cell === d.slot) {
        return { cell, ok: false, hold: false };
      }
      const target = state.board[cell];
      const ok =
        target == null
          ? true
          : Boolean(matchOn(bundle, state.board, cell, tile, state.n));
      return { cell, ok, hold: false };
    },
    [bundle, state.board, state.hold, state.n, state.tray],
  );

  // Global pointermove / pointerup once a drag is in flight.
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved) {
        if (
          Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 7
        )
          return;
        d.moved = true;
        if (d.holdTimer != null) {
          window.clearTimeout(d.holdTimer);
          d.holdTimer = null;
        }
        if (d.source === "board") {
          // Promote: mark the source cell as moving so the Board styles it
          // like the tray's "selected" slot (dashed outline / lift).
          setMoveMode({ from: d.slot });
        } else {
          setSelectedSlot({ source: d.source, slot: d.slot });
        }
      }
      const over = captureOver(e.clientX, e.clientY);
      d.overCell = over.cell;
      d.overHold = over.hold;
      setDrag((cur) =>
        cur
          ? {
              ...cur,
              x: e.clientX,
              y: e.clientY,
              overCell: over.cell,
              overOk: over.ok,
              overHold: over.hold,
            }
          : cur,
      );
    };
    const onUp = () => endDrag();
    const onCancel = () => {
      const d = dragRef.current;
      if (d?.holdTimer != null) window.clearTimeout(d.holdTimer);
      dragRef.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [drag, endDrag, captureOver]);

  const onSlotPointerDown = useCallback(
    (
      slot: number,
      source: "tray" | "hold",
      e: React.PointerEvent<HTMLButtonElement>,
    ) => {
      const target = e.currentTarget;
      const rect = target.getBoundingClientRect();
      const tile = (source === "hold" ? state.hold : state.tray)[slot];
      if (tile == null) return;
      if (state.over) return;
      suppressClick.current = false;
      dragRef.current = {
        slot,
        source,
        x0: e.clientX,
        y0: e.clientY,
        moved: false,
        tileWidth: rect.width,
        holdTimer: null,
        overCell: null,
        overHold: false,
      };
      setDrag({
        slot,
        source,
        x: e.clientX,
        y: e.clientY,
        tileWidth: rect.width,
        overCell: null,
        overOk: false,
        overHold: false,
      });
      // 450ms long-press opens the detail card unless movement starts.
      const holdId = window.setTimeout(() => {
        const d = dragRef.current;
        if (!d || d.moved) return;
        setInfoTile(tile);
        setSelectedSlot(null);
        dragRef.current = null;
        setDrag(null);
        suppressClick.current = true;
      }, 450);
      dragRef.current.holdTimer = holdId;
    },
    [state.hold, state.tray, state.over],
  );

  // Board pointerdown handles two gestures:
  //
  //  - Move helper: arms a tentative drag; promotes to a real drag once
  //    the pointer moves past threshold (see useEffect pointermove at
  //    `d.moved`). A bare tap falls through to `onCellTap`, which handles
  //    tap-select / tap-target. Only armed when `moveMode.from == null`.
  //
  //  - Idle board (no helper mode, no tray selection): arms a 450ms
  //    long-press timer that opens the info card, mirroring the tray's
  //    "tap = act, long-press = inspect" grammar. The trailing click is
  //    suppressed so the promote in `onCellTap` doesn't also fire.
  const onCellPointerDown = useCallback(
    (cell: number, e: React.PointerEvent<HTMLButtonElement>) => {
      if (state.over) return;
      const tile = state.board[cell];
      if (tile == null) return;

      if (moveMode) {
        if (moveMode.from != null) return;
        const rect = e.currentTarget.getBoundingClientRect();
        suppressClick.current = false;
        dragRef.current = {
          slot: cell,
          source: "board",
          x0: e.clientX,
          y0: e.clientY,
          moved: false,
          tileWidth: rect.width,
          holdTimer: null,
          overCell: null,
          overHold: false,
        };
        setDrag({
          slot: cell,
          source: "board",
          x: e.clientX,
          y: e.clientY,
          tileWidth: rect.width,
          overCell: null,
          overOk: false,
          overHold: false,
        });
        return;
      }

      // Idle path: arm long-press. Shored tiles are always long-pressable
      // — even inside helper modes — because the action sheet is the only
      // way to release the shore or inspect the tile. For non-shored tiles
      // the usual rule applies: any helper mode or an active tray selection
      // claims the tap, so skip the long-press timer.
      const isShored = state.shored[cell];
      if (!isShored && (clearMode || shoreMode || pluckMode)) return;
      if (!isShored && selectedSlot != null) return;
      suppressClick.current = false;
      const x0 = e.clientX;
      const y0 = e.clientY;
      let armed = true;
      const cancel = () => {
        armed = false;
        if (timerId != null) window.clearTimeout(timerId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cancel);
        window.removeEventListener("pointercancel", cancel);
      };
      const onMove = (ev: PointerEvent) => {
        if (!armed) return;
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 7) cancel();
      };
      const timerId = window.setTimeout(() => {
        if (!armed) return;
        armed = false;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", cancel);
        window.removeEventListener("pointercancel", cancel);
        if (isShored) {
          setShoredSheetCell(cell);
        } else {
          setInfoTile(tile);
          setInfoCell(cell);
        }
        suppressClick.current = true;
      }, 450);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", cancel);
      window.addEventListener("pointercancel", cancel);
    },
    [
      moveMode,
      clearMode,
      shoreMode,
      pluckMode,
      selectedSlot,
      state.board,
      state.shored,
      state.over,
    ],
  );

  const onChoose = useCallback(
    (outputIndex: number) => {
      act({ type: "choose", outputIndex });
    },
    [act],
  );

  const findHint = useCallback((): HintResult | null => {
    const found = new Set(state.found);
    for (const id of collection.keys()) found.add(id);
    return pureFindHint(bundle, {
      board: state.board,
      size: state.n,
      tray: state.tray,
      hold: state.hold,
      chapter: state.chapter,
      found,
    });
  }, [
    bundle,
    state.chapter,
    state.n,
    state.board,
    state.tray,
    state.hold,
    state.found,
    collection,
  ]);

  const onHelper = useCallback(
    (
      which:
        | "hint"
        | "swap"
        | "clear"
        | "move"
        | "shore"
        | "pluck"
        | "pull"
        | "wipe"
        | "undo",
    ) => {
      setHelpersOpen(false);
      if (which === "pull") {
        if (state.pulls <= 0 || state.over) return;
        if (!state.hold.some((v) => v == null)) return;
        setClearMode(false);
        setMoveMode(null);
        setShoreMode(false);
        setPluckMode(false);
        setSelectedSlot(null);
        setHistoryOpen(true);
        return;
      }
      // Undo rewinds the last placement/drop/move. Blocked by the
      // engine when the last turn produced a discovery (so daily
      // scope stays safe from unlock-then-undo gaming).
      if (which === "undo") {
        if (state.undos <= 0 || !state.lastSnapshot || state.over) return;
        setClearMode(false);
        setMoveMode(null);
        setShoreMode(false);
        setPluckMode(false);
        setSelectedSlot(null);
        act({ type: "undo" });
        return;
      }
      // Entering move/clear/shore/pluck cancels selection and any opposing
      // mode.
      if (which === "clear") {
        if (state.clears <= 0 || state.over) return;
        setMoveMode(null);
        setShoreMode(false);
        setPluckMode(false);
        setSelectedSlot(null);
        setClearMode((m) => !m);
        return;
      }
      if (which === "move") {
        if (state.mv <= 0 || state.over) return;
        setClearMode(false);
        setShoreMode(false);
        setPluckMode(false);
        setSelectedSlot(null);
        setMoveMode((m) => (m ? null : { from: null }));
        return;
      }
      if (which === "shore") {
        if (state.shore <= 0 || state.over) return;
        setClearMode(false);
        setMoveMode(null);
        setPluckMode(false);
        setSelectedSlot(null);
        setShoreMode((m) => !m);
        return;
      }
      if (which === "pluck") {
        if (state.pluck <= 0 || state.over) return;
        // No point entering pluck mode with no room to stash a tile or
        // nothing to lift.
        if (!state.hold.some((v) => v == null)) return;
        if (!state.board.some((v) => v != null)) return;
        setClearMode(false);
        setMoveMode(null);
        setShoreMode(false);
        setSelectedSlot(null);
        setPluckMode((m) => !m);
        return;
      }
      if (which === "wipe") {
        if (!canWipe(state) || state.over) return;
        // Wipe is destructive: clears board and hold and spends every
        // helper charge (T-0564). Confirm first so a stray tap can't.
        setClearMode(false);
        setMoveMode(null);
        setShoreMode(false);
        setPluckMode(false);
        setSelectedSlot(null);
        setWipeConfirm(true);
        return;
      }
      if (which === "swap") {
        if (state.swaps <= 0) return;
        setClearMode(false);
        setMoveMode(null);
        setShoreMode(false);
        setPluckMode(false);
        act({ type: "swap" });
        return;
      }
      if (which === "hint") {
        if (state.hints <= 0 || state.over) return;
        const h = findHint();
        if (!h) return;
        act({ type: "hint" });
        setHintToast(h);
      }
    },
    [
      act,
      state.clears,
      state.mv,
      state.swaps,
      state.hints,
      state.shore,
      state.pluck,
      state.pulls,
      state.chapter,
      state.hold,
      state.board,
      state.undos,
      state.lastSnapshot,
      state.over,
      findHint,
    ],
  );

  const preview = useMemo(() => {
    // Move helper tap-select: once a board source is picked, feed it to the
    // preview so destinations light up like tray/hold selection does.
    if (moveMode && moveMode.from != null && !drag) {
      return computePreview(
        bundle,
        state,
        { source: "board", cell: moveMode.from },
        collection.keys(),
      );
    }
    return computePreview(bundle, state, selectedSlot, collection.keys());
  }, [bundle, state, selectedSlot, collection, moveMode, drag]);

  // Merged "known" set for UI affordances (preview glow, info card goes-into
  // list, choice picker ordering). Signed-in players carry their lifetime
  // collection in here; signed-out players only have this-game finds.
  const knownIds = useMemo(() => {
    const s = new Set<string>(state.found);
    for (const id of collection.keys()) s.add(id);
    return s;
  }, [state.found, collection]);

  // Reactions — subscribe to just the recipe/item ids the active overlays
  // need. Keeps the GET small per round-trip. The hook stabilises id lists
  // internally so passing fresh arrays each render is cheap.
  const reactionRecipeIds = useMemo(() => {
    const ids = new Set<string>();
    // Tutorial tiles are local-only (T-0400): nothing to vote on.
    if (state.mode === "tutorial") return [];
    if (discovery?.recipeId) ids.add(discovery.recipeId);
    if (infoTile) {
      for (const r of bundle.recipes) {
        if (r.out === infoTile && r.id) ids.add(r.id);
      }
    }
    return [...ids];
  }, [discovery, infoTile, bundle.recipes, state.mode]);
  const reactionItemIds = useMemo(
    () => (infoTile && state.mode !== "tutorial" ? [infoTile] : []),
    [infoTile, state.mode],
  );
  const {
    recipeReactions,
    itemReactions,
    authed: reactionsAuthed,
    vote: voteReaction,
  } = useReactions({
    recipeIds: reactionRecipeIds,
    itemIds: reactionItemIds,
  });

  // Per-item mastery for everything the player has made this run. Computed
  // against `knownIds` so the denominator only ever includes recipe variants
  // whose ingredients the player has already seen — admins adding a new
  // upstream variant can't retroactively drop a player's mastery count.
  // Fast mode has no collection or mastery; return an empty map so the
  // Shelf renders no mastery/progress badges.
  const mastery = useMemo(() => {
    const m = new Map<string, MasteryInfo>();
    if (state.mode === "fast") return m;
    for (const id of state.found) {
      const made = collectionSignatures.get(id);
      m.set(id, computeMastery(bundle, id, knownIds, made ?? new Set()));
    }
    return m;
  }, [state.found, state.mode, bundle, knownIds, collectionSignatures]);

  // "Last chance": the board is full, no combine can be finished from
  // tray/holds, but a helper spend (mv/swap/clear/pluck/wipe) could still
  // produce one. A board with empty cells isn't a dead end — the player can
  // keep placing tiles — so we gate on full-board here.
  const lastChanceLive = useMemo(() => {
    if (state.over) return false;
    const boardFull = state.board.every((v) => v != null);
    if (!boardFull) return false;
    if (hasOrganicFinishingMove(state, bundle)) return false;
    return hasHelperMove(state, bundle);
  }, [state, bundle]);
  // Admin preview overrides the live state, so the toggle demos the full
  // end-to-end experience (dialog + board styling) regardless of position.
  const lastChance = lastChanceLive || (admin && previewLastChance);

  // Fire the dialog on every transition into `lastChance`. Edge-triggered:
  // we only open on the false → true flip, so leaving and re-entering the
  // state (e.g. swap into a new dead end) gives a fresh alert.
  const [lastChanceOpen, setLastChanceOpen] = useState(false);
  const prevLastChanceRef = useRef(false);
  useEffect(() => {
    if (lastChance && !prevLastChanceRef.current) setLastChanceOpen(true);
    prevLastChanceRef.current = lastChance;
  }, [lastChance]);

  const activeAgeBanner = newAgeBanner[state.theme];
  const dismissAgeBanner = () => {
    const curr = bundles[state.theme].theme.ages.length;
    saveSeenAges(state.theme, curr);
    setNewAgeBanner((prev) => {
      const next = { ...prev };
      delete next[state.theme];
      return next;
    });
  };

  // Recipes whose ingredients are all currently on board/tray/hold — the
  // ambient "what can I do right now" signal surfaced by ReachableColumn.
  // Pure read of state; nothing here feeds back into the engine.
  const reachable = useMemo(
    () => reachableNow(bundle, state.board, state.tray, state.hold),
    [bundle, state.board, state.tray, state.hold],
  );
  const [reachableActiveId, setReachableActiveId] = useState<string | null>(null);
  const foundSet = useMemo(() => new Set(state.found), [state.found]);
  // Any time the reachable set changes, the previously active recipe may no
  // longer be reachable — clear the highlight so it doesn't lie about the
  // board.
  useEffect(() => {
    if (reachableActiveId && !reachable.some((r) => r.id === reachableActiveId)) {
      setReachableActiveId(null);
    }
  }, [reachable, reachableActiveId]);
  // Where the active recipe's ingredients are: board cells first, then
  // tray and hold slots (T-0397: a recipe whose ingredients sat only in the
  // tray or hold used to highlight nothing, so tapping it seemed dead).
  const reachableHighlight = useMemo(() => {
    if (!reachableActiveId) return null;
    const r = reachable.find((x) => x.id === reachableActiveId);
    if (!r) return null;
    const need = new Map<string, number>();
    for (const ing of r.all) need.set(ing, (need.get(ing) ?? 0) + 1);
    const take = (list: ReadonlyArray<string | null>) => {
      const hit = new Set<number>();
      list.forEach((v, i) => {
        if (!v) return;
        const n = need.get(v) ?? 0;
        if (n > 0) {
          hit.add(i);
          need.set(v, n - 1);
        }
      });
      return hit;
    };
    return { board: take(state.board), tray: take(state.tray), hold: take(state.hold) };
  }, [reachable, reachableActiveId, state.board, state.tray, state.hold]);
  const reachableHighlightCells = reachableHighlight?.board ?? null;

  // First time a player lands in a mode, explain it (T-0402). Waits for
  // the board to load and for the tutorial and other sheets to be gone.
  const [modeIntro, setModeIntro] = useState<"endless" | "fast" | "daily" | null>(null);
  const sheetOpen =
    themeOpen || bookOpen || soundOpen || helpOpen || agesOpen || overCardOpen ||
    historyOpen || infoTile != null || feedback !== null || tutorialNudgeOpen;
  useEffect(() => {
    // The daily's start sheet comes first; the intro follows Start.
    if (!loaded || dailyStartPending || tut || modeIntro || sheetOpen) return;
    // New players get the tutorial offer first; the intro waits until
    // they've played or dismissed it.
    if (!userHasSeenTutorial && !hasSeenTutorialLocal()) return;
    const m = state.mode;
    if (m !== "endless" && m !== "fast" && m !== "daily") return;
    if (modeIntroSeen(m)) return;
    // Mount-time resume can pass through other modes; only explain the
    // one the player settles in.
    const t = window.setTimeout(() => setModeIntro(m), 700);
    return () => window.clearTimeout(t);
  }, [loaded, dailyStartPending, tut, modeIntro, sheetOpen, state.mode, userHasSeenTutorial]);

  /* ---- Tutorial controller (T-0400) ---- */
  const onRails = tut != null && state.mode === "tutorial";
  const [tutDock, setTutDock] = useState<HTMLDivElement | null>(null);
  // Sheets size themselves to stop below the docked coach (globals.css).
  useEffect(() => {
    if (!onRails) return;
    document.body.classList.add("cbtut-active");
    return () => document.body.classList.remove("cbtut-active");
  }, [onRails]);
  // UI events a step can wait on.
  const tutSignal = useCallback((sig: TutorialSignal, item?: string | null) => {
    setTut((p) => (p ? signalStep(p, sig, item) : p));
  }, []);
  useEffect(() => {
    if (infoTile) tutSignal("card-open", infoTile);
  }, [infoTile, tutSignal]);
  useEffect(() => {
    if (helpersOpen) tutSignal("helpers-open");
  }, [helpersOpen, tutSignal]);
  useEffect(() => {
    if (moveMode) tutSignal("move-mode");
  }, [moveMode, tutSignal]);
  useEffect(() => {
    if (shoreMode) tutSignal("shore-mode");
  }, [shoreMode, tutSignal]);
  useEffect(() => {
    if (historyOpen) tutSignal("history-open");
  }, [historyOpen, tutSignal]);
  // Fires on close, and straight away if the card is already gone (or never
  // showed) when the step starts, so the step can't wait forever.
  useEffect(() => {
    if (!discovery) tutSignal("discovery-closed");
  }, [discovery, tut, tutSignal]);
  useEffect(() => {
    if (moreOpen) tutSignal("more-open");
  }, [moreOpen, tutSignal]);
  useEffect(() => {
    if (bookOpen) tutSignal("book-open");
  }, [bookOpen, tutSignal]);
  useEffect(() => {
    if (reachableActiveId) tutSignal("recipe-chip");
  }, [reachableActiveId, tutSignal]);
  // Leaving tutorial mode any other way (mode picker) ends the tutorial.
  useEffect(() => {
    if (tut && state.mode !== "tutorial") {
      setTut(null);
      preTutorial.current = null;
    }
  }, [tut, state.mode]);
  // The current step's tiles and cells, outlined on the board.
  const tutHl = useMemo(() => {
    if (!onRails) return null;
    // On rails, tray and hold tiles a step doesn't name stay locked, so
    // an info or signal step (no `hl`) locks them all.
    const h = currentStep(tut)?.hl?.(state) ?? {};
    return {
      board: new Set(h.board ?? []),
      tray: new Set(h.tray ?? []),
      hold: new Set(h.hold ?? []),
      history: h.history?.[0] ?? null,
    };
  }, [onRails, tut, state]);
  const resetTutUi = useCallback(() => {
    setHelpersOpen(false);
    setMoveMode(null);
    setShoreMode(false);
    setClearMode(false);
    setPluckMode(false);
    setHistoryOpen(false);
    setMoreOpen(false);
    setBookOpen(false);
    setInfoTile(null);
    setSelectedSlot(null);
    setReachableActiveId(null);
    setDiscovery(null);
    setHintToast(null);
    setChapterToast(null);
    setTutNudge(0);
  }, []);
  const endTutorial = useCallback(
    (openPicker: boolean) => {
      resetTutUi();
      setTut(null);
      const prev = preTutorial.current;
      preTutorial.current = null;
      setState(
        prev ?? newGame(activeTheme, bundles[activeTheme], { size: 6 }).state,
      );
      dismissTutorialNudge();
      if (openPicker || !prev) setThemeOpen(true);
    },
    [resetTutUi, activeTheme, bundles, dismissTutorialNudge],
  );
  const tutNext = useCallback(() => {
    if (!tut) return;
    const lesson = LESSONS[tut.lesson];
    if (tut.step + 1 < lesson.steps.length) {
      setDiscovery(null);
      setTut(advanceStep({ lesson: tut.lesson, step: tut.step + 1 }, state));
      return;
    }
    setTutDone((d) => new Set(d).add(tut.lesson));
    if (tut.lesson + 1 < LESSONS.length) {
      resetTutUi();
      setState(lessonState(tut.lesson + 1, state.theme));
      setTut({ lesson: tut.lesson + 1, step: 0 });
      return;
    }
    endTutorial(true);
  }, [tut, state, resetTutUi, endTutorial]);
  // Back within a lesson (T-0447): the board as it was when each step of
  // the current lesson began, so going back undoes the moves since.
  // Reducer states are never mutated, so keeping references is safe.
  const tutSnaps = useRef<{ lesson: number; byStep: Map<number, GameState> } | null>(null);
  useEffect(() => {
    if (!tut) {
      tutSnaps.current = null;
      return;
    }
    if (!tutSnaps.current || tutSnaps.current.lesson !== tut.lesson) {
      tutSnaps.current = { lesson: tut.lesson, byStep: new Map() };
    }
    const snaps = tutSnaps.current.byStep;
    if (!snaps.has(tut.step)) snaps.set(tut.step, state);
  }, [tut, state]);
  const tutBack = useCallback(
    (wanted: number) => {
      if (!tut || wanted >= tut.step) return;
      const snaps = tutSnaps.current;
      if (!snaps || snaps.lesson !== tut.lesson) return;
      const k = backTarget(tut.lesson, wanted);
      const snap = snaps.byStep.get(k);
      if (!snap) return;
      for (const step of [...snaps.byStep.keys()]) if (step > k) snaps.byStep.delete(step);
      resetTutUi();
      setState(snap);
      setTut({ lesson: tut.lesson, step: k });
    },
    [tut, resetTutUi],
  );
  const tutJump = useCallback(
    (i: number) => {
      tutSnaps.current = null;
      // Replaying from a lesson's last step counts it as finished.
      if (tut && tut.step === LESSONS[tut.lesson].steps.length - 1) {
        setTutDone((d) => new Set(d).add(tut.lesson));
      }
      resetTutUi();
      setState(lessonState(i, state.theme));
      setTut({ lesson: i, step: 0 });
    },
    [tut, state.theme, resetTutUi],
  );

  return (
    <div className={`cbwrap${onRails ? " cbtut-on" : ""}`}>
      <div id="cb" className={state.over ? "cbdone" : undefined}>
        <TopBar
          state={state}
          fx={fx}
          best={
            (state.mode === "fast" ? fastBest : best)[state.theme] ?? 0
          }
          onTheme={() => setThemeOpen(true)}
          dailyPending={
            dailyPendingLocal &&
            dailyEnabled &&
            !dailyManifestEmpty &&
            !state.daily &&
            state.mode !== "tutorial"
          }
          moreOpen={moreOpen}
          moreGuide={onRails && currentStep(tut)?.spot === "book"}
          soundOn={sound.music !== "off" || sound.sfxPack !== "off"}
          signedIn={signedIn}
          isAdmin={admin}
          canEndRun={state.score > 0}
          onToggleMore={() => setMoreOpen((o) => !o)}
          onBook={() => {
            setMoreOpen(false);
            setBookOpen(true);
          }}
          onSound={() => {
            setMoreOpen(false);
            setSoundOpen(true);
          }}
          onDebug={() => {
            setMoreOpen(false);
            setExperimentsOpen(true);
          }}
          onHelp={() => {
            setMoreOpen(false);
            setHelpOpen(true);
          }}
          onIntro={() => {
            setMoreOpen(false);
            startTutorial();
          }}
          onFeedback={() => {
            setMoreOpen(false);
            setFeedback({ type: "suggest_item", payload: {} });
          }}
          onEndRun={
            (state.mode === "endless" ||
              state.mode === "fast" ||
              state.mode === "daily") &&
            !state.over
              ? () => {
                  setMoreOpen(false);
                  setEndRunConfirm(true);
                }
              : undefined
          }
        />
        <TipLine
          state={state}
          hasSelection={selectedSlot != null}
          preview={preview}
          clearMode={clearMode}
          moveMode={moveMode}
          shoreMode={shoreMode}
          pluckMode={pluckMode}
        />
        {onRails ? (
          // The coach card docks here for the whole tutorial (T-0405), in
          // place of the chapter bar, so it never moves or covers a target.
          <>
            <div className="cbtut-dock" ref={setTutDock} />
            {/* The missions lesson (T-0464) teaches the strip itself. */}
            {state.missions && (
              <ChapterBar state={state} bundle={bundle} onAges={() => setAgesOpen(true)} />
            )}
          </>
        ) : (
          <ChapterBar
            state={state}
            bundle={bundle}
            onAges={() => setAgesOpen(true)}
          />
        )}
        {/* The missions lesson shows the strip instead (keeps the tray on screen). */}
        {!(onRails && state.missions) && (
          <HistoryRow
            state={state}
            bundle={bundle}
            fx={fx}
            newUnlocks={newUnlocks}
            onInfo={(id) => setInfoTile(id)}
            onOpenHistory={() => {
              setClearMode(false);
              setMoveMode(null);
              setShoreMode(false);
              setPluckMode(false);
              setSelectedSlot(null);
              setHistoryOpen(true);
            }}
          />
        )}
        {(!loaded || dailyStartPending) && (
          <BoardPlaceholder size={6} traySlots={3} holdSlots={3} />
        )}
        {loaded && !dailyStartPending && (
        <>
        <div className="cbboardrow">
        <BoardErrorBoundary>
          <Board
            state={state}
            bundle={bundle}
            fx={
              state.choosing
                ? {
                    ...fx,
                    fuse: new Set([
                      ...(fx.fuse ?? []),
                      ...state.choosing.cells,
                    ]),
                  }
                : fx
            }
            preview={preview}
            dragOver={drag ? { cell: drag.overCell, ok: drag.overOk } : null}
            clearMode={clearMode}
            moveMode={moveMode}
            shoreMode={shoreMode}
            pluckMode={pluckMode}
            lastChance={lastChance}
            highlightCells={tutHl ? tutHl.board : reachableHighlightCells}
            onCellTap={onCellTap}
            onCellPointerDown={onCellPointerDown}
          />
        </BoardErrorBoundary>
        <ReachableColumn
          bundle={bundle}
          recipes={reachable}
          found={foundSet}
          activeRecipeId={reachableActiveId}
          onChipTap={(r) =>
            setReachableActiveId((cur) => (cur === r.id ? null : r.id))
          }
        />
        </div>
        {lastChance && !state.over && (
          <button
            type="button"
            className="cblastchance-finish"
            onClick={() => act({ type: "finish" })}
          >
            Finish now
          </button>
        )}
        <Hold
          state={state}
          bundle={bundle}
          active={Boolean(drag?.overHold)}
          activeOk={Boolean(drag?.overHold && drag.overOk)}
          dragging={Boolean(drag)}
          selected={selectedSlot}
          onSlotTap={onSlotTap}
          onSlotPointerDown={onSlotPointerDown}
          helpersOpen={helpersOpen}
          clearMode={clearMode}
          moveMode={moveMode != null}
          shoreMode={shoreMode}
          pluckMode={pluckMode}
          onToggleHelpers={() => {
            // If a mode is active, the button is Cancel: exit the mode.
            if (clearMode) {
              setClearMode(false);
              return;
            }
            if (moveMode) {
              setMoveMode(null);
              return;
            }
            if (shoreMode) {
              setShoreMode(false);
              return;
            }
            if (pluckMode) {
              setPluckMode(false);
              return;
            }
            setHelpersOpen((o) => !o);
          }}
          onHelper={onHelper}
          helperGuide={onRails ? currentStep(tut)?.menu ?? null : null}
          highlight={tutHl ? tutHl.hold : reachableHighlight?.hold ?? null}
          lock={tutHl != null}
          trailing={
            <RecipesButton
              bundle={bundle}
              recipes={reachable}
              found={foundSet}
              activeRecipeId={reachableActiveId}
              onChipTap={(r) =>
                setReachableActiveId((cur) => (cur === r.id ? null : r.id))
              }
              onClose={() => setReachableActiveId(null)}
            />
          }
          onHoldTap={() => {
            // A trailing click from a completed drag (drop onto hold)
            // must not re-fire the hold action.
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            if (selectedSlot?.source !== "tray") return;
            if (!state.hold.some((v) => v == null)) return;
            act({ type: "hold", slot: selectedSlot.slot });
            setSelectedSlot(null);
          }}
        />
        <Tray
          state={state}
          bundle={bundle}
          highlight={tutHl ? tutHl.tray : reachableHighlight?.tray ?? null}
          lock={tutHl != null}
          selected={selectedSlot}
          onSlotTap={onSlotTap}
          onSlotPointerDown={onSlotPointerDown}
        />
        </>
        )}
        {state.choosing && (
          <ChoicePicker
            state={state}
            bundle={bundle}
            known={knownIds}
            onChoose={onChoose}
            onCancel={() => act({ type: "cancel-choice" })}
          />
        )}
        {dailyStartPending && state.daily && !state.over && (
          <ResponsiveSheet
            open
            // Commitment gate: scrim click + Escape are disabled so a
            // stray tap can't skip the player past the manifest preview
            // (and silently start their clock). The only way forward is
            // the Start button below. The board behind the scrim is
            // covered by the shimmer skeleton (see `loaded` gate below)
            // so the player can't peek at the tray before committing.
            onDismiss={confirmStartDaily}
            dismissOnScrim={false}
            ariaLabel="Start today's daily"
            className="cbresult cbstartdaily"
          >
            <span className="k">Daily · {state.daily}</span>
            {state.manifest && state.manifest.length > 0 ? (
              <>
                <b className="big">Find these {state.manifest.length}</b>
                <span className="sub">
                  Tap Start when you&apos;re ready.
                </span>
                <ManifestGrid
                  manifest={state.manifest}
                  manifestFound={[]}
                  bundle={bundle}
                />
                {state.bonus && state.bonus.length > 0 && (
                  <>
                    <p className="cbmanifest-label">
                      Bonus · optional, harder, just for the stars
                    </p>
                    <ManifestGrid
                      manifest={state.bonus}
                      manifestFound={[]}
                      bundle={bundle}
                      variant="bonus"
                    />
                  </>
                )}
              </>
            ) : (
              <>
                <b className="big">Ready?</b>
                <span className="sub">Tap Start when you&apos;re ready.</span>
              </>
            )}
            <NextDailyCountdown />

            <ButtonGroup>
              <button
                type="button"
                className="cbh"
                onClick={cancelStartDaily}
              >
                Not ready
              </button>
              <button
                type="button"
                className="cbh"
                onClick={confirmStartDaily}
              >
                Start
              </button>
            </ButtonGroup>
          </ResponsiveSheet>
        )}
        {state.over && overCardOpen && (
          <GameOverCard
            state={state}
            bundle={bundle}
            collection={collection}
            best={
              (state.mode === "fast" ? fastBest : best)[state.theme] ?? 0
            }
            currentUserHandle={currentUserHandle}
            authed={collectionAuthed}
            themeCompletion={currentThemeCompletion}
            durationMs={state.daily ? dailyDurationMs : null}
            finishing={run.finishing}
            isAdmin={admin}
            onClose={() => setOverCardOpen(false)}
            onPlayAgain={() => {
              // From a finished daily, "Play endless" starts a fresh
              // endless game. From endless, start another endless.
              const nextTheme = state.theme;
              const nextDaily = null;
              setState(
                newGame(nextTheme, bundles[nextTheme], {
                  daily: nextDaily,
                  seed: freshEndlessSeed(),
                  size: 6,
                  starterPool: endlessStarterPool(nextTheme),
                  lifetimeKnown: endlessLifetime(),
                }).state,
              );
              resetTransient();
            }}
            onShare={async () => {
              const text = state.daily
                ? dailyShareText(state.daily, state, bundle)
                : state.mode === "fast"
                  ? fastShareText(state, bundle)
                  : endlessShareText(state, bundle);
              await shareText(text);
            }}
            onReplayDaily={admin && state.daily ? replayDaily : undefined}
          />
        )}
        {state.over && !overCardOpen && !state.debug && (
          <div className="cbresultsrow">
            <ButtonGroup size="tight" align="start">
              <button
                type="button"
                className="cbh cbresults"
                onClick={() => setOverCardOpen(true)}
              >
                Results
              </button>
              <button
                type="button"
                className="cbh"
                onClick={async () => {
                  const payload = state.daily
                    ? dailyShareText(state.daily, state, bundle)
                    : state.mode === "fast"
                      ? fastShareText(state, bundle)
                      : endlessShareText(state, bundle);
                  await shareText(payload);
                }}
              >
                Share
              </button>
            </ButtonGroup>
          </div>
        )}
        {/* All board toasts share one stacked column (T-0486), listed
            top-first by priority: the chapter celebration leads. Chapter
            toasts are endless-only. Daily runs are target-list ended
            (fit in ~15 min) so the chapter-up celebration + the
            mount-time "has emerged" banner are both noise for a daily
            player. Fast is also suppressed since fast has no bands. */}
        <ToastStack>
          {chapterToast && (state.mode === "endless" || state.mode === "tutorial") && !state.daily && (
            <ChapterToast
              key="chapter"
              toast={chapterToast}
              levels={state.missions != null}
              bundle={bundle}
              onDismiss={() => setChapterToast(null)}
            />
          )}
          {discovery && (
            <DiscoveryToast
              key="discovery"
              discovery={discovery}
              bundle={bundle}
              onDismiss={() => setDiscovery(null)}
              reaction={
                discovery.recipeId
                  ? recipeReactions.get(discovery.recipeId)
                  : undefined
              }
              onReact={
                // Tutorial recipes are local-only (T-0400): no votes/reports.
                discovery.recipeId && state.mode !== "tutorial"
                  ? (value) => voteReaction("recipe", discovery.recipeId!, value)
                  : undefined
              }
              authed={reactionsAuthed}
              onReport={state.mode === "tutorial" ? undefined : () => {
                const inputs = discovery.recipe
                  .map((id) => bundle.items.get(id)?.name)
                  .filter((n): n is string => Boolean(n));
                const outItem = bundle.items.get(discovery.out);
                setFeedback({
                  type: "report",
                  payload: {
                    category: "recipe_wrong",
                    itemId: discovery.out,
                    recipeInputs: inputs,
                    ...(outItem ? { itemName: outItem.name } : {}),
                  },
                });
                setDiscovery(null);
              }}
            />
          )}
          {hintToast && (
            <HintToast
              key="hint"
              hint={hintToast}
              bundle={bundle}
              onDismiss={() => setHintToast(null)}
            />
          )}
          {dailyNotice && (
            <DailyNoticeToast
              key="daily-notice"
              notice={dailyNotice}
              onDismiss={() => setDailyNotice(null)}
            />
          )}
          {activeAgeBanner && state.mode === "endless" && !state.daily && (
            <AgePromoToast
              key="age-promo"
              ageName={activeAgeBanner}
              onDismiss={dismissAgeBanner}
            />
          )}
        </ToastStack>
        {historyOpen && !state.over && (
          <HistorySheet
            state={state}
            bundle={bundle}
            onSelect={(id) => {
              setHistoryOpen(false);
              setInfoTile(id);
            }}
            onDismiss={() => setHistoryOpen(false)}
            guide={tutHl?.history ?? null}
            newUnlocks={newUnlocks}
          />
        )}
        {themeOpen && (
          <ModeThemePicker
            currentMode={state.mode}
            currentDaily={state.daily}
            currentTheme={state.theme}
            dailyEnabled={dailyEnabled}
            dailyManifestEmpty={dailyManifestEmpty}
            themes={publishedThemes}
            completedThemes={completedThemeCodes}
            dailyDone={!!dailyDone}
            onShareDaily={shareDaily}
            onStartTutorial={startTutorial}
            tutorialSeen={userHasSeenTutorial || hasSeenTutorialLocal()}
            currentScore={state.score}
            onRestart={() => {
              setThemeOpen(false);
              // C43: bank a run that has a score before restarting, so a
              // restart never throws points away. Server-backed runs wait
              // for /finish to land (the effect below) so the new run
              // can't race the old one's finish.
              if (state.score > 0 && !state.over) {
                if (run.serverBacked) {
                  restartAfterFinishRef.current = true;
                  act({ type: "finish" });
                  return;
                }
                act({ type: "finish" });
              }
              restartTheme(state.theme, state.mode);
            }}
            onDismiss={() => setThemeOpen(false)}
            onConfirm={(nextMode, nextTheme) => {
              setThemeOpen(false);
              // Daily: always goes to the configured host theme; the board
              // already has the right bundle shipped.
              if (nextMode === "daily") {
                startDaily();
                return;
              }
              // Same theme? Switch mode in-place without a reload.
              if (nextTheme === activeTheme) {
                if (nextMode === "fast") startFast(nextTheme);
                else switchTheme(nextTheme);
                return;
              }
              // Theme changed — reload so the server builds the right
              // per-theme bundles. Preserve mode via the URL.
              const sp = new URLSearchParams();
              sp.set("t", nextTheme);
              if (nextMode === "fast") sp.set("m", "fast");
              window.location.href = `/combine?${sp.toString()}`;
            }}
          />
        )}
        {bookOpen && (
          <CollectionBook
            bundle={bundle}
            state={state}
            collection={collection}
            signatures={collectionSignatures}
            newUnlocks={newUnlocks}
            authed={collectionAuthed}
            authPending={collectionPending}
            themeCompletion={currentThemeCompletion}
            onCompletionRecorded={(row) => {
              setThemeCompletions((prev) => {
                // Replace prior row for this theme+version, else append.
                const i = prev.findIndex(
                  (r) =>
                    r.themeCode === row.themeCode &&
                    r.completedVersion === row.completedVersion,
                );
                if (i >= 0) {
                  const next = prev.slice();
                  next[i] = row;
                  return next;
                }
                return [...prev, row];
              });
            }}
            onInfo={(id) => setInfoTile(id)}
            onAcknowledge={(id) => {
              if (!newUnlocks.has(id)) return;
              const changed = clearNewUnlock(collectionScope, id);
              if (!changed) return;
              setNewUnlocks((prev) => {
                if (!prev.has(id)) return prev;
                const next = new Set(prev);
                next.delete(id);
                return next;
              });
            }}
            onDismiss={() => setBookOpen(false)}
          />
        )}
        {agesOpen && (
          <JourneySheet
            state={state}
            bundle={bundle}
            onInfo={(id) => setInfoTile(id)}
            onDismiss={() => setAgesOpen(false)}
          />
        )}
        {shoredSheetCell != null && (
          <ShoredTileSheet
            item={(() => {
              const id = state.board[shoredSheetCell];
              return id ? bundle.items.get(id) ?? null : null;
            })()}
            onRelease={() => {
              const c = shoredSheetCell;
              setShoredSheetCell(null);
              act({ type: "unshore", cell: c });
            }}
            onInfo={() => {
              const c = shoredSheetCell;
              const t = state.board[c];
              setShoredSheetCell(null);
              if (t) {
                setInfoTile(t);
                setInfoCell(c);
              }
            }}
            onDismiss={() => setShoredSheetCell(null)}
          />
        )}
        {infoTile && (
          <DetailCard
            tileId={infoTile}
            bundle={bundle}
            known={knownIds}
            howMade={state.howMade}
            madeSignatures={collectionSignatures.get(infoTile) ?? EMPTY_SIG_SET}
            mastery={mastery.get(infoTile)}
            itemReactions={itemReactions}
            onVoteReaction={state.mode === "tutorial" ? undefined : voteReaction}
            reactionsAuthed={reactionsAuthed}
            pull={
              hasHistory(state.mode) &&
              !state.over &&
              state.history.includes(infoTile) &&
              !bundle.terminal.has(infoTile)
                ? {
                    left: state.pulls,
                    blocked:
                      state.pulls <= 0
                        ? "No pulls left. Making new things earns more."
                        : !state.hold.some((v) => v == null)
                          ? "Your hold is full. Place something from it first."
                          : bundle.tools.has(infoTile) &&
                              [...state.board, ...state.tray, ...state.hold].includes(infoTile)
                            ? "This tool is already in play."
                            : null,
                    guide: onRails && currentStep(tut)?.spot === "pull",
                    onPull: () => {
                      const id = infoTile;
                      setInfoTile(null);
                      setInfoCell(null);
                      act({ type: "pull", item: id });
                    },
                  }
                : undefined
            }
            onDismiss={() => {
              setInfoTile(null);
              setInfoCell(null);
            }}
            onReport={state.mode === "tutorial" ? undefined : () => {
              const id = infoTile;
              setInfoTile(null);
              setInfoCell(null);
              const it = bundle.items.get(id);
              setFeedback({
                type: "report",
                payload: {
                  category: "item_wrong",
                  itemId: id,
                  ...(it ? { recipeInputs: [it.name] } : {}),
                },
              });
            }}
            onReportRecipe={state.mode === "tutorial" ? undefined : (ingredients) => {
              const id = infoTile;
              setInfoTile(null);
              setInfoCell(null);
              const it = bundle.items.get(id);
              const inputs = ingredients
                .map((pid) => bundle.items.get(pid)?.name)
                .filter((n): n is string => Boolean(n));
              setFeedback({
                type: "report",
                payload: {
                  category: "recipe_wrong",
                  itemId: id,
                  recipeInputs: inputs,
                  ...(it ? { itemName: it.name } : {}),
                },
              });
            }}
          />
        )}
        {soundOpen && (
          <SoundMenu
            value={sound}
            onChange={(next) => {
              setSound(next);
              saveSound(next);
              // Confirmation ping when SFX comes back on (off → anything).
              // Also fires when switching between packs mid-session so the
              // player hears the new voice immediately.
              const wasOff = sound.sfxPack === "off";
              const nowOn = next.sfxPack !== "off";
              const packChanged = sound.sfxPack !== next.sfxPack;
              if ((wasOff && nowOn) || (packChanged && nowOn)) playFx("place");
            }}
            onDismiss={() => setSoundOpen(false)}
          />
        )}
        {experimentsOpen && (
          <DebugPanel
            onDismiss={() => setExperimentsOpen(false)}
            debugToolsOn={debugToolsOn}
            onToggleDebugTools={toggleDebugTools}
          />
        )}
        <HowToPlay
          open={helpOpen}
          onClose={() => setHelpOpen(false)}
          gameLabel={`Combine · ${bundle.theme.name}`}
          {...combineHowToPlay(state.mode === "tutorial" ? "endless" : state.mode, state.missions != null)}
        />
        {onboardOpen && (
          <OnboardingDemo onDismiss={() => setOnboardOpen(false)} />
        )}
        {legacyFinalizeNotice && (
          <div className="cbtut-nudge" role="status">
            <div className="cbtut-nudge-inner">
              <span className="cbtut-nudge-body">
                Your run was banked — the game got an update. Starting a fresh
                run on the new rules.
              </span>
              <div className="cbtut-nudge-actions">
                <button
                  type="button"
                  className="cbh"
                  onClick={() => setLegacyFinalizeNotice(false)}
                  aria-label="Dismiss update notice"
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Pinned to the top so it never covers the tray, and hidden once
            the player starts placing tiles (T-0397). */}
        {tutorialNudgeOpen && !tut && (state.moves === 0 || state.over) && (
          <div className="cbtut-nudge cbtut-nudge-top" role="status">
            <div className="cbtut-nudge-inner">
              <span className="cbtut-nudge-body">
                New to Combine? Play a short guided tutorial.
              </span>
              <div className="cbtut-nudge-actions">
                <button
                  type="button"
                  className="cbh cbh-primary"
                  onClick={startTutorial}
                >
                  Try it
                </button>
                <button
                  type="button"
                  className="cbh"
                  onClick={dismissTutorialNudge}
                  aria-label="Dismiss tutorial nudge"
                >
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}
        {modeIntro && (
          <ModeIntro
            mode={modeIntro}
            onDismiss={() => {
              markModeIntroSeen(modeIntro);
              setModeIntro(null);
            }}
          />
        )}
        <TutorialOverlay
          pos={onRails ? tut : null}
          dock={tutDock}
          state={state}
          nudge={tutNudge}
          paused={
            // Pause only for blocking modals that own the player's full
            // attention. The picker, history and info card are part of
            // the lessons, so the coach stays up over them (and the
            // collection, in the lesson that opens it).
            (bookOpen && !(onRails && LESSONS[tut.lesson].id === "collection")) ||
            soundOpen ||
            experimentsOpen ||
            helpOpen ||
            agesOpen ||
            onboardOpen ||
            wipeConfirm ||
            overCardOpen ||
            themeOpen ||
            feedback !== null
          }
          onNext={tutNext}
          onJump={tutJump}
          onBack={tutBack}
          completed={tutDone}
          onExit={() => endTutorial(false)}
        />
        <FeedbackSheet
          open={feedback !== null}
          onDismiss={() => setFeedback(null)}
          initial={feedback ?? undefined}
          signedIn={signedIn}
        />
        <ResponsiveSheet
          open={lastChanceOpen}
          onDismiss={() => setLastChanceOpen(false)}
          ariaLabel="Last chance"
          className="cblastchance-sheet"
        >
          <h3 style={{ margin: "4px 0 0 0", fontSize: 18, color: "var(--bad)" }}>
            Last chance
          </h3>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 14 }}>
            No tray or hold tile can finish a combine from here. You can spend
            a helper — move, swap, clear, pluck, or wipe — to keep going, or
            finish now and bank your score.
          </p>
          <ButtonGroup>
            <button
              type="button"
              className="cbh"
              onClick={() => setLastChanceOpen(false)}
            >
              Keep playing
            </button>
            <button
              type="button"
              className="cbh"
              style={{
                background: "var(--bad)",
                borderColor: "var(--bad)",
                color: "var(--bg)",
              }}
              onClick={() => {
                setLastChanceOpen(false);
                act({ type: "finish" });
              }}
            >
              Finish now
            </button>
          </ButtonGroup>
        </ResponsiveSheet>
        <ConfirmDialog
          open={wipeConfirm}
          title="Wipe the board?"
          body="Clears every tile on the board and in hold, and uses up all your helpers. Your score, level, discoveries and shelf stay. This can't be undone."
          confirmLabel="Wipe"
          cancelLabel="Keep playing"
          destructive
          onConfirm={() => {
            setWipeConfirm(false);
            act({ type: "wipe-board" });
          }}
          onDismiss={() => setWipeConfirm(false)}
        />
        <ConfirmDialog
          open={endRunConfirm}
          title="End this run?"
          body={
            state.mode === "daily"
              ? "Submits your current score to today's leaderboard and saves any new discoveries. Today's puzzle is one-and-done — you won't get another go."
              : "Banks your current score and saves any new discoveries. You'll start a fresh run on the next tap."
          }
          confirmLabel="End run"
          cancelLabel="Keep playing"
          destructive
          onConfirm={() => {
            setEndRunConfirm(false);
            act({ type: "finish" });
          }}
          onDismiss={() => setEndRunConfirm(false)}
        />
        {staleDaily && (
          <StaleDailyPromptSheet
            dailyKey={staleDaily.dailyKey}
            score={staleDaily.score}
            manifestFound={staleDaily.manifestFound}
            manifestSize={staleDaily.manifestSize}
            busy={staleDailyBusy}
            onSave={onStaleDailySave}
            onDiscard={onStaleDailyDiscard}
            onDismiss={() => setStaleDaily(null)}
          />
        )}
      </div>
      {drag &&
        drag.slot != null &&
        (drag.source === "board"
          ? state.board
          : drag.source === "hold"
            ? state.hold
            : state.tray)[drag.slot] != null && (
          <DragGhost
            tileId={
              (drag.source === "board"
                ? state.board
                : drag.source === "hold"
                  ? state.hold
                  : state.tray)[drag.slot]!
            }
            bundle={bundle}
            x={drag.x}
            y={drag.y}
            size={64}
            verdict={
              drag.overCell != null || drag.overHold
                ? drag.overOk
                  ? "ok"
                  : "bad"
                : null
            }
          />
        )}
      {admin && debugToolsOn && (
        <>
          <button
            type="button"
            className="cbdebug-fab"
            onClick={() => setDebugOpen((v) => !v)}
            aria-label={debugOpen ? "Close debug panel" : "Open debug panel"}
            aria-expanded={debugOpen}
          >
            debug
          </button>
          {debugOpen && (
            <CombineDebugPanel
              state={state}
              bundle={bundle}
              dispatch={act}
              onClose={() => setDebugOpen(false)}
              previewLastChance={previewLastChance}
              onPreviewLastChanceToggle={() =>
                setPreviewLastChance((v) => !v)
              }
              lastChance={lastChance}
              gameOverOpen={state.over && overCardOpen}
              onShowGameOver={() => {
                if (!state.over) act({ type: "debug-toggle-over" });
                setOverCardOpen(true);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}


















