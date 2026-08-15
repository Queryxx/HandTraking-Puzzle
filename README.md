# HANDLENS

A browser hand-tracking camera: frame a photo with your hands, then solve it as
a sliding puzzle.

HANDLENS uses Google's MediaPipe Hand Landmarker — running entirely in the
browser through WebAssembly — to track both of your hands in real time. Make an
"L" shape with each hand, join them and pull apart to open a viewfinder. A live
filter is applied **only inside that frame**, so you see the effect exactly
where the photo will be. Hold still for three seconds and it captures. Every
capture immediately becomes a sliding puzzle you can solve by pointing at tiles
in mid-air or swiping them on a touchscreen. There is also a draw mode for
sketching with your fingertip.

No server, no CDN, no uploads. The model and the runtime are bundled locally,
so nothing you point the camera at ever leaves your machine.

**React 19 · TypeScript · Vite · MediaPipe Tasks Vision (WASM) · Canvas 2D**

---

## Getting started

### 1. Clone

```bash
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>
```

> Replace `<your-username>/<your-repo>` with your own repository. If the web app
> lives in a subfolder of the repo, `cd` into that folder before continuing.

### 2. Install

```bash
npm install
```

Requires **Node 20 or newer**.

### 3. Check the offline assets

The app loads two things from `public/` instead of a CDN. Confirm both exist
after cloning:

```
public/models/hand_landmarker.task      7.5 MB
public/wasm/vision_wasm_internal.js
public/wasm/vision_wasm_internal.wasm
public/wasm/vision_wasm_nosimd_internal.js
public/wasm/vision_wasm_nosimd_internal.wasm
```

They total about 30 MB. If your repository does not track files that large,
they will be missing after a clone — recreate them with:

```bash
mkdir -p public/wasm public/models

cp node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js \
   node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm \
   node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.js \
   node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm \
   public/wasm/

curl -L -o public/models/hand_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
```

The wasm files come straight out of `node_modules`, so `npm install` has to run
first.

### 4. Run

```bash
npm run dev
```

Open <http://localhost:5173> and allow camera access when prompted.

> **The camera only works on `localhost` or `https`.** Browsers block
> `getUserMedia` on plain `http`, so opening the page over your LAN IP will
> fail unless you serve it over https.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | dev server with hot reload |
| `npm run build` | production bundle into `dist/` |
| `npm run preview` | serve the built `dist/` locally |
| `npm test` | 97 logic assertions, no browser needed |
| `npm run lint` | ESLint |

---

## How to use it

### Taking a photo

1. Hold **both hands up** to the camera. The `HANDS n/2` readout at the bottom
   turns green when it can see both.
2. Make an **"L"** with each hand — thumb and index finger extended, other
   fingers curled.
3. **Join your hands**, then **pull them apart** to open the frame.
4. **Hold still.** A countdown runs; the ring fills; it captures at zero.
5. The capture becomes a **sliding puzzle** straight away.

Photos also appear in a strip below the video. Click one to download it.

### Solving the puzzle

- **Point** at a tile next to the empty gap and hold briefly — it slides.
- Or **tap** a tile.
- Or **swipe** a tile toward the gap. Swiping out of the gap pulls the
  neighbouring tile in.
- **Open palm**, held for two seconds, returns to camera mode.

### Drawing

- From camera mode, **point and hold** to enter draw mode.
- **Point** to draw, **fist** to erase everything, **open palm** to go back.

### Gestures at a glance

| Gesture | Does |
| --- | --- |
| Two "L" hands, joined then pulled apart | opens the frame |
| Hold still 3s | captures, then starts the puzzle |
| Point at a tile beside the gap | slides it |
| Point and hold (camera mode) | enters draw mode |
| Open palm, hold 2s | back to camera mode |
| Fist | clears the drawing |

### Keyboard

| Key | Does |
| --- | --- |
| `Space` | next lens |
| `M` | switch camera / draw mode |
| `C` | clear the drawing |
| `P` | pen colour |
| `G` | replay the last capture as a puzzle |
| `R` | reshuffle |
| `3` `4` `5` | puzzle grid size |
| `D` | debug overlay |

Every shortcut also has an on-screen button, since phones have no keyboard.

---

## Lenses

Seven filters, cycled with `Space` or the **LENS** button. All of them keep the
camera's real colours, and all of them are applied **only inside the hand
frame** — never to the whole screen.

| Lens | Effect |
| --- | --- |
| `NATURAL` | raw camera, no processing at all |
| `CLEAR` | evens out lighting, mild sharpen |
| `SHARP` | unsharp mask |
| `WARM` | slight warm shift |
| `COOL` | slight cool shift |
| `SOFT` | soft glow |
| `MONO` | black and white |

---

## On mobile

The camera sits in a padded stage at the **camera's own aspect ratio** — a
normal 1x view, never cropped or zoomed, so your full field of view is visible
and both hands stay in shot.

The **puzzle** is the one thing that goes full-screen portrait, which makes the
board noticeably larger and easier to swipe. Touch gestures are only captured
while the puzzle is on screen, so everywhere else you can still scroll the page
normally.

---

## Project structure

```
public/models/        the hand landmarker model
public/wasm/          MediaPipe's WebAssembly runtime

src/lib/geometry.ts   quad sorting, corner matching, homography solver
src/lib/warp.ts       rectify() and compositeQuad() — the perspective warp pair
src/lib/lenses.ts     the 7 lens effects, on ImageData
src/lib/gestures.ts   openFingers() and the L / point / fist / palm tests
src/lib/puzzle.ts     shuffle, slide, win check, hit testing, swipe rules
src/lib/layout.ts     responsive canvas sizing and cover-cropping
src/hooks/useVision.ts       camera and hand landmarker loaders
src/components/HandLens.tsx  the render loop and all three modes
test/logic.test.ts    97 assertions over the pure logic
```

The maths lives in `src/lib/` as plain functions with no DOM dependencies,
which is what makes it testable without a browser.

---

## Theme

Flat, white surfaces with dark green ink — no gradients, no shadows, no glow.
The canvas overlay uses the same palette: every mark is dark green on a white
halo, so it stays readable over a camera feed of any brightness without tinting
the video itself.

| Token | Value | Used for |
| --- | --- | --- |
| `--green` | `#16a34a` | active state, progress, solved |
| `--deep` | `#0f5132` | primary dark green, headings |
| `--ink` | `#0d1f18` | default text |
| `--muted` | `#5f7369` | inactive |
| `--surface` | `#f4f8f6` | panels |

---

## Troubleshooting

**"Loading hand model…" never finishes.** The files in `public/` are probably
missing — see step 3 above. Check the browser's Network tab for a 404 on
`hand_landmarker.task`.

**Camera error / black video.** The page must be on `localhost` or `https`.
Also check that no other app is holding the camera open.

**It only sees one hand.** Both hands need to be fully in frame and reasonably
lit. Watch the `HANDS n/2` readout — it turns green at two.

**The frame will not open.** Your hands need to make clear "L" shapes with the
other three fingers curled down, and be far enough apart to pass the minimum
size.

---

## Notes

Built from a Python desktop version (`main.py`) using OpenCV and MediaPipe. Two
things work differently in the browser:

- OpenCV's CLAHE has no browser equivalent, so the contrast-evening step uses a
  luminance percentile stretch. Same intent, slightly gentler.
- Blur is a two-pass box blur rather than a true gaussian — visually close at
  these radii and much faster in plain JavaScript.

If you would rather load MediaPipe from a CDN and ship a small `dist/`, point
`FilesetResolver.forVisionTasks()` in `src/hooks/useVision.ts` at
`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm` and delete
`public/wasm/`. The app then needs a network connection on first load.
