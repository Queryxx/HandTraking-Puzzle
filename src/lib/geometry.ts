export type Pt = { x: number; y: number };
export type Quad = [Pt, Pt, Pt, Pt];

/** Order 4 points clockwise starting from the top-left-most one. */
export function sortQuad(points: Pt[]): Quad {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const byAngle = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let start = 0;
  let best = Infinity;
  byAngle.forEach((p, i) => {
    if (p.x + p.y < best) {
      best = p.x + p.y;
      start = i;
    }
  });
  return [0, 1, 2, 3].map((i) => byAngle[(start + i) % 4]) as Quad;
}

/**
 * Rotate the new quad's corner order to whichever rotation sits closest to the
 * previous frame, so corners never swap identities and the frame stops jittering.
 */
export function matchQuad(fresh: Quad, prev: Quad | null): Quad {
  if (!prev) return fresh;
  let best = 0;
  let bestScore = Infinity;
  for (let r = 0; r < 4; r++) {
    let score = 0;
    for (let i = 0; i < 4; i++) {
      const p = fresh[(i + r) % 4];
      score += (p.x - prev[i].x) ** 2 + (p.y - prev[i].y) ** 2;
    }
    if (score < bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return [0, 1, 2, 3].map((i) => fresh[(i + best) % 4]) as Quad;
}

export function sides(q: Quad) {
  const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    top: d(q[1], q[0]),
    right: d(q[2], q[1]),
    bottom: d(q[2], q[3]),
    left: d(q[3], q[0]),
  };
}

export function orientation(q: Quad) {
  const { top, right, bottom, left } = sides(q);
  const deg = (r: number) => (r * 180) / Math.PI;
  return {
    roll: deg(Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x)),
    pitch: deg(Math.atan2(bottom - top, bottom + top + 1e-6)) * 2,
    yaw: deg(Math.atan2(right - left, right + left + 1e-6)) * 2,
  };
}

export function diagonal(q: Quad) {
  return (
    (Math.hypot(q[2].x - q[0].x, q[2].y - q[0].y) +
      Math.hypot(q[3].x - q[1].x, q[3].y - q[1].y)) /
    2
  );
}

export function lerpQuad(from: Quad, to: Quad, k: number): Quad {
  return from.map((p, i) => ({
    x: p.x + k * (to[i].x - p.x),
    y: p.y + k * (to[i].y - p.y),
  })) as Quad;
}

export function maxCornerShift(a: Quad, b: Quad) {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
}

export function pointInQuad(x: number, y: number, q: Quad) {
  // Winding test; the quad is convex so a consistent sign means inside.
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (cross !== 0) {
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}

/**
 * 3x3 homography mapping the 4 src points onto the 4 dst points.
 * Solves the standard 8-unknown linear system by Gaussian elimination —
 * this is what cv2.getPerspectiveTransform does.
 */
export function solvePerspective(src: Quad, dst: Quad): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    }
    if (Math.abs(A[pivot][col]) < 1e-10) return null; // degenerate quad
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const p = A[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col] / p;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const h = b.map((val, i) => val / A[i][i]);
  return [...h, 1];
}

export function applyMatrix(h: number[], x: number, y: number): Pt {
  const w = h[6] * x + h[7] * y + h[8];
  return {
    x: (h[0] * x + h[1] * y + h[2]) / w,
    y: (h[3] * x + h[4] * y + h[5]) / w,
  };
}
