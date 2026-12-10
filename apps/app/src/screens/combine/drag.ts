import type { AnimatedRef, SharedValue } from 'react-native-reanimated';
import type Animated from 'react-native-reanimated';

/**
 * Board geometry shared by the board and the draggable tiles. Hit-testing
 * runs on the UI thread: a drag measures the board (and the hold zone) when
 * it starts, then maps the finger to a cell each frame, with no JS round
 * trip until the drop.
 */
export interface DragShared {
  /** Cell under the dragged tile; -2 the hold zone; -1 nothing. */
  hover: SharedValue<number>;
  boardRef: AnimatedRef<Animated.View>;
  holdRef: AnimatedRef<Animated.View>;
  n: number;
}

export const BOARD_BORDER = 2;
export const BOARD_PAD = 6;
export const BOARD_GAP = 4;

export function cellSize(board: number, n: number): number {
  'worklet';
  return (board - 2 * BOARD_BORDER - 2 * BOARD_PAD - (n - 1) * BOARD_GAP) / n;
}

/** Cell index under a page point, or -1. */
export function cellAt(px: number, py: number, left: number, top: number, width: number, n: number): number {
  'worklet';
  const inner = BOARD_BORDER + BOARD_PAD;
  const cell = cellSize(width, n);
  const pitch = cell + BOARD_GAP;
  const x = px - left - inner + BOARD_GAP / 2;
  const y = py - top - inner + BOARD_GAP / 2;
  if (x < 0 || y < 0) return -1;
  const col = Math.floor(x / pitch);
  const row = Math.floor(y / pitch);
  if (col < 0 || row < 0 || col >= n || row >= n) return -1;
  return row * n + col;
}

/** Page-space centre of a cell. */
export function cellCentre(i: number, left: number, top: number, width: number, n: number): { x: number; y: number } {
  'worklet';
  const inner = BOARD_BORDER + BOARD_PAD;
  const cell = cellSize(width, n);
  const pitch = cell + BOARD_GAP;
  return { x: left + inner + (i % n) * pitch + cell / 2, y: top + inner + Math.floor(i / n) * pitch + cell / 2 };
}
