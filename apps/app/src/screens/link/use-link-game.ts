/**
 * Link's controller, daily and free play: the web's LinkBoard logic
 * without the DOM.
 *
 * - The server owns the answer path. Every move goes through
 *   /api/link/move with the puzzle's ref (a day, or a free play pair); the
 *   app only learns closer/same/further, the arrived item and which
 *   neighbours are closed.
 * - The board is the current item's bowtie (/api/view), with closed hubs
 *   and the goal marked from /api/link/neighbours (or the move response).
 * - Guests keep their result on this device. A signed-in daily is sent to
 *   /api/link/daily/finish, which scores from the server's own tally. Free
 *   play is never recorded: no status, no finish.
 * - Each puzzle saves to this device under its own key (the day, or the
 *   pair), so switching modes never loses the other one.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Share } from 'react-native';

import {
  LinkApiError,
  linkApi,
  puzzleRef,
  type BoardPuzzle,
  type ExploreView,
  type Hint,
  type LinkResult,
  type WayStep,
} from './api';
import { cap, failMsg, freeGameKey, gameKey, newGame, NO_HINT, plural, type GameState, type ShareCard, shareText, shareTitle, shareUrl } from './game';
import { deviceStore } from '@/lib/device-store';
import { haptic } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { clearNowPlaying, setNowPlaying } from '@/lib/now-playing';

export interface Board {
  view: ExploreView;
  /** Neighbours that are closed hubs in puzzles. */
  closed: Set<string>;
}

/** Where finishing stands: a guest can't save (401), a player can. */
export type FinishState = 'idle' | 'saving' | 'saved' | 'guest' | 'failed';

/** Where a puzzle's game lives on this device. */
export const storageKey = (p: BoardPuzzle) => (p.free ? freeGameKey(p.start.code, p.goal.code) : gameKey(p.date));

function restore(puzzle: BoardPuzzle): GameState {
  const fresh = newGame({ code: puzzle.start.code, name: puzzle.start.name });
  const raw = deviceStore.get(storageKey(puzzle));
  if (!raw) return fresh;
  try {
    const saved = JSON.parse(raw) as Partial<GameState> | null;
    const first = saved?.path?.[0];
    if (!saved?.path?.length || typeof first !== 'object' || first.code !== puzzle.start.code) return fresh;
    return {
      ...fresh,
      ...saved,
      moveCount: saved.moveCount ?? Math.max(0, saved.path.length - 1),
    } as GameState;
  } catch {
    return fresh;
  }
}

const errStatus = (e: unknown) => (e instanceof LinkApiError ? e.status : 0);

export function useLinkGame(puzzle: BoardPuzzle) {
  const free = puzzle.free;
  /** The daily's day key; '' in free play, which records nothing. */
  const day = free ? '' : puzzle.date;
  const key = storageKey(puzzle);
  const ref = useMemo(() => puzzleRef(puzzle), [puzzle]);
  const [game, setGame] = useState<GameState>(() => restore(puzzle));
  // A finished game restored from storage isn't a new finish: no sheet
  // popping open on the way back in (T-0478).
  const [restoredDone] = useState(() => game.done);
  const [board, setBoard] = useState<Board | null>(null);
  const [boardError, setBoardError] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [hintMsg, setHintMsg] = useState('');
  /** A failed move, undo, hint or give-up is an alert toast (C70), not a
   *  status line: the next action clears it. */
  const errToast = useRef<number | null>(null);
  const fail = useCallback((e: unknown) => {
    errToast.current = toast.error(failMsg(errStatus(e)));
  }, []);
  const clearErr = useCallback(() => toast.dismiss(errToast.current), []);
  const [way, setWay] = useState<WayStep[] | null>(null);
  const [serverResult, setServerResult] = useState<LinkResult | null>(null);
  const [finish, setFinish] = useState<FinishState>('idle');
  const [resultOpen, setResultOpen] = useState(false);

  const here = game.path[game.path.length - 1];

  // Persist every change.
  useEffect(() => {
    deviceStore.set(key, JSON.stringify(game));
  }, [key, game]);

  // The now-playing bar over the tabs (T-0552): a started game shows, a
  // finished one goes. An untouched puzzle doesn't nag.
  useEffect(() => {
    if (game.done) clearNowPlaying('link', key);
    else if (game.moveCount > 0 || game.hintCodes.length > 0) setNowPlaying(linkNowPlaying(puzzle, game, key));
  }, [puzzle, game, key]);

  const loadBoard = useCallback(
    async (code: string): Promise<Board> => {
      const [view, nb] = await Promise.all([linkApi.view(code), linkApi.neighbours(ref, code)]);
      return { view, closed: new Set(nb.neighbours.filter((n) => n.closed).map((n) => n.code)) };
    },
    [ref],
  );

  // First board: wherever the saved route ends.
  const firstCode = useRef(here.code);
  const [boardTry, setBoardTry] = useState(0);
  useEffect(() => {
    let live = true;
    loadBoard(firstCode.current).then(
      (b) => live && setBoard(b),
      (e) => live && setBoardError(failMsg(errStatus(e))),
    );
    return () => {
      live = false;
    };
  }, [loadBoard, boardTry]);
  const retryBoard = useCallback(() => {
    setBoardError('');
    setBoardTry((t) => t + 1);
  }, []);

  // Already played today on another device (signed in)? Show it as played.
  useEffect(() => {
    if (!day) return;
    let live = true;
    linkApi.status(day).then(
      ({ result }) => {
        if (!live || !result) return;
        setServerResult(result);
        setFinish('saved');
        setGame((g) => (g.done ? g : { ...g, done: true, gaveUp: result.gaveUp }));
      },
      () => {
        /* offline: the local copy stands */
      },
    );
    return () => {
      live = false;
    };
  }, [day]);

  // Pull to refresh (T-0558): the current item's board and, for the daily,
  // the server's saved result. Never resets the game.
  const refresh = useCallback(async () => {
    const at = game.path[game.path.length - 1].code;
    const jobs: Promise<unknown>[] = [
      loadBoard(at).then(
        (b) => {
          setBoard(b);
          setBoardError('');
        },
        (e) => setBoardError(failMsg(errStatus(e))),
      ),
    ];
    if (day)
      jobs.push(
        linkApi.status(day).then(
          ({ result }) => {
            if (!result) return;
            setServerResult(result);
            setFinish('saved');
            setGame((g) => (g.done ? g : { ...g, done: true, gaveUp: result.gaveUp }));
          },
          () => {
            /* offline: the local copy stands */
          },
        ),
      );
    await Promise.all(jobs);
  }, [day, game.path, loadBoard]);

  // Solved: send the route so the server can check and record it. Guests
  // get a 401 and keep the result on this device.
  const sendFinish = useCallback(
    async (path: string[]) => {
      if (!day) return;
      setFinish('saving');
      try {
        const { result } = await linkApi.finish(day, path);
        setServerResult(result);
        setFinish('saved');
      } catch (e) {
        setFinish(errStatus(e) === 401 ? 'guest' : 'failed');
      }
    },
    [day],
  );
  const finishTried = useRef(false);
  useEffect(() => {
    // A restored solve that never reached the server (offline, or a guest
    // who has since signed in) gets one more try on the way back in.
    if (!day || finishTried.current || !restoredDone || game.gaveUp || serverResult) return;
    finishTried.current = true;
    void sendFinish(game.path.map((p) => p.code));
  }, [day, restoredDone, game.gaveUp, game.path, serverResult, sendFinish]);

  const move = useCallback(
    async (to: string) => {
      if (busy || game.done || !board) return;
      setBusy(true);
      setHintMsg('');
      clearErr();
      try {
        const res = await linkApi.move(ref, board.view.item.code, to);
        if (!res.ok) {
          haptic('wrong');
          setHintMsg(
            res.reason === 'closed'
              ? `${cap(res.name || 'That item')} is a busy hub, so it's closed in puzzles. Find another way.`
              : 'That isn’t a direct link.',
          );
          return;
        }
        const view = await linkApi.view(res.arrived.code);
        const closed = new Set(res.neighbours.filter((n) => n.closed).map((n) => n.code));
        setBoard({ view, closed });
        const next: GameState = {
          ...game,
          moveCount: game.moveCount + 1,
          path: [...game.path, { code: res.arrived.code, name: res.arrived.name }],
          deltas: [...game.deltas, res.delta],
          lastHintCode: null,
          done: res.done,
        };
        setGame(next);
        if (res.done) {
          haptic('solved');
          setResultOpen(true);
          finishTried.current = true;
          void sendFinish(next.path.map((p) => p.code));
        } else {
          // Closer, level or further all buzz as a move: the square's
          // colour says which way it went.
          haptic('move');
        }
      } catch (e) {
        fail(e);
      } finally {
        setBusy(false);
      }
    },
    [board, busy, ref, game, sendFinish, fail, clearErr],
  );

  const undo = useCallback(async () => {
    if (busy || game.done || game.path.length < 2) return;
    // Undo steps back along the route, but the move still counts (T-0471).
    const path = game.path.slice(0, -1);
    setBusy(true);
    setHintMsg('');
    clearErr();
    try {
      const b = await loadBoard(path[path.length - 1].code);
      setBoard(b);
      setGame((g) => ({ ...g, path, lastHintCode: null }));
      // A step along the board, backwards.
      haptic('move');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }, [busy, game, loadBoard, fail, clearErr]);

  const hint = useCallback(async () => {
    if (busy || game.done || !board) return;
    clearErr();
    try {
      const { hint: h } = await linkApi.hint(ref, board.view.item.code);
      if (!h) {
        // Nothing the server can point to from here (T-0555): say so.
        setGame((g) => (g.lastHintCode ? { ...g, lastHintCode: null } : g));
        setHintMsg(NO_HINT);
        return;
      }
      setGame((g) => ({
        ...g,
        hintCodes: g.hintCodes.includes(h.code) ? g.hintCodes : [...g.hintCodes, h.code],
        lastHintCode: h.code,
      }));
      setHintMsg(hintText(h));
      haptic('hint');
    } catch (e) {
      fail(e);
    }
  }, [board, busy, ref, game.done, fail, clearErr]);

  const doGiveUp = useCallback(async () => {
    setBusy(true);
    clearErr();
    setHintMsg('');
    try {
      const { steps } = await linkApi.giveUp(ref);
      setWay(steps);
      setGame((g) => ({ ...g, gaveUp: true, done: true }));
      setResultOpen(true);
      // The way revealed: the hint's light tick, not the wrong move's error.
      haptic('hint');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }, [ref, fail, clearErr]);

  // A give-up restored from this device (or recorded on another) comes
  // back without its way: ask again. The server has already recorded the
  // give-up, so asking again changes nothing (T-0584).
  const wayAsked = useRef(false);
  useEffect(() => {
    if (!game.gaveUp || way || wayAsked.current) return;
    wayAsked.current = true;
    linkApi.giveUp(ref).then(
      ({ steps }) => setWay(steps),
      () => {
        wayAsked.current = false;
      },
    );
  }, [game.gaveUp, way, ref]);

  /** A solve the server couldn't save: send it again (the rank row's retry). */
  const retryFinish = useCallback(() => {
    if (!day || !game.done || game.gaveUp || finish === 'saving') return;
    void sendFinish(game.path.map((p) => p.code));
  }, [day, finish, game.done, game.gaveUp, game.path, sendFinish]);

  /** "Show me the way", behind the web's confirm. */
  const giveUp = useCallback(() => {
    if (busy || game.done) return;
    // The web's ConfirmDialog copy, per mode.
    const title = free ? 'Show the way?' : 'Give up today’s Link?';
    const body = free
      ? 'We’ll show one shortest way from start to goal. This ends the puzzle.'
      : 'We’ll show one shortest way from start to goal. This ends today’s Link and it’s recorded as given up.';
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(`${title}\n\n${body}`)) void doGiveUp();
      return;
    }
    Alert.alert(title, body, [
      { text: 'Keep playing', style: 'cancel' },
      { text: 'Show me the way', style: 'destructive', onPress: () => void doGiveUp() },
    ]);
  }, [busy, doGiveUp, free, game.done]);

  // The server's counts win for a ranked result (they include other
  // devices); an unranked one only knows the tallied part (T-0508).
  const localMoves = game.moveCount;
  const localHints = game.hintCodes.length;
  const moves = !serverResult ? localMoves : serverResult.ranked ? serverResult.moves : Math.max(serverResult.moves, localMoves);
  const hints = !serverResult ? localHints : serverResult.ranked ? serverResult.hints : Math.max(serverResult.hints, localHints);

  const share = useCallback(async () => {
    const card: ShareCard = {
      day,
      number: day ? puzzle.number : 0,
      start: puzzle.start.name,
      goal: puzzle.goal.name,
      moves,
      par: puzzle.par,
      hints,
      squares: game.deltas,
    };
    const url = shareUrl(card);
    const text = shareText(card);
    const title = `Made Of · ${shareTitle(card)}`;
    try {
      // Web without the Web Share API (most desktops): copy instead, as the
      // web app does.
      const nav = globalThis.navigator as Navigator | undefined;
      if (Platform.OS === 'web' && !nav?.share) {
        await nav?.clipboard?.writeText(`${text}\n${url}`);
        toast.show('Copied. Paste it anywhere.');
        return;
      }
      // iOS shows `url` as its own item; Android reads only `message`.
      await Share.share(Platform.OS === 'ios' ? { message: text, url, title } : { message: `${text}\n${url}`, title });
    } catch {
      toast.error('Couldn’t share from here.');
    }
  }, [day, game.deltas, hints, moves, puzzle]);

  return {
    game,
    board,
    boardError,
    retryBoard,
    refresh,
    busy,
    hintMsg,
    way,
    moves,
    hints,
    serverResult,
    finish,
    resultOpen,
    openResult: () => setResultOpen(true),
    closeResult: () => setResultOpen(false),
    move,
    undo,
    hint,
    giveUp,
    share,
    retryFinish,
  };
}

/** The now-playing entry for a Link game in progress. */
export function linkNowPlaying(puzzle: BoardPuzzle, game: GameState, key: string) {
  const pair = `${cap(puzzle.start.name)} → ${puzzle.goal.name}`;
  const score = `${plural(game.moveCount, 'move')} · par ${puzzle.par}`;
  if (puzzle.free) {
    return {
      game: 'link' as const,
      id: key,
      title: 'Link · Free play',
      detail: `${pair} · ${score}`,
      href: { pathname: '/link', params: { mode: 'free' } },
    };
  }
  // The daily is stale at the player's next local midnight.
  const [y, m, d] = puzzle.date.split('-').map(Number);
  return {
    game: 'link' as const,
    id: key,
    title: `Link #${puzzle.number}`,
    detail: `${score} · ${pair}`,
    href: { pathname: '/link', params: { mode: 'daily' } },
    expiresAt: new Date(y, m - 1, d + 1).getTime(),
  };
}

export function hintText(h: Hint): string {
  return h.recipeLabel ? `Head for ${h.name}. It's in the "${h.recipeLabel}" recipe.` : `Head for ${h.name}.`;
}
