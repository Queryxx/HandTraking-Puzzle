import {
  applyMatrix,
  matchQuad,
  orientation,
  pointInQuad,
  solvePerspective,
  sortQuad,
  type Quad,
} from "../src/lib/geometry";
import { compositeQuad, rectify } from "../src/lib/warp";
import { LENSES } from "../src/lib/lenses";
import {
  boardRect,
  cellAt,
  createPuzzle,
  isNeighbor,
  isSolved,
  slideTo,
  swipeMove,
} from "../src/lib/puzzle";
import { canvasSize, coverRect } from "../src/lib/layout";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`  ok   ${name}${detail ? "  " + detail : ""}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}  ${detail}`);
  }
}

// ---------------------------------------------------------------- geometry
console.log("\ngeometry");
{
  const q: Quad = [
    { x: 10, y: 10 },
    { x: 200, y: 30 },
    { x: 190, y: 160 },
    { x: 20, y: 150 },
  ];
  const rect: Quad = [
    { x: 0, y: 0 },
    { x: 99, y: 0 },
    { x: 99, y: 49 },
    { x: 0, y: 49 },
  ];
  const h = solvePerspective(q, rect)!;
  check("solvePerspective returns a matrix", h !== null);
  let worst = 0;
  q.forEach((p, i) => {
    const m = applyMatrix(h, p.x, p.y);
    worst = Math.max(worst, Math.hypot(m.x - rect[i].x, m.y - rect[i].y));
  });
  check("corners map onto the target rect", worst < 1e-6, `err=${worst.toExponential(2)}`);

  const inv = solvePerspective(rect, q)!;
  const round = applyMatrix(inv, ...(Object.values(applyMatrix(h, 55, 77)) as [number, number]));
  check(
    "forward then inverse is identity",
    Math.hypot(round.x - 55, round.y - 77) < 1e-6,
  );

  check("degenerate quad rejected", solvePerspective(
    [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }] as Quad,
    rect,
  ) === null);

  check("point inside quad detected", pointInQuad(100, 80, q));
  check("point outside quad rejected", !pointInQuad(400, 80, q));

  const shuffledCorners = [
    { x: 190, y: 160 },
    { x: 10, y: 10 },
    { x: 20, y: 150 },
    { x: 200, y: 30 },
  ];
  const sorted = sortQuad(shuffledCorners);
  check(
    "sortQuad puts top-left first, then clockwise",
    sorted[0].x === 10 && sorted[1].x === 200 && sorted[2].x === 190,
    JSON.stringify(sorted.map((p) => `${p.x},${p.y}`)),
  );

  // matchQuad must pick the rotation closest to the previous frame.
  const rotated = [sorted[2], sorted[3], sorted[0], sorted[1]] as Quad;
  const matched = matchQuad(rotated, sorted);
  check(
    "matchQuad re-aligns a rotated corner order",
    matched.every((p, i) => p.x === sorted[i].x && p.y === sorted[i].y),
  );

  const flat: Quad = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 60 },
    { x: 0, y: 60 },
  ];
  const o = orientation(flat);
  check(
    "orientation of an axis-aligned rect is ~0",
    Math.abs(o.roll) < 1e-6 && Math.abs(o.pitch) < 1e-6 && Math.abs(o.yaw) < 1e-6,
  );
}

// ------------------------------------------------------------------- warp
console.log("\nwarp");
{
  const W = 400;
  const H = 300;
  const src = new ImageData(W, H);
  // Distinct gradient so a wrong sample is obvious.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      src.data[i] = (x * 255) / W;
      src.data[i + 1] = (y * 255) / H;
      src.data[i + 2] = 128;
      src.data[i + 3] = 255;
    }
  }

  const quad: Quad = [
    { x: 100, y: 60 },
    { x: 300, y: 80 },
    { x: 290, y: 240 },
    { x: 110, y: 220 },
  ];

  const r = rectify(src, quad)!;
  check("rectify produces an image", !!r, `${r.image.width}x${r.image.height}`);

  // The rectified top-left pixel should equal the source near quad corner 0.
  const px = (img: ImageData, x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  };
  const corner = px(r.image, 1, 1);
  const expect = px(src, 101, 61);
  const dc = Math.max(...corner.map((v, i) => Math.abs(v - expect[i])));
  check("rectified corner samples the right source pixel", dc <= 6, `maxdiff=${dc}`);

  check(
    "tiny quad is rejected",
    rectify(src, [
      { x: 0, y: 0 },
      { x: 8, y: 0 },
      { x: 8, y: 8 },
      { x: 0, y: 8 },
    ]) === null,
  );

  // The headline guarantee: the lens never paints outside the hand frame.
  for (const lens of LENSES) {
    const region = new ImageData(
      new Uint8ClampedArray(src.data),
      W,
      H,
    );
    const before = new Uint8ClampedArray(region.data);
    const rr = rectify(src, quad)!;
    const effect = lens.fn(rr.image);
    // composite expects a region whose origin is the bbox; use bbox 0,0 here
    // by passing the full frame with a bbox that starts at 0.
    const full = { ...rr, bbox: { ...rr.bbox } };
    const crop = new ImageData(
      new Uint8ClampedArray(region.data),
      W,
      H,
    );
    // emulate the component: region starts at bbox origin
    const bw = full.bbox.x2 - full.bbox.x1;
    const bh = full.bbox.y2 - full.bbox.y1;
    const sub = new ImageData(bw, bh);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const si = ((y + full.bbox.y1) * W + (x + full.bbox.x1)) * 4;
        const di = (y * bw + x) * 4;
        for (let c = 0; c < 4; c++) sub.data[di + c] = crop.data[si + c];
      }
    }
    compositeQuad(sub, effect, quad, full);

    // Write the region back and compare against the original frame.
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const di = ((y + full.bbox.y1) * W + (x + full.bbox.x1)) * 4;
        const si = (y * bw + x) * 4;
        for (let c = 0; c < 3; c++) region.data[di + c] = sub.data[si + c];
      }
    }

    let outsideChanged = 0;
    let insideChanged = 0;
    let insideTotal = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const changed =
          region.data[i] !== before[i] ||
          region.data[i + 1] !== before[i + 1] ||
          region.data[i + 2] !== before[i + 2];
        if (pointInQuad(x + 0.5, y + 0.5, quad)) {
          insideTotal++;
          if (changed) insideChanged++;
        } else if (changed) {
          outsideChanged++;
        }
      }
    }
    check(
      `${lens.name}: nothing painted outside the hand frame`,
      outsideChanged === 0,
      `inside changed ${Math.round((insideChanged / insideTotal) * 100)}%`,
    );
  }
}

// ----------------------------------------------------------------- lenses
console.log("\nlenses");
{
  const w = 64;
  const h = 48;
  const img = new ImageData(w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = 120;
    img.data[i + 1] = 90;
    img.data[i + 2] = 60;
    img.data[i + 3] = 255;
  }
  const avg = (d: ImageData, c: number) => {
    let s = 0;
    for (let i = c; i < d.data.length; i += 4) s += d.data[i];
    return s / (d.data.length / 4);
  };

  for (const lens of LENSES) {
    const out = lens.fn(
      new ImageData(new Uint8ClampedArray(img.data), w, h),
    );
    check(
      `${lens.name} keeps dimensions and opacity`,
      out.width === w && out.height === h && out.data[3] === 255,
    );
  }

  const warm = LENSES.find((l) => l.name === "WARM")!.fn(
    new ImageData(new Uint8ClampedArray(img.data), w, h),
  );
  const cool = LENSES.find((l) => l.name === "COOL")!.fn(
    new ImageData(new Uint8ClampedArray(img.data), w, h),
  );
  check(
    "WARM pushes red above blue",
    avg(warm, 0) - avg(warm, 2) > avg(img, 0) - avg(img, 2),
    `r-b ${(avg(warm, 0) - avg(warm, 2)).toFixed(1)} vs ${(avg(img, 0) - avg(img, 2)).toFixed(1)}`,
  );
  check(
    "COOL pushes blue above red",
    avg(cool, 0) - avg(cool, 2) < avg(img, 0) - avg(img, 2),
  );

  const mono = LENSES.find((l) => l.name === "MONO")!.fn(
    new ImageData(new Uint8ClampedArray(img.data), w, h),
  );
  check(
    "MONO is fully desaturated",
    mono.data[0] === mono.data[1] && mono.data[1] === mono.data[2],
  );

  const natural = LENSES.find((l) => l.name === "NATURAL")!.fn(
    new ImageData(new Uint8ClampedArray(img.data), w, h),
  );
  check(
    "NATURAL leaves pixels untouched",
    natural.data[0] === 120 && natural.data[1] === 90 && natural.data[2] === 60,
  );
}

// ----------------------------------------------------------------- puzzle
console.log("\npuzzle");
{
  for (const n of [3, 4, 5]) {
    const p = createPuzzle(n);
    const sorted = [...p.board].sort((a, b) => a - b);
    check(
      `n=${n}: every tile present exactly once`,
      sorted.every((v, i) => v === i),
    );
    check(`n=${n}: does not start solved`, !isSolved(p.board));
    check(`n=${n}: blank index matches the gap tile`, p.board[p.blank] === n * n - 1);

    // Solvability: a legal-move shuffle is always solvable, and any legal move
    // must be reversible back to the exact prior state.
    const before = [...p.board];
    const move = [...Array(n * n).keys()].find((q) => isNeighbor(q, p.blank, n))!;
    const moved = slideTo(p, move);
    check(`n=${n}: legal move applied`, moved.moves === 1 && moved.blank === move);
    const back = slideTo(moved, p.blank);
    check(
      `n=${n}: move then undo restores the board`,
      back.board.every((v, i) => v === before[i]),
    );
  }

  const p = createPuzzle(3);
  const far = [...Array(9).keys()].find(
    (q) => q !== p.blank && !isNeighbor(q, p.blank, 3),
  )!;
  check("non-adjacent move rejected", slideTo(p, far) === p);
  check("null move rejected", slideTo(p, null) === p);

  const nearly = { ...createPuzzle(3), board: [0, 1, 2, 3, 4, 5, 6, 8, 7], blank: 7, done: false };
  nearly.board[7] = 8;
  nearly.board[8] = 7;
  const solved = slideTo(nearly, 8);
  check("win detected on the final move", solved.done && solved.moves === 1);
  check("no moves accepted after solving", slideTo(solved, 7) === solved);

  const r = boardRect(3, 960, 720, 456);
  check(
    "board fits inside the canvas",
    r.ox >= 0 && r.oy >= 0 && r.ox + r.side <= 960 && r.oy + r.side <= 720,
    `${r.side}px at ${r.ox},${r.oy}`,
  );
  check("hit test: top-left cell", cellAt(r.ox + 3, r.oy + 3, 3, r) === 0);
  check(
    "hit test: bottom-right cell",
    cellAt(r.ox + r.side - 3, r.oy + r.side - 3, 3, r) === 8,
  );
  check("hit test: outside the board", cellAt(r.ox - 20, r.oy, 3, r) === null);
}

// ----------------------------------------------------------------- layout
console.log("\nlayout (responsive)");
{
  // The whole point: the canvas ALWAYS matches the camera's aspect ratio, on
  // every device. Nothing is cropped, so the field of view stays 1x and both
  // hands stay in shot.
  const cameras: [number, number, string][] = [
    [640, 480, "4:3"],
    [1280, 720, "16:9"],
    [1920, 1080, "16:9hd"],
    [720, 1280, "portrait"],
  ];
  for (const [vw, vh, tag] of cameras) {
    for (const phone of [false, true]) {
      const view = { w: phone ? 390 : 1400, h: phone ? 844 : 900, phone };
      const s = canvasSize(vw, vh, view);
      check(
        `${tag} on ${phone ? "phone  " : "desktop"}: canvas keeps the camera aspect`,
        Math.abs(vw / vh - s.W / s.H) < 0.01,
        `${s.W}x${s.H}`,
      );
      check(
        `${tag} on ${phone ? "phone  " : "desktop"}: never upscales past the camera`,
        s.W <= vw && s.H <= vh,
      );
    }
  }

  const d = canvasSize(640, 480, { w: 1400, h: 900, phone: false });
  check("desktop fits inside the cap", d.W <= 960 && d.H <= 720, `${d.W}x${d.H}`);

  const phone = canvasSize(1280, 720, { w: 390, h: 844, phone: true });
  check(
    "phone uses a cheaper working resolution",
    phone.W <= 640 && phone.H <= 640,
    `${phone.W}x${phone.H}`,
  );

  for (const n of [3, 4, 5]) {
    const pr = boardRect(n, phone.W, phone.H, 456);
    check(
      `board fits the phone canvas at ${n}x${n}`,
      pr.ox >= 0 &&
        pr.ox + pr.side <= phone.W &&
        pr.oy >= 0 &&
        pr.oy + pr.side <= phone.H,
      `${pr.side}px at ${pr.ox},${pr.oy}`,
    );
  }

  // Phone puzzle mode is the one case that leaves the camera's aspect behind.
  const view = { w: 390, h: 844, phone: true, fullscreen: true };
  const full = canvasSize(1280, 720, view);
  check("phone puzzle canvas is portrait", full.H > full.W, `${full.W}x${full.H}`);
  check(
    "phone puzzle canvas matches the viewport aspect",
    Math.abs(390 / 844 - full.W / full.H) < 0.02,
    `${(full.W / full.H).toFixed(3)} vs ${(390 / 844).toFixed(3)}`,
  );
  check(
    "fullscreen only applies on a phone",
    canvasSize(1280, 720, { ...view, phone: false }).W === 960,
  );
  check(
    "the camera keeps its aspect when the puzzle is not fullscreen",
    Math.abs(
      1280 / 720 -
        (() => {
          const s = canvasSize(1280, 720, { ...view, fullscreen: false });
          return s.W / s.H;
        })(),
    ) < 0.01,
  );

  // Cropping the backdrop into that portrait canvas must not distort it.
  const c = coverRect(1280, 720, full.W, full.H);
  check(
    "puzzle backdrop crop matches the canvas aspect",
    Math.abs(c.sw / c.sh - full.W / full.H) < 0.001,
    `crop ${c.sw.toFixed(0)}x${c.sh.toFixed(0)}`,
  );
  check(
    "puzzle backdrop crop stays inside the frame and is centred",
    c.sx >= -0.01 &&
      c.sy >= -0.01 &&
      c.sx + c.sw <= 1280.01 &&
      c.sy + c.sh <= 720.01 &&
      Math.abs(c.sx - (1280 - c.sw) / 2) < 0.01,
  );

  // A full-screen board should be substantially bigger than the padded one.
  const smallBoard = boardRect(3, phone.W, phone.H, 456);
  const bigBoard = boardRect(3, full.W, full.H, 456);
  check(
    "fullscreen board fits its canvas",
    bigBoard.ox >= 0 &&
      bigBoard.ox + bigBoard.side <= full.W &&
      bigBoard.oy >= 0 &&
      bigBoard.oy + bigBoard.side <= full.H,
    `${bigBoard.side}px at ${bigBoard.ox},${bigBoard.oy}`,
  );
  check(
    "fullscreen board is bigger than the padded one",
    bigBoard.side > smallBoard.side,
    `${bigBoard.side}px vs ${smallBoard.side}px`,
  );
}

// ------------------------------------------------------------------ swipe
console.log("\nswipe");
{
  // Fixed 3x3 board with the gap at position 4 (the centre).
  const p = { ...createPuzzle(3), board: [0, 1, 2, 3, 8, 5, 6, 7, 4], blank: 4, done: false };
  const T = 20;

  check("tap under the threshold slides that tile", swipeMove(p, 1, 3, -2, T) === 1);
  check("tile above the gap, swiped down", swipeMove(p, 1, 0, 60, T) === 1);
  check("tile left of the gap, swiped right", swipeMove(p, 3, 60, 0, T) === 3);
  check("tile right of the gap, swiped left", swipeMove(p, 5, -60, 0, T) === 5);
  check("tile below the gap, swiped up", swipeMove(p, 7, 0, -60, T) === 7);

  check("swiping away from the gap does nothing", swipeMove(p, 1, 0, -60, T) === null);
  check("swiping a tile not touching the gap does nothing", swipeMove(p, 0, 60, 0, T) === null);
  check("swiping off the board edge does nothing", swipeMove(p, 0, -60, 0, T) === null);
  check("swipe with no start cell does nothing", swipeMove(p, null, 60, 0, T) === null);

  check(
    "sloppy diagonal snaps to the dominant axis",
    swipeMove(p, 3, 60, 25, T) === 3,
  );
  check(
    "dragging out of the gap pulls that neighbour in",
    swipeMove(p, 4, -60, 0, T) === 3,
  );

  // And the chosen move must actually be legal when applied.
  for (const start of [1, 3, 5, 7]) {
    const dirs: [number, number][] = [[0, 60], [60, 0], [-60, 0], [0, -60]];
    for (const [dx, dy] of dirs) {
      const m = swipeMove(p, start, dx, dy, T);
      if (m === null) continue;
      const after = slideTo(p, m);
      check(
        `swipe from ${start} (${dx},${dy}) produces a legal move`,
        after !== p && after.moves === 1,
      );
    }
  }
}

console.log(
  failures === 0 ? "\nALL TESTS PASSED\n" : `\n${failures} TEST(S) FAILED\n`,
);
if (failures > 0) process.exit(1);
