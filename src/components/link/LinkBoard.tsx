"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Pictogram } from "@/pictograms/Pictogram";
import { Bowtie } from "@/components/bowtie/Bowtie";
import { flyPictogram } from "@/components/bowtie/fly";
import { cap } from "@made-of/core/taxonomy";
import type { ExploreView } from "@made-of/core/explore/types";
import type {
  DailyPuzzle,
  GameState,
  MoveResponse,
  PathStep,
} from "@made-of/core/link/types";
import { EMPTY_GAME } from "@made-of/core/link/types";
import { HelpButton, HowToPlay } from "@/components/common/HowToPlay";
import { LinkModeDialog } from "./LinkModeDialog";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ButtonGroup } from "@/components/common/ButtonGroup";
import { track } from "@/lib/analytics/track";
import { shareText } from "@/combine/share";
import { LinkResultSheet } from "./LinkResultSheet";
import { LINK_DONE_EVENT, linkDailyStorageKey } from "./useLinkDailyPending";
import { NextDailyCountdown } from "@/components/combine/board-parts/NextDailyCountdown";
import {
  type LinkShareCard,
  linkShareText,
  linkShareTitle,
  linkShareUrl,
} from "@made-of/core/link/share-card";
import type { LinkResult } from "@/graph/link-runs";

/**
 * The daily game, rendered as the shared Bowtie plus a puzzle bar.
 *
 * - Server owns the answer path. Every move goes through /api/link/move.
 * - Chip click fires a move; closed/target/hint markers come from state.
 * - After each move we fetch /api/view/<arrivedCode> to render the next
 *   bowtie around the new current item.
 */
export function LinkBoard({
  puzzle,
  initialView,
  onNewFreePlay,
}: {
  puzzle: DailyPuzzle;
  initialView: ExploreView;
  /** When set, Free play's mode dialog shows a "pick a new pair" action. */
  onNewFreePlay?: () => void;
}) {
  const isFree = puzzle.ref.kind === "free";
  const storageKey =
    puzzle.ref.kind === "daily"
      ? linkDailyStorageKey(puzzle.ref.date)
      : `madeof:link:free:${puzzle.ref.start}:${puzzle.ref.goal}`;

  // Server-side puzzle-ref body that every /api/link/* call includes.
  // Memoised so the useEffect/useCallback deps don't thrash on re-render.
  const refBody = useMemo(
    () =>
      puzzle.ref.kind === "daily"
        ? { date: puzzle.ref.date }
        : { free: { start: puzzle.ref.start, goal: puzzle.ref.goal } },
    [puzzle.ref],
  );
  const refKey =
    puzzle.ref.kind === "daily"
      ? puzzle.ref.date
      : `${puzzle.ref.start}>${puzzle.ref.goal}`;

  const startStep: PathStep = {
    code: puzzle.start.code,
    name: puzzle.start.name,
  };

  const [view, setView] = useState<ExploreView>(initialView);
  const [game, setGame] = useState<GameState>(() => ({
    ...EMPTY_GAME,
    path: [startStep],
  }));
  const [hintMsg, setHintMsg] = useState<string>("");
  const [moving, setMoving] = useState(false);
  const [giveUpSteps, setGiveUpSteps] = useState<ExploreView["originChain"] | null>(null);
  const [helpOpen, setHelpOpen] = useState<boolean>(false);
  const [modeOpen, setModeOpen] = useState<boolean>(false);
  const [giveUpConfirm, setGiveUpConfirm] = useState(false);
  // Shown when a request fails, instead of the button silently doing
  // nothing (T-0472).
  const [errMsg, setErrMsg] = useState("");
  const busy = moving;

  // First visit: open How to play once, like Combine (T-0472).
  useEffect(() => {
    try {
      if (localStorage.getItem(HELP_SEEN_KEY)) return;
      localStorage.setItem(HELP_SEEN_KEY, "1");
      setHelpOpen(true);
    } catch {
      /* storage blocked: skip the auto-open */
    }
  }, []);

  // Fly-ghost rect sources, captured on chip click.
  const focusHeadRef = useRef<HTMLDivElement | null>(null);

  // A finished game restored from storage isn't a new finish: no result
  // sheet popping open and no finish event on reload (T-0478).
  const restoredDone = useRef(false);

  // Hydrate from localStorage.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as GameState | null;
      if (!saved?.path?.length) return;
      // Backwards-compat: old shape stored string codes.
      const first = saved.path[0];
      if (typeof first === "string") return;
      if (first.code !== puzzle.start.code) return;
      if (saved.done) restoredDone.current = true;
      setGame(saved);
      if (saved.path.length > 1) {
        loadView(saved.path[saved.path.length - 1].code).catch(() => setErrMsg(failMsg(0)));
      }
    } catch {
      /* unreadable save: start fresh */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist on game change.
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(game));
      // Clears the "daily not played" dot in the header (T-0477).
      if (game.done && !isFree) window.dispatchEvent(new Event(LINK_DONE_EVENT));
    } catch {
      /* storage full or blocked: the game still plays */
    }
  }, [game, storageKey, isFree]);

  const loadView = useCallback(async (code: string) => {
    const res = await fetch(`/api/view/${code}`);
    if (!res.ok) throw new Error(`view ${res.status}`);
    const body = (await res.json()) as ExploreView;
    setView(body);
  }, []);

  // Keep a live cache of closed-neighbour codes for the current view.
  const [closedFromServer, setClosedFromServer] = useState<Set<string>>(
    new Set(),
  );
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/link/neighbours", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ at: view.item.code, ...refBody }),
        });
        if (!res.ok) return;
        const body = (await res.json()) as {
          neighbours: Array<{ code: string; closed: boolean }>;
        };
        if (cancelled) return;
        setClosedFromServer(
          new Set(body.neighbours.filter((n) => n.closed).map((n) => n.code)),
        );
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view.item.code, refBody, refKey]);

  // The server's result for a signed-in daily (T-0471). Its counts win:
  // they include moves and hints from other devices. An unranked result
  // (played partly signed out, T-0508) only knows the tallied part, so the
  // local counts win there when they're higher.
  const [serverResult, setServerResult] = useState<LinkResult | null>(null);
  const localMoves = movesMade(game);
  const localHints = game.hintCodes.length;
  const moves = !serverResult
    ? localMoves
    : serverResult.ranked
      ? serverResult.moves
      : Math.max(serverResult.moves, localMoves);
  const hintCount = !serverResult
    ? localHints
    : serverResult.ranked
      ? serverResult.hints
      : Math.max(serverResult.hints, localHints);
  const routeLength = game.path.length - 1;
  const dailyDay = puzzle.ref.kind === "daily" ? puzzle.ref.date : null;

  // Already played today on another device? Show it as played.
  useEffect(() => {
    if (!dailyDay) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/link/daily/status?day=${dailyDay}`);
        if (!res.ok) return;
        const body = (await res.json()) as { result: LinkResult | null };
        if (cancelled || !body.result) return;
        const r = body.result;
        setServerResult(r);
        setGame((g) => (g.done ? g : { ...g, done: true, gaveUp: r.gaveUp }));
      } catch {
        /* offline: the local copy stands */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dailyDay]);

  // Solved a daily: send the route so the server can check and record it.
  // Signed-out players get a 401 and keep their local result only.
  const finishSent = useRef(false);
  useEffect(() => {
    if (!dailyDay || !game.done || game.gaveUp || serverResult || finishSent.current) return;
    finishSent.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/link/daily/finish", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ day: dailyDay, path: game.path.map((p) => p.code) }),
        });
        if (!res.ok) return;
        const body = (await res.json()) as { result: LinkResult };
        setServerResult(body.result);
      } catch {
        finishSent.current = false;
      }
    })();
  }, [dailyDay, game.done, game.gaveUp, game.path, serverResult]);

  const onChipClick = useCallback(
    async (targetCode: string, chipEl: HTMLElement) => {
      if (moving || game.done) return;

      setMoving(true);
      setHintMsg("");
      setErrMsg("");

      try {
        const res = await fetch("/api/link/move", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            from: view.item.code,
            to: targetCode,
            ...refBody,
          }),
        });
        if (!res.ok) {
          setErrMsg(failMsg(res.status));
          return;
        }
        const body = (await res.json()) as MoveResponse;
        if (!body.ok) {
          if (body.reason === "closed") {
            setHintMsg(
              `${cap(body.name ?? "That item")} is a busy hub, so it's closed in puzzles. Find another way.`,
            );
            // Retrigger the .nope shake, matching prototype.
            chipEl.classList.remove("nope");
            // Force reflow so the keyframes restart.
            void chipEl.offsetWidth;
            chipEl.classList.add("nope");
          } else {
            setHintMsg("That isn't a direct link.");
          }
          return;
        }
        if (!body.arrived || !body.delta) return;

        const srcIc = chipEl.querySelector<HTMLElement>(".ic");

        await loadView(body.arrived.code);

        requestAnimationFrame(() => {
          const head = focusHeadRef.current?.querySelector<HTMLElement>(".fpic .ic");
          const headWrap = focusHeadRef.current?.querySelector<HTMLElement>(".fhead");
          if (!head || !headWrap) return;
          headWrap.style.visibility = "hidden";
          flyPictogram(srcIc, head.getBoundingClientRect()).then(() => {
            headWrap.style.visibility = "";
            try {
              headWrap.animate(
                [{ opacity: 0.3 }, { opacity: 1 }],
                { duration: 180 },
              );
            } catch {
              /* animate() unsupported */
            }
          });
        });

        const arrived = body.arrived;
        setGame((g) => ({
          ...g,
          moveCount: movesMade(g) + 1,
          path: [...g.path, { code: arrived.code, name: arrived.name }],
          deltas: [...g.deltas, body.delta!],
          lastHintCode: null,
          done: Boolean(body.done),
        }));
      } catch {
        setErrMsg(failMsg(0));
      } finally {
        setMoving(false);
      }
    },
    [game.done, loadView, moving, refBody, view.item.code],
  );

  const doUndo = useCallback(async () => {
    if (routeLength === 0 || game.done) return;
    // Undo steps back along the route but the move still counts (T-0471),
    // so trying a neighbour and backing out isn't free on the daily.
    const newPath = game.path.slice(0, -1);
    const prev = newPath[newPath.length - 1];
    setMoving(true);
    setHintMsg("");
    setErrMsg("");
    try {
      await loadView(prev.code);
      setGame((g) => ({
        ...g,
        moveCount: movesMade(g),
        path: newPath,
        lastHintCode: null,
        gaveUp: false,
        done: false,
      }));
    } catch {
      setErrMsg(failMsg(0));
    } finally {
      setMoving(false);
    }
  }, [game, loadView, routeLength]);

  const doHint = useCallback(async () => {
    if (game.done) return;
    try {
      const res = await fetch("/api/link/hint", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: view.item.code, ...refBody }),
      });
      if (!res.ok) {
        setErrMsg(failMsg(res.status));
        return;
      }
      const body = (await res.json()) as {
        hint: { code: string; name: string; recipeLabel: string | null } | null;
      };
      if (!body.hint) return;
      const hint = body.hint;
      setGame((g) => ({
        ...g,
        hintCodes: g.hintCodes.includes(hint.code)
          ? g.hintCodes
          : [...g.hintCodes, hint.code],
        lastHintCode: hint.code,
      }));
      setHintMsg(
        hint.recipeLabel
          ? `Head for ${hint.name}. It's in the "${hint.recipeLabel}" recipe.`
          : `Head for ${hint.name}.`,
      );
    } catch {
      setErrMsg(failMsg(0));
    }
  }, [game.done, refBody, view.item.code]);

  const doGiveUp = useCallback(async () => {
    try {
      const res = await fetch("/api/link/giveup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(refBody),
      });
      if (!res.ok) {
        setErrMsg(failMsg(res.status));
        return;
      }
      const body = (await res.json()) as { steps: ExploreView["originChain"] };
      setGiveUpSteps(body.steps);
      setGame((g) => ({ ...g, gaveUp: true, done: true }));
    } catch {
      setErrMsg(failMsg(0));
    }
  }, [refBody]);

  // Share through the phone's share sheet, or copy (T-0474, T-0475).
  const [shareStatus, setShareStatus] = useState("");
  const doShare = useCallback(async () => {
    const card: LinkShareCard = {
      day: dailyDay ?? "",
      number: dailyDay ? puzzle.number : 0,
      start: puzzle.start.name,
      goal: puzzle.goal.name,
      moves,
      par: puzzle.par,
      hints: hintCount,
      squares: game.deltas,
    };
    const out = await shareText({
      title: `Made Of · ${linkShareTitle(card)}`,
      text: linkShareText(card),
      url: linkShareUrl(card),
    });
    if (out === "shared" || out === "copied") {
      track({ name: "link_shared", properties: { daily: !!dailyDay, how: out } });
    }
    setShareStatus(
      out === "copied" ? "Copied. Paste it anywhere." : out === "failed" ? "Couldn’t share from this browser." : "",
    );
  }, [dailyDay, game.deltas, hintCount, moves, puzzle]);

  // Open the result sheet when the puzzle is solved in this visit (a
  // finished puzzle reloaded later shows the Results button instead).
  const [resultOpen, setResultOpen] = useState(false);
  const wasDone = useRef<boolean | null>(null);
  useEffect(() => {
    if (game.done && restoredDone.current) {
      restoredDone.current = false;
      wasDone.current = true;
      return;
    }
    if (wasDone.current === false && game.done) {
      if (!game.gaveUp) setResultOpen(true);
      if (!isFree) {
        track({
          name: "link_daily_finished",
          properties: {
            gave_up: game.gaveUp,
            moves,
            over_par: moves - puzzle.par,
            hints: hintCount,
          },
        });
      }
    }
    wasDone.current = game.done;
    // Fire once per finish; the counts are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.done, game.gaveUp]);

  return (
    <>
      <section className="pbar lkbar">
        <button
          type="button"
          className="pmeta pmetaBtn lkmeta"
          onClick={() => setModeOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={modeOpen}
          aria-label={
            isFree ? "Mode: Free play. Change mode" : `Mode: Daily link #${puzzle.number}. Change mode`
          }
        >
          {isFree ? (
            <span>Free play</span>
          ) : (
            <span>
              Daily<span className="lkwide"> link</span> #{puzzle.number}
            </span>
          )}
          <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <div className="pgoal lkgoal">
          <ChipSpan item={puzzle.start} />
          <svg
            width="40"
            height="14"
            viewBox="0 0 40 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M1 7h36M32 2l5 5-5 5" />
          </svg>
          <ChipSpan item={puzzle.goal} />
        </div>
        <div className="pstats lkstats" aria-live="polite">
          <span>
            <b>{moves}</b>
            {moves === 1 ? "move" : "moves"}
          </span>
          <span>
            <b>{puzzle.par}</b>par
          </span>
          <span>
            <b>{hintCount}</b>
            {hintCount === 1 ? "hint" : "hints"}
          </span>
        </div>
        <HelpButton className="lkhelp" onClick={() => setHelpOpen(true)} />
        {game.deltas.length > 0 ? (
          <div
            className="squares lksquares"
            role="img"
            aria-label={squaresLabel(game.deltas)}
          >
            {game.deltas.map((d, i) => (
              <i
                key={i}
                className={`sq ${d === "closer" ? "g" : d === "same" ? "y" : "r"}${
                  i === game.deltas.length - 1 ? " lknew" : ""
                }`}
              />
            ))}
          </div>
        ) : null}
        <div className="pbtns lkbtns">
          <button
            className="btn"
            type="button"
            onClick={doHint}
            disabled={game.done || busy}
          >
            Hint
          </button>
          <button
            className="btn"
            type="button"
            onClick={doUndo}
            disabled={game.done || routeLength === 0 || busy}
          >
            Undo
          </button>
          <button
            className="btn"
            type="button"
            onClick={() => setGiveUpConfirm(true)}
            disabled={game.done || busy}
          >
            Show me the way
          </button>
        </div>
        {errMsg ? (
          <p className="msg lkmsg lkerr" role="alert">
            {errMsg}{" "}
            <button type="button" className="lkretry" onClick={() => setErrMsg("")}>
              Dismiss
            </button>
          </p>
        ) : hintMsg ? (
          <p className="msg lkmsg" role="status">
            {hintMsg}
          </p>
        ) : !game.done ? (
          <p className="msg lkmsg lktip">
            Move one link at a time, upstream or downstream, until you reach {puzzle.goal.name}. Busy
            hubs like water and steel, and the elements, are closed.
          </p>
        ) : null}
      </section>

      {game.done && !game.gaveUp && (
        <div className="lkresultsrow">
          <ButtonGroup size="tight" align="start">
            <button type="button" className="cbh cbresults" onClick={() => setResultOpen(true)}>
              Results
            </button>
            <button type="button" className="cbh" onClick={() => void doShare()}>
              Share
            </button>
          </ButtonGroup>
          {shareStatus && !resultOpen ? (
            <span className="msg" role="status">
              {shareStatus}
            </span>
          ) : null}
        </div>
      )}
      <nav className="trail" aria-label="Your path">
        {game.path.map((step, i) => (
          <span
            key={`${step.code}-${i}`}
            className={i === game.path.length - 1 ? "now" : ""}
          >
            {i > 0 ? <span aria-hidden="true">› </span> : null}
            {cap(step.name)}
          </span>
        ))}
      </nav>

      {/* Hidden handle for the focus-head rect used by the fly-ghost. */}
      <div ref={focusHeadRef} style={{ display: "contents" }}>
        <Bowtie
          view={view}
          mode="daily"
          daily={{
            goalCode: puzzle.goal.code,
            closedCodes: closedFromServer,
            lastHintCode: game.lastHintCode,
          }}
          onChipClick={onChipClick}
        />
      </div>

      {game.done && !game.gaveUp && (
        <LinkResultSheet
          open={resultOpen}
          onClose={() => setResultOpen(false)}
          day={dailyDay}
          number={puzzle.number}
          start={puzzle.start.name}
          goal={puzzle.goal.name}
          moves={moves}
          par={puzzle.par}
          hints={hintCount}
          durationMs={serverResult?.durationMs ?? null}
          squares={game.deltas}
          saved={Boolean(serverResult)}
          ranked={serverResult?.ranked ?? true}
          onShare={() => void doShare()}
          shareStatus={shareStatus}
        />
      )}

      {game.done && game.gaveUp && giveUpSteps && (
        <section className="panel">
          <h3>
            One shortest way from {cap(puzzle.start.name)} to {puzzle.goal.name}
          </h3>
          <div className="chain">
            {giveUpSteps.map((s, i) => (
              <div
                key={`${s.code}-${i}`}
                className={`node${i === giveUpSteps.length - 1 ? " end" : ""}`}
              >
                <Pictogram
                  name={s.name}
                  tier={s.tier}
                  kind={s.kind}
                  symbol={s.symbol}
                  className="sm"
                />
                <span className="tx">
                  <span className="v">{s.name}</span>
                </span>
                {i < giveUpSteps.length - 1 ? (
                  <span className="arr">›</span>
                ) : null}
              </div>
            ))}
          </div>
          {dailyDay ? (
            <p className="msg lkgaveup-next">
              <NextDailyCountdown prefix="Next Link in" />. Meanwhile,{" "}
              <Link href="/combine?m=daily">play Combine’s daily</Link>.
            </p>
          ) : null}
        </section>
      )}

      <HowToPlay
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        gameLabel={`Daily link #${puzzle.number}`}
        title={
          <>
            Get from <b>{cap(puzzle.start.name)}</b> to{" "}
            <b>{puzzle.goal.name}</b> in {puzzle.par} moves.
          </>
        }
        steps={[
          {
            glyph: <GlyphCard />,
            title: "You're on the coloured card",
            body: "The pictogram in the middle is where you are. Everything around it is one link away.",
          },
          {
            glyph: <GlyphBowtie />,
            title: "Tap a chip to move",
            body: "The left side is what the current thing comes from. The right side is what it goes into.",
          },
          {
            glyph: <GlyphSquares />,
            title: "Watch the squares",
            body: "A green square means that move got you closer, yellow is level, red is further away.",
          },
          {
            glyph: <GlyphLock />,
            title: "Some things are closed",
            body: "Busy hubs like water and steel, and the elements, are closed in puzzles so you have to find a real route.",
          },
          {
            glyph: <GlyphHint />,
            title: "Stuck? Take a free hint",
            body: "Hints point at a neighbour that gets you closer. You can also undo your last move, or ask to see one shortest way.",
          },
        ]}
        footnote={`Par is ${puzzle.par} moves. Hints are free, but they show up on your result card.`}
      />
      <ConfirmDialog
        open={giveUpConfirm}
        title={isFree ? "Show the way?" : "Give up today’s Link?"}
        body={
          isFree
            ? "We’ll show one shortest way from start to goal. This ends the puzzle."
            : "We’ll show one shortest way from start to goal. This ends today’s Link and it’s recorded as given up."
        }
        confirmLabel="Show me the way"
        cancelLabel="Keep playing"
        destructive
        onConfirm={() => {
          setGiveUpConfirm(false);
          void doGiveUp();
        }}
        onDismiss={() => setGiveUpConfirm(false)}
      />
      <LinkModeDialog
        open={modeOpen}
        current={isFree ? "free" : "daily"}
        onDismiss={() => setModeOpen(false)}
        onPickFreshFreePlay={isFree && onNewFreePlay ? onNewFreePlay : undefined}
      />
    </>
  );
}

function GlyphCard() {
  return (
    <span className="mt lg N anim-pulse" aria-hidden="true">
      <span className="d" />
    </span>
  );
}

function GlyphBowtie() {
  return (
    <span className="mb" aria-hidden="true">
      <span className="mt md F">
        <span className="d" />
      </span>
      <span className="lk" />
      <span className="mt lg N anim-pulse">
        <span className="d" />
      </span>
      <span className="lk" />
      <span className="mt md M anim-nudge">
        <span className="d" />
      </span>
    </span>
  );
}

function GlyphSquares() {
  return (
    <span className="ms" aria-hidden="true">
      <i className="sq g anim-rise" style={{ animationDelay: "0s" }} />
      <i className="sq y anim-rise" style={{ animationDelay: ".3s" }} />
      <i className="sq r anim-rise" style={{ animationDelay: ".6s" }} />
    </span>
  );
}

function GlyphLock() {
  return (
    <span className="mt lg C anim-shimmer" style={{ opacity: 0.55 }} aria-hidden="true">
      <span className="mlk" />
    </span>
  );
}

function GlyphHint() {
  return (
    <span className="ml anim-glow" aria-hidden="true">
      <b />
      <i />
    </span>
  );
}

function ChipSpan({
  item,
}: {
  item: { name: string; tier: DailyPuzzle["start"]["tier"]; kind: DailyPuzzle["start"]["kind"]; symbol: string | null };
}) {
  return (
    <span className="chip">
      <Pictogram
        name={item.name}
        tier={item.tier}
        kind={item.kind}
        symbol={item.symbol}
      />
      <span className="nm">{item.name}</span>
    </span>
  );
}

const HELP_SEEN_KEY = "madeof:link:help-seen";

/** What to tell the player when a request fails. */
function failMsg(status: number): string {
  if (status === 429) return "That was a lot of moves at once. Wait a few seconds and try again.";
  if (status === 0) return "Couldn’t reach Made Of. Check your connection and try again.";
  return "Something went wrong. Try again.";
}

/** Screen-reader summary of the move squares. */
function squaresLabel(deltas: GameState["deltas"]): string {
  const n = (d: string) => deltas.filter((x) => x === d).length;
  return `${n("closer")} closer, ${n("same")} level, ${n("further")} further away`;
}

/** Moves made, undone ones included; old saves fall back to the route. */
function movesMade(g: GameState): number {
  return g.moveCount ?? Math.max(0, g.path.length - 1);
}

