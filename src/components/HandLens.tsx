import { useCallback, useEffect, useRef, useState } from "react";
import { useCamera, useHandLandmarker } from "../hooks/useVision";
import {
  HAND_LINKS,
  isFist,
  isL,
  isPalm,
  isPeace,
  isPoint,
  isPointStrict,
  openFingers,
  type Fingers,
} from "../lib/gestures";
import {
  diagonal,
  lerpQuad,
  matchQuad,
  maxCornerShift,
  orientation,
  sortQuad,
  type Pt,
  type Quad,
} from "../lib/geometry";
import { compositeQuad, rectify } from "../lib/warp";
import { LENSES } from "../lib/lenses";
import { canvasSize, coverRect } from "../lib/layout";
import {
  boardRect,
  cellAt,
  createPuzzle,
  isNeighbor,
  slideTo,
  swipeMove,
  type Puzzle,
} from "../lib/puzzle";

const MAX_WIDTH = 960;
const MAX_HEIGHT = 720;

const HOLD_PHOTO = 3.0;
const HOLD_MODE = 2.0;
const HOLD_SLIDE = 0.45;
const HOLD_EXIT = 2.0;
const SLIDE_ANIM = 0.12;
const SMOOTH = 0.4;
const SHAKE = 9;
const START_NEEDED = 2;
const STOP_NEEDED = 4;
const PEN_SMOOTH = 0.5;
const PUZZLE_SIDE = 456;

// Flat theme: white surfaces, dark green ink. Overlays sit on a white scrim,
// so every mark is a dark green on light rather than a neon on black.
const GREEN = "#16a34a"; // active / positive
const DEEP = "#0f5132"; // primary dark green
const INK = "#0d1f18"; // near-black green, default text
const MUTED = "#6b8279"; // inactive
const TRACK = "rgba(13,31,24,0.20)"; // ring + progress track
const HALO = "rgba(255,255,255,0.94)"; // white outline behind text
const PENS = [DEEP, GREEN, INK, MUTED];

type Mode = "LENS" | "DRAW" | "PUZZLE";
type HandInfo = { fingers: Fingers; px: Pt[] };
export type Shot = { url: string; name: string };

const isPhone = () => window.matchMedia("(max-width: 720px)").matches;

const viewport = (fullscreen: boolean) => ({
  w: window.innerWidth,
  h: window.innerHeight,
  phone: isPhone(),
  fullscreen,
});

/**
 * Overlay scale. A phone canvas is smaller in pixels *and* shown smaller, so
 * text sized for a desktop canvas ends up tiny. layout() raises this.
 */
let uiScale = 1;

/**
 * Dark green text on a white halo. The halo is what makes it legible over a
 * live feed that could be any brightness, without tinting the video itself.
 */
function label(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  baseSize: number,
  color = INK,
) {
  const size = Math.round(baseSize * uiScale);
  ctx.font = `600 ${size}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.lineWidth = Math.max(3, size / 3.2);
  ctx.strokeStyle = HALO;
  ctx.lineJoin = "round";
  ctx.strokeText(s, x, y);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

function ring(
  ctx: CanvasRenderingContext2D,
  c: Pt,
  radius: number,
  progress: number,
  color: string,
  width = 4,
) {
  ctx.lineWidth = width;
  ctx.strokeStyle = TRACK;
  ctx.beginPath();
  ctx.arc(c.x, c.y, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (progress > 0) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(
      c.x,
      c.y,
      radius,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress),
    );
    ctx.stroke();
  }
}

function quadBrackets(
  ctx: CanvasRenderingContext2D,
  q: Quad,
  color: string,
  width = 3,
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    const p = q[i];
    for (const j of [(i + 3) % 4, (i + 1) % 4]) {
      const vx = q[j].x - p.x;
      const vy = q[j].y - p.y;
      const len = Math.hypot(vx, vy);
      if (len < 2) continue;
      const k = Math.min(len * 0.28, 55) / len;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + vx * k, p.y + vy * k);
      ctx.stroke();
    }
  }
  ctx.lineCap = "butt";
}

function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  hands: HandInfo[],
  color: string,
  tips: number[],
  tipColor: string,
) {
  ctx.lineWidth = 1;
  for (const { px } of hands) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const [a, b] of HAND_LINKS) {
      ctx.moveTo(px[a].x, px[a].y);
      ctx.lineTo(px[b].x, px[b].y);
    }
    ctx.stroke();
    for (const i of tips) {
      ctx.fillStyle = tipColor;
      ctx.beginPath();
      ctx.arc(px[i].x, px[i].y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export default function HandLens({
  onShot,
}: {
  onShot: (shot: Shot) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { videoRef, ready: camReady, error: camError } = useCamera();
  const { landmarker, error: modelError } = useHandLandmarker();

  const [hud, setHud] = useState({ mode: "LENS" as Mode, lens: "NATURAL" });
  const hudRef = useRef(hud);
  const [hasShot, setHasShot] = useState(false);

  // Per-frame state lives in refs; re-rendering React 30x a second would be
  // pointless when everything is painted onto the canvas anyway.
  const mode = useRef<Mode>("LENS");
  const lensIdx = useRef(0);
  const quad = useRef<Quad | null>(null);
  const lost = useRef(99);
  const stillStart = useRef<number | null>(null);
  const switchStart = useRef<number | null>(null);
  const flashUntil = useRef(0);
  const photoCount = useRef(0);
  const prevTime = useRef(0);
  const debug = useRef(false);
  const lastStamp = useRef(-1);

  const drawCanvas = useRef<HTMLCanvasElement | null>(null);
  const penLast = useRef<Pt | null>(null);
  const penSmooth = useRef<Pt | null>(null);
  const drawing = useRef(false);
  const streakYes = useRef(0);
  const streakNo = useRef(0);
  const strokes = useRef(0);
  const penIdx = useRef(1);

  const puzzle = useRef<Puzzle | null>(null);
  const puzzleSource = useRef<HTMLCanvasElement | null>(null);
  const puzzleImg = useRef<HTMLCanvasElement | null>(null);
  const hoverCell = useRef<number | null>(null);
  const hoverStart = useRef<number | null>(null);

  const dims = useRef({ w: 960, h: 540 });

  /**
   * Cut the last capture into a square tile sheet at the current cell size.
   * Split out from startPuzzle so a resize can re-cut it without reshuffling.
   */
  const buildSheet = useCallback((size: number) => {
    const src = puzzleSource.current;
    if (!src) return false;
    const { w, h } = dims.current;
    const { cell } = boardRect(size, w, h, PUZZLE_SIDE);
    const side = cell * size;

    const sheet = document.createElement("canvas");
    sheet.width = side;
    sheet.height = side;
    const sctx = sheet.getContext("2d")!;
    const s = Math.min(src.width, src.height);
    sctx.drawImage(
      src,
      (src.width - s) / 2,
      (src.height - s) / 2,
      s,
      s,
      0,
      0,
      side,
      side,
    );
    puzzleImg.current = sheet;
    return true;
  }, []);

  const startPuzzle = useCallback(
    (n?: number) => {
      const size = n ?? puzzle.current?.n ?? 3;
      if (!buildSheet(size)) return;
      puzzle.current = createPuzzle(size);
      hoverCell.current = null;
      hoverStart.current = null;
      switchStart.current = null;
      mode.current = "PUZZLE";
    },
    [buildSheet],
  );

  const capture = useCallback(
    (effect: ImageData, lensName: string) => {
      const shot = document.createElement("canvas");
      shot.width = effect.width;
      shot.height = effect.height;
      shot.getContext("2d")!.putImageData(effect, 0, 0);

      puzzleSource.current = shot;
      photoCount.current += 1;
      flashUntil.current = performance.now() + 300;
      setHasShot(true);

      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, "")
        .slice(0, 15);
      onShot({ url: shot.toDataURL("image/png"), name: `${lensName}_${stamp}.png` });
      startPuzzle();
    },
    [onShot, startPuzzle],
  );

  const dragStart = useRef<{ x: number; y: number; cell: number | null } | null>(
    null,
  );

  /** Canvas pixel coordinates for a pointer event, whatever the CSS size is. */
  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      canvas,
    };
  };

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = puzzle.current;
    if (mode.current !== "PUZZLE" || !p) return;
    const { x, y, canvas } = toCanvas(e);
    const r = boardRect(p.n, canvas.width, canvas.height, PUZZLE_SIDE);
    dragStart.current = { x, y, cell: cellAt(x, y, p.n, r) };
  }, []);

  /**
   * Tap a tile to slide it; or swipe a tile toward the gap. Swiping is what
   * makes it feel right on a phone, where pointing at your own screen is
   * awkward.
   */
  const onPointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = puzzle.current;
    const start = dragStart.current;
    dragStart.current = null;
    if (mode.current !== "PUZZLE" || !p || !start || start.cell === null) return;

    const { x, y, canvas } = toCanvas(e);
    const r = boardRect(p.n, canvas.width, canvas.height, PUZZLE_SIDE);
    const move = swipeMove(p, start.cell, x - start.x, y - start.y, r.cell * 0.25);
    if (move !== null) puzzle.current = slideTo(p, move);
  }, []);

  // Shared by the keyboard shortcuts and the on-screen buttons, since a phone
  // has no keyboard to press.
  const cycleLens = useCallback(() => {
    lensIdx.current = (lensIdx.current + 1) % LENSES.length;
  }, []);

  const toggleMode = useCallback(() => {
    mode.current = mode.current === "LENS" ? "DRAW" : "LENS";
    quad.current = null;
    stillStart.current = switchStart.current = null;
    penLast.current = penSmooth.current = null;
    drawing.current = false;
    streakYes.current = streakNo.current = 0;
    lost.current = 99;
  }, []);

  const clearDraw = useCallback(() => {
    const dc = drawCanvas.current;
    if (dc) dc.getContext("2d")!.clearRect(0, 0, dc.width, dc.height);
    strokes.current = 0;
  }, []);

  const cyclePen = useCallback(() => {
    penIdx.current = (penIdx.current + 1) % PENS.length;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        cycleLens();
      } else if (k === "m") {
        toggleMode();
      } else if (k === "c") {
        clearDraw();
      } else if (k === "p") {
        cyclePen();
      } else if (k === "d") {
        debug.current = !debug.current;
      } else if (k === "r" && mode.current === "PUZZLE") {
        startPuzzle();
      } else if (["3", "4", "5"].includes(k) && mode.current === "PUZZLE") {
        startPuzzle(Number(k));
      } else if (k === "g" && puzzleSource.current) {
        startPuzzle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [startPuzzle, cycleLens, toggleMode, clearDraw, cyclePen]);

  useEffect(() => {
    if (!camReady || !landmarker) return;
    const video = videoRef.current!;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;

    const off = document.createElement("canvas");
    const octx = off.getContext("2d", { willReadFrequently: true })!;
    const dc = document.createElement("canvas");
    drawCanvas.current = dc;
    const dctx = dc.getContext("2d")!;

    let W = 0;
    let H = 0;
    let MIN_OPEN = 0;
    let MAX_JUMP = 0;

    // True only for a phone showing the puzzle, where the board goes
    // full-screen portrait and the feed becomes a cropped backdrop.
    let fullscreen = false;

    /**
     * The canvas normally takes the camera's own aspect ratio, so the feed is
     * never cropped or stretched, and CSS fits it into the padded stage.
     */
    const layout = () => {
      const size = canvasSize(
        video.videoWidth,
        video.videoHeight,
        viewport(fullscreen),
        MAX_WIDTH,
        MAX_HEIGHT,
      );
      W = size.W;
      H = size.H;
      canvas.width = W;
      canvas.height = H;
      off.width = W;
      off.height = H;
      dims.current = { w: W, h: H };
      MIN_OPEN = Math.round(Math.min(W, H) * 0.125);
      MAX_JUMP = Math.round(Math.min(W, H) * 0.167);
      uiScale = W <= 700 ? 1.5 : 1;

      // Keep whatever has been drawn when the viewport changes.
      const keep = document.createElement("canvas");
      keep.width = dc.width || W;
      keep.height = dc.height || H;
      if (dc.width) keep.getContext("2d")!.drawImage(dc, 0, 0);
      dc.width = W;
      dc.height = H;
      if (keep.width) dctx.drawImage(keep, 0, 0, W, H);

      // Tile size depends on the canvas, so the sheet has to be rebuilt.
      if (puzzle.current) buildSheet(puzzle.current.n);
    };

    layout();
    const onResize = () => layout();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);

    let raf = 0;

    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (video.readyState < 2) return;

      const now = performance.now();
      const nowSec = now / 1000;
      const S = uiScale;
      const pad = Math.round(14 * S);
      const row1 = H - pad - Math.round(26 * S); // above the bottom HUD row
      const row2 = H - pad - Math.round(48 * S);

      // Re-lay out when the phone puzzle takes over or gives back the screen.
      const wantFull = isPhone() && mode.current === "PUZZLE";
      if (wantFull !== fullscreen) {
        fullscreen = wantFull;
        layout();
      }

      // Mirror the feed, the way cv2.flip did. Normally the whole frame is
      // drawn at the camera's own aspect ratio: no crop, no zoom, both hands
      // stay in shot. Only the full-screen puzzle crops, and there the feed is
      // just a dim backdrop.
      octx.save();
      octx.translate(W, 0);
      octx.scale(-1, 1);
      if (fullscreen) {
        const c = coverRect(video.videoWidth, video.videoHeight, W, H);
        octx.drawImage(video, c.sx, c.sy, c.sw, c.sh, 0, 0, W, H);
      } else {
        octx.drawImage(video, 0, 0, W, H);
      }
      octx.restore();

      const stamp = Math.max(lastStamp.current + 1, Math.round(now));
      lastStamp.current = stamp;
      const result = landmarker.detectForVideo(off, stamp);

      const hands: HandInfo[] = result.landmarks.map((hand) => ({
        fingers: openFingers(hand),
        px: hand.map((l) => ({ x: l.x * W, y: l.y * H })),
      }));

      const lens = LENSES[lensIdx.current];
      let status = "-";

      ctx.drawImage(off, 0, 0);

      if (mode.current === "LENS") {
        const corners: Pt[] = [];
        for (const { fingers, px } of hands) {
          if (isL(fingers)) {
            corners.push(px[4], px[8]);
          }
        }

        let shift = 0;
        if (corners.length >= 4) {
          const fresh = matchQuad(sortQuad(corners.slice(0, 4)), quad.current);
          if (!quad.current) {
            quad.current = fresh;
          } else {
            shift = maxCornerShift(fresh, quad.current);
            quad.current = lerpQuad(quad.current, fresh, SMOOTH);
          }
          lost.current = 0;
        } else {
          lost.current += 1;
        }

        const active = lost.current < 6 && quad.current !== null;
        if (active) {
          const q = quad.current!;
          if (diagonal(q) < MIN_OPEN) {
            status = "CLOSED";
            stillStart.current = null;
            const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
            const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
            const r = 18 + 6 * Math.sin(nowSec * 6);
            ctx.strokeStyle = GREEN;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.stroke();
            label(ctx, "PULL APART TO OPEN", cx - 118, cy - 40, 17);
          } else {
            const clean = octx.getImageData(0, 0, W, H);
            const r = rectify(clean, q);
            if (r) {
              const effect = lens.fn(r.image);
              const { x1, y1, x2, y2 } = r.bbox;
              if (x2 > x1 && y2 > y1) {
                const region = octx.getImageData(x1, y1, x2 - x1, y2 - y1);
                compositeQuad(region, effect, q, r);
                ctx.putImageData(region, x1, y1);
              }

              if (shift > SHAKE || stillStart.current === null) {
                stillStart.current = now;
              }
              const remain = HOLD_PHOTO - (now - stillStart.current) / 1000;
              status = shift > SHAKE ? "ADJUST" : "HOLD";
              const color = remain > 1 ? GREEN : DEEP;

              // Scan line sweeping down the frame.
              const u = (nowSec * 0.35) % 1;
              ctx.strokeStyle = GREEN;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(
                q[0].x + (q[3].x - q[0].x) * u,
                q[0].y + (q[3].y - q[0].y) * u,
              );
              ctx.lineTo(
                q[1].x + (q[2].x - q[1].x) * u,
                q[1].y + (q[2].y - q[1].y) * u,
              );
              ctx.stroke();
              quadBrackets(ctx, q, color);

              label(
                ctx,
                `${lens.name}  ${effect.width}x${effect.height}`,
                q[0].x,
                Math.max(18, q[0].y - 12),
                15,
                color,
              );

              const progress = Math.min(1, Math.max(0, 1 - remain / HOLD_PHOTO));
              ctx.lineWidth = 4;
              ctx.strokeStyle = TRACK;
              ctx.beginPath();
              ctx.moveTo(q[3].x, q[3].y);
              ctx.lineTo(q[2].x, q[2].y);
              ctx.stroke();
              ctx.strokeStyle = color;
              ctx.beginPath();
              ctx.moveTo(q[3].x, q[3].y);
              ctx.lineTo(
                q[3].x + (q[2].x - q[3].x) * progress,
                q[3].y + (q[2].y - q[3].y) * progress,
              );
              ctx.stroke();

              if (remain <= 0) {
                capture(effect, lens.name);
                stillStart.current = null;
                lost.current = 99;
                quad.current = null;
              } else if (remain < HOLD_PHOTO - 0.25) {
                const num = String(Math.ceil(remain));
                const size = 70 + 12 * Math.abs(Math.sin(remain * Math.PI));
                const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
                const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
                ctx.textAlign = "center";
                label(ctx, num, cx, cy + size / 3, size, color);
                ctx.textAlign = "left";
              }
            }
          }
        } else {
          stillStart.current = null;
          if (lost.current > 20) quad.current = null;
        }

        let trigger: Pt | null = null;
        for (const { fingers, px } of hands) {
          if (isPointStrict(fingers)) {
            trigger = px[8];
            break;
          }
        }
        if (trigger && !active) {
          if (switchStart.current === null) switchStart.current = now;
          const progress = (now - switchStart.current) / 1000 / HOLD_MODE;
          ring(ctx, trigger, 26, progress, GREEN);
          label(ctx, "DRAW MODE", trigger.x - 60, trigger.y - 42, 16);
          if (progress >= 1) {
            mode.current = "DRAW";
            switchStart.current = null;
            quad.current = null;
            penLast.current = penSmooth.current = null;
            drawing.current = false;
            streakYes.current = streakNo.current = 0;
          }
        } else {
          switchStart.current = null;
        }

        for (const h of hands) {
          const ok = isL(h.fingers);
          drawSkeleton(ctx, [h], ok ? "#0f5132aa" : "#6b827966", [4, 8], ok ? GREEN : MUTED);
        }

        if (hands.length < 2) {
          label(
            ctx,
            S === 1
              ? "MAKE AN 'L' WITH BOTH HANDS, JOIN THEM, THEN PULL APART"
              : "TWO 'L' HANDS · JOIN · PULL APART",
            pad,
            row1,
            15,
            MUTED,
          );
        }
      } else if (mode.current === "DRAW") {
        ctx.fillStyle = "rgba(255,255,255,0.74)";
        ctx.fillRect(0, 0, W, H);
        status = "READY";

        let exitPt: Pt | null = null;
        for (const { fingers, px } of hands) {
          if (isPalm(fingers)) {
            exitPt = px[9];
            break;
          }
        }

        if (exitPt) {
          if (switchStart.current === null) switchStart.current = now;
          const progress = (now - switchStart.current) / 1000 / HOLD_MODE;
          ring(ctx, exitPt, 30, progress, GREEN);
          label(ctx, "LENS MODE", exitPt.x - 56, exitPt.y - 46, 16);
          status = "EXIT";
          drawing.current = false;
          penLast.current = penSmooth.current = null;
          if (progress >= 1) {
            mode.current = "LENS";
            switchStart.current = null;
            quad.current = null;
            lost.current = 99;
          }
        } else {
          switchStart.current = null;
          let clearNow = false;
          let drawOk = false;
          let tip: Pt | null = null;

          if (hands.length > 0) {
            const { fingers, px } = hands[0];
            tip = px[8];
            if (isFist(fingers)) clearNow = true;
            else if (isPeace(fingers)) status = "MOVE";
            else if (isPoint(fingers)) drawOk = true;
          }

          if (clearNow) {
            dctx.clearRect(0, 0, W, H);
            strokes.current = 0;
            drawing.current = false;
            penLast.current = penSmooth.current = null;
            streakYes.current = streakNo.current = 0;
            status = "CLEAR";
          } else {
            if (drawOk) {
              streakYes.current += 1;
              streakNo.current = 0;
            } else {
              streakNo.current += 1;
              streakYes.current = 0;
            }
            if (!drawing.current && streakYes.current >= START_NEEDED) {
              drawing.current = true;
            } else if (drawing.current && streakNo.current >= STOP_NEEDED) {
              drawing.current = false;
              penLast.current = penSmooth.current = null;
            }

            if (drawing.current && drawOk && tip) {
              penSmooth.current = penSmooth.current
                ? {
                    x: penSmooth.current.x + PEN_SMOOTH * (tip.x - penSmooth.current.x),
                    y: penSmooth.current.y + PEN_SMOOTH * (tip.y - penSmooth.current.y),
                  }
                : tip;
              const point = penSmooth.current;
              if (penLast.current) {
                const d =
                  Math.abs(point.x - penLast.current.x) +
                  Math.abs(point.y - penLast.current.y);
                if (d < MAX_JUMP) {
                  dctx.strokeStyle = PENS[penIdx.current];
                  dctx.lineWidth = 6;
                  dctx.lineCap = "round";
                  dctx.beginPath();
                  dctx.moveTo(penLast.current.x, penLast.current.y);
                  dctx.lineTo(point.x, point.y);
                  dctx.stroke();
                  strokes.current += 1;
                }
              }
              penLast.current = { ...point };
              status = "DRAW";
              ctx.strokeStyle = PENS[penIdx.current];
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(point.x, point.y, 12, 0, Math.PI * 2);
              ctx.stroke();
            } else if (tip) {
              ctx.strokeStyle = MUTED;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(tip.x, tip.y, 9, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }

        drawSkeleton(ctx, hands, "#0f513288", [4, 8, 12, 16, 20], DEEP);

        // Flat theme: strokes are drawn once, no additive glow pass.
        ctx.drawImage(dc, 0, 0);

        label(ctx, `${status}   STROKES ${strokes.current}`, pad, row1, 15, MUTED);
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.86)";
        ctx.fillRect(0, 0, W, H);
        status = "PLAY";

        const p = puzzle.current;
        const sheet = puzzleImg.current;
        let exitPt: Pt | null = null;
        let pointTip: Pt | null = null;

        for (const { fingers, px } of hands) {
          if (isPalm(fingers)) {
            exitPt = px[9];
            break;
          }
        }

        if (exitPt) {
          hoverCell.current = null;
          hoverStart.current = null;
          if (switchStart.current === null) switchStart.current = now;
          status = "EXIT";
          if ((now - switchStart.current) / 1000 / HOLD_EXIT >= 1) {
            mode.current = "LENS";
            switchStart.current = null;
            quad.current = null;
            lost.current = 99;
          }
        } else {
          switchStart.current = null;
          for (const { fingers, px } of hands) {
            if (isPoint(fingers)) {
              pointTip = px[8];
              break;
            }
          }

          if (p && pointTip) {
            const r = boardRect(p.n, W, H, PUZZLE_SIDE);
            const cell = cellAt(pointTip.x, pointTip.y, p.n, r);
            const canMove =
              cell !== null && !p.done && isNeighbor(cell, p.blank, p.n);

            if (canMove && cell === hoverCell.current) {
              if (now - (hoverStart.current ?? now) >= HOLD_SLIDE * 1000) {
                puzzle.current = slideTo(p, cell);
                hoverCell.current = null;
                hoverStart.current = null;
              }
            } else if (canMove) {
              hoverCell.current = cell;
              hoverStart.current = now;
            } else {
              hoverCell.current = null;
              hoverStart.current = null;
            }
          } else {
            hoverCell.current = null;
            hoverStart.current = null;
          }
        }

        if (p && sheet) {
          const { ox, oy, cell, side } = boardRect(p.n, W, H, PUZZLE_SIDE);
          ctx.strokeStyle = TRACK;
          ctx.lineWidth = 2;
          ctx.strokeRect(ox - 5, oy - 5, side + 10, side + 10);

          if (p.done) {
            ctx.drawImage(sheet, ox, oy, side, side);
            ctx.strokeStyle = Math.floor(nowSec * 3) % 2 ? GREEN : DEEP;
            ctx.lineWidth = 3;
            ctx.strokeRect(ox - 5, oy - 5, side + 10, side + 10);
          } else {
            const anim =
              p.slide && (now - p.slide.at) / 1000 < SLIDE_ANIM ? p.slide : null;

            for (let pos = 0; pos < p.n * p.n; pos++) {
              const tile = p.board[pos];
              const x = ox + (pos % p.n) * cell;
              const y = oy + Math.floor(pos / p.n) * cell;
              if (tile === p.n * p.n - 1) {
                ctx.fillStyle = "#e8f1ec";
                ctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
                continue;
              }
              // The moved tile now sits at `to`; it is drawn by the animation.
              if (anim && pos === anim.to) continue;
              blitTile(ctx, sheet, tile, p.n, cell, x, y, hoverCell.current === pos);
            }

            if (anim) {
              const k = Math.min(1, (now - anim.at) / 1000 / SLIDE_ANIM);
              const sx = ox + (anim.from % p.n) * cell;
              const sy = oy + Math.floor(anim.from / p.n) * cell;
              const dx = ox + (anim.to % p.n) * cell;
              const dy = oy + Math.floor(anim.to / p.n) * cell;
              blitTile(
                ctx,
                sheet,
                anim.tile,
                p.n,
                cell,
                sx + (dx - sx) * k,
                sy + (dy - sy) * k,
                false,
                GREEN,
              );
            }
          }
        }

        drawSkeleton(ctx, hands, "#0f513266", [], MUTED);

        if (exitPt && switchStart.current !== null) {
          ring(
            ctx,
            exitPt,
            30,
            (now - switchStart.current) / 1000 / HOLD_EXIT,
            GREEN,
          );
          label(ctx, "LENS MODE", exitPt.x - 56, exitPt.y - 46, 16);
        } else if (hoverCell.current !== null && pointTip && hoverStart.current) {
          ring(
            ctx,
            pointTip,
            22,
            (now - hoverStart.current) / 1000 / HOLD_SLIDE,
            GREEN,
            3,
          );
        } else if (pointTip) {
          ctx.strokeStyle = MUTED;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(pointTip.x, pointTip.y, 9, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (p?.done) {
          ctx.textAlign = "center";
          label(ctx, "SOLVED!", W / 2, 56 * S, 34, GREEN);
          ctx.textAlign = "left";
          label(
            ctx,
            `${p.moves} MOVES  ${p.elapsed.toFixed(1)} SEC`,
            pad,
            row1,
            15,
            GREEN,
          );
        } else if (p) {
          const elapsed = (now - p.startedAt) / 1000;
          label(
            ctx,
            `MOVES ${p.moves}   ${elapsed.toFixed(1)} SEC`,
            pad,
            row1,
            15,
            MUTED,
          );
          label(
            ctx,
            S === 1
              ? "POINT AT A TILE NEXT TO THE GAP  |  OPEN PALM = EXIT"
              : "SWIPE OR TAP A TILE · PALM = EXIT",
            pad,
            row2,
            13,
            MUTED,
          );
        }
      }

      // Shared HUD. Right-aligned items are placed against the edge rather
      // than at a measured offset, so they cannot overflow a narrow canvas.
      if (Math.floor(nowSec * 2) % 2 === 0) {
        ctx.fillStyle = GREEN;
        ctx.beginPath();
        ctx.arc(pad + 6 * S, 22 * S, 6 * S, 0, Math.PI * 2);
        ctx.fill();
      }
      label(ctx, "REC", pad + 18 * S, 28 * S, 17);

      ctx.textAlign = "right";
      label(ctx, new Date().toLocaleTimeString(), W - pad, 28 * S, 15);
      ctx.textAlign = "left";

      const fps = prevTime.current ? 1000 / (now - prevTime.current) : 0;
      prevTime.current = now;

      // Hand count is always on: without it there is no way to tell whether
      // the second hand is actually being picked up.
      label(
        ctx,
        `HANDS ${hands.length}/2`,
        pad,
        H - pad,
        16,
        hands.length === 2 ? GREEN : INK,
      );
      ctx.textAlign = "right";
      label(
        ctx,
        `${mode.current} · ${lens.name} · ${Math.round(fps)}FPS · ${photoCount.current}`,
        W - pad,
        H - pad,
        14,
      );
      ctx.textAlign = "left";

      // Secondary readout; skipped on a phone where it would crowd the HUD.
      if (S === 1 && mode.current === "LENS" && quad.current && lost.current < 6) {
        const { roll, pitch, yaw } = orientation(quad.current);
        const fmt = (v: number) => (v >= 0 ? `+${v.toFixed(0)}` : v.toFixed(0));
        ctx.textAlign = "right";
        label(
          ctx,
          `ROLL ${fmt(roll)}  PITCH ${fmt(pitch)}  YAW ${fmt(yaw)}`,
          W - pad,
          H - pad - 24,
          14,
          GREEN,
        );
        ctx.textAlign = "left";
      }

      if (debug.current) {
        const bits = hands
          .map((h) => h.fingers.map((x) => (x ? "1" : "0")).join(""))
          .join(" ");
        label(ctx, `FINGERS[${bits}]  ${status}`, pad, H - pad - 26 * S, 13, GREEN);
      }

      if (now < flashUntil.current) {
        ctx.fillStyle = `rgba(255,255,255,${(flashUntil.current - now) / 300})`;
        ctx.fillRect(0, 0, W, H);
      }

      // Push to React only when the label actually changes, so the render
      // loop is never torn down and restarted mid-session.
      if (hudRef.current.mode !== mode.current || hudRef.current.lens !== lens.name) {
        hudRef.current = { mode: mode.current, lens: lens.name };
        setHud(hudRef.current);
      }
    };

    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, [camReady, landmarker, videoRef, capture, buildSheet]);

  const error = camError ?? modelError;

  return (
    <div className={`stage${hud.mode === "PUZZLE" ? " fullscreen" : ""}`}>
      <video ref={videoRef} playsInline muted style={{ display: "none" }} />
      <canvas
        ref={canvasRef}
        className={`feed${hud.mode === "PUZZLE" ? " playing" : ""}`}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragStart.current = null;
        }}
      />
      {!error && (!camReady || !landmarker) && (
        <div className="overlay">
          <p>{!landmarker ? "Loading hand model…" : "Starting camera…"}</p>
        </div>
      )}
      {error && (
        <div className="overlay error">
          <p>{error}</p>
          <small>
            The camera needs permission, and the page must be on localhost or
            https.
          </small>
        </div>
      )}

      <div className="controls">
        <span className="chip">
          {hud.mode} · {hud.lens}
        </span>
        {hud.mode === "LENS" && <button onClick={cycleLens}>LENS ▸</button>}
        {hud.mode !== "PUZZLE" && (
          <button onClick={toggleMode}>
            {hud.mode === "DRAW" ? "TO LENS" : "TO DRAW"}
          </button>
        )}
        {hud.mode === "DRAW" && (
          <>
            <button onClick={cyclePen}>PEN</button>
            <button onClick={clearDraw}>CLEAR</button>
          </>
        )}
        {hud.mode === "PUZZLE" && (
          <>
            <button onClick={() => startPuzzle()}>SHUFFLE</button>
            {[3, 4, 5].map((n) => (
              <button key={n} onClick={() => startPuzzle(n)}>
                {n}×{n}
              </button>
            ))}
            <button
              onClick={() => {
                mode.current = "LENS";
                quad.current = null;
                lost.current = 99;
                switchStart.current = null;
              }}
            >
              EXIT
            </button>
          </>
        )}
        {hud.mode !== "PUZZLE" && hasShot && (
          <button onClick={() => startPuzzle()}>PUZZLE</button>
        )}
      </div>
    </div>
  );
}

function blitTile(
  ctx: CanvasRenderingContext2D,
  sheet: HTMLCanvasElement,
  tile: number,
  n: number,
  cell: number,
  x: number,
  y: number,
  hovered: boolean,
  forced?: string,
) {
  const sx = (tile % n) * cell;
  const sy = Math.floor(tile / n) * cell;
  ctx.drawImage(sheet, sx + 2, sy + 2, cell - 4, cell - 4, x + 2, y + 2, cell - 4, cell - 4);
  ctx.strokeStyle = forced ?? (hovered ? GREEN : TRACK);
  ctx.lineWidth = forced || hovered ? 2 : 1;
  ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
  ctx.font = `600 15px ui-monospace, monospace`;
  ctx.lineWidth = 5;
  ctx.strokeStyle = HALO;
  ctx.lineJoin = "round";
  ctx.strokeText(String(tile + 1), x + 10, y + 24);
  ctx.fillStyle = INK;
  ctx.fillText(String(tile + 1), x + 10, y + 24);
}
