import {
  applyMatrix,
  pointInQuad,
  sides,
  solvePerspective,
  type Quad,
} from "./geometry";

export type Rectified = {
  image: ImageData;
  /** Maps a screen coordinate back into the rectified image. */
  toRect: number[];
  bbox: { x1: number; y1: number; x2: number; y2: number };
};

function rectCorners(w: number, h: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: w - 1, y: 0 },
    { x: w - 1, y: h - 1 },
    { x: 0, y: h - 1 },
  ];
}

/**
 * Pull the hand-framed quad out of the frame as an upright rectangle.
 * Inverse mapping with bilinear sampling — the browser equivalent of
 * cv2.warpPerspective.
 */
export function rectify(
  src: ImageData,
  quad: Quad,
  maxSide = 640,
): Rectified | null {
  const { top, right, bottom, left } = sides(quad);
  let outW = Math.round(Math.max(top, bottom));
  let outH = Math.round(Math.max(left, right));
  if (outW < 16 || outH < 16) return null;

  // Cap the working size; the hand frame can get large and we run per-pixel.
  const shrink = Math.min(1, maxSide / Math.max(outW, outH));
  outW = Math.max(16, Math.round(outW * shrink));
  outH = Math.max(16, Math.round(outH * shrink));

  const dst = rectCorners(outW, outH);
  const toSrc = solvePerspective(dst, quad);
  const toRect = solvePerspective(quad, dst);
  if (!toSrc || !toRect) return null;

  const out = new ImageData(outW, outH);
  const o = out.data;
  const s = src.data;
  const sw = src.width;
  const sh = src.height;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const p = applyMatrix(toSrc, x, y);
      const di = (y * outW + x) * 4;

      const fx = Math.floor(p.x);
      const fy = Math.floor(p.y);
      if (fx < 0 || fy < 0 || fx >= sw - 1 || fy >= sh - 1) {
        o[di + 3] = 255;
        continue;
      }
      const ax = p.x - fx;
      const ay = p.y - fy;
      const i00 = (fy * sw + fx) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const a = s[i00 + c] + (s[i10 + c] - s[i00 + c]) * ax;
        const b = s[i01 + c] + (s[i11 + c] - s[i01 + c]) * ax;
        o[di + c] = a + (b - a) * ay;
      }
      o[di + 3] = 255;
    }
  }

  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  return {
    image: out,
    toRect,
    bbox: {
      x1: Math.max(0, Math.floor(Math.min(...xs))),
      y1: Math.max(0, Math.floor(Math.min(...ys))),
      x2: Math.min(sw, Math.ceil(Math.max(...xs)) + 1),
      y2: Math.min(sh, Math.ceil(Math.max(...ys)) + 1),
    },
  };
}

/**
 * Paint the processed rectangle back inside the quad, and nowhere else.
 * `region` is a crop of the frame whose top-left sits at the quad's bbox, so
 * the per-pixel work stays proportional to the hand frame rather than the
 * whole canvas. Every pixel outside the quad is left exactly as it was.
 */
export function compositeQuad(
  region: ImageData,
  effect: ImageData,
  quad: Quad,
  r: Rectified,
) {
  const v = region.data;
  const e = effect.data;
  const rw = region.width;
  const ew = effect.width;
  const eh = effect.height;
  const { x1, y1, x2, y2 } = r.bbox;

  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      if (!pointInQuad(x + 0.5, y + 0.5, quad)) continue;
      const p = applyMatrix(r.toRect, x, y);
      const sx = Math.min(ew - 1, Math.max(0, Math.round(p.x)));
      const sy = Math.min(eh - 1, Math.max(0, Math.round(p.y)));
      const si = (sy * ew + sx) * 4;
      const di = ((y - y1) * rw + (x - x1)) * 4;
      v[di] = e[si];
      v[di + 1] = e[si + 1];
      v[di + 2] = e[si + 2];
    }
  }
}
