export type Puzzle = {
  n: number;
  /** board[position] = tile id; the last id is the gap. */
  board: number[];
  blank: number;
  moves: number;
  startedAt: number;
  done: boolean;
  elapsed: number;
  slide: { tile: number; from: number; to: number; at: number } | null;
};

export function isNeighbor(pos: number, gap: number, n: number) {
  return (
    Math.abs(Math.floor(pos / n) - Math.floor(gap / n)) +
      Math.abs((pos % n) - (gap % n)) ===
    1
  );
}

export function isSolved(board: number[]) {
  return board.every((tile, i) => tile === i);
}

/** Shuffle using legal moves only, so the result is always solvable. */
export function shuffle(n: number): { board: number[]; blank: number } {
  const board = Array.from({ length: n * n }, (_, i) => i);
  let blank = n * n - 1;
  for (let i = 0; i < n * n * 60; i++) {
    const options: number[] = [];
    for (let p = 0; p < n * n; p++) if (isNeighbor(p, blank, n)) options.push(p);
    const p = options[Math.floor(Math.random() * options.length)];
    [board[blank], board[p]] = [board[p], board[blank]];
    blank = p;
  }
  if (isSolved(board)) return shuffle(n);
  return { board, blank };
}

export function createPuzzle(n: number): Puzzle {
  const { board, blank } = shuffle(n);
  return {
    n,
    board,
    blank,
    moves: 0,
    startedAt: performance.now(),
    done: false,
    elapsed: 0,
    slide: null,
  };
}

/**
 * Slide the tile at `pos` into the gap if the two are adjacent.
 * Returns a new puzzle, or the same object when the move is illegal.
 */
export function slideTo(p: Puzzle, pos: number | null): Puzzle {
  if (p.done || pos === null || !isNeighbor(pos, p.blank, p.n)) return p;

  const board = [...p.board];
  const tile = board[pos];
  [board[p.blank], board[pos]] = [board[pos], board[p.blank]];

  const done = isSolved(board);
  return {
    ...p,
    board,
    blank: pos,
    moves: p.moves + 1,
    done,
    elapsed: done ? (performance.now() - p.startedAt) / 1000 : p.elapsed,
    slide: { tile, from: pos, to: p.blank, at: performance.now() },
  };
}

export type BoardRect = {
  ox: number;
  oy: number;
  cell: number;
  side: number;
};

export function boardRect(
  n: number,
  width: number,
  height: number,
  maxSide: number,
): BoardRect {
  const target = Math.min(maxSide, width - 40, height - 80);
  const cell = Math.floor(target / n);
  const side = cell * n;
  return {
    ox: Math.round((width - side) / 2),
    oy: Math.round((height - side) / 2) - 6,
    cell,
    side,
  };
}

/** The position one step from `pos` in a direction, or null if off the board. */
export function stepFrom(pos: number, n: number, dx: number, dy: number) {
  const col = (pos % n) + Math.sign(dx);
  const row = Math.floor(pos / n) + Math.sign(dy);
  if (col < 0 || col >= n || row < 0 || row >= n) return null;
  return row * n + col;
}

/**
 * Which tile a drag should slide, or null for no move.
 * Under the threshold it counts as a tap on `startCell`. Past it, the drag is
 * snapped to its dominant axis, so a sloppy diagonal still reads as one
 * direction: swiping a tile toward the gap moves it, and swiping out of the
 * gap pulls the neighbour in.
 */
export function swipeMove(
  p: Puzzle,
  startCell: number | null,
  dx: number,
  dy: number,
  threshold: number,
): number | null {
  if (startCell === null) return null;
  if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return startCell;

  const [sx, sy] =
    Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  const target = stepFrom(startCell, p.n, sx, sy);
  if (target === null) return null;
  if (target === p.blank) return startCell;
  if (startCell === p.blank) return target;
  return null;
}

/** Board position under a screen coordinate, or null if outside. */
export function cellAt(
  x: number,
  y: number,
  n: number,
  r: BoardRect,
): number | null {
  if (x < r.ox || x >= r.ox + r.side || y < r.oy || y >= r.oy + r.side) {
    return null;
  }
  const col = Math.floor((x - r.ox) / r.cell);
  const row = Math.floor((y - r.oy) / r.cell);
  return row * n + col;
}
