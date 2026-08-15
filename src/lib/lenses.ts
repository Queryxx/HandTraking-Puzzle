export type LensFn = (img: ImageData) => ImageData;
export type Lens = { name: string; fn: LensFn };

function clone(img: ImageData) {
  return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
}

/** Separable box blur, run twice to approximate a gaussian. */
function blur(img: ImageData, radius: number): ImageData {
  const { width: w, height: h } = img;
  let src = img.data;
  const tmp = new Uint8ClampedArray(src.length);
  const out = new Uint8ClampedArray(src.length);

  for (let pass = 0; pass < 2; pass++) {
    // horizontal
    for (let y = 0; y < h; y++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let count = 0;
        for (let x = -radius; x <= radius; x++) {
          const cx = Math.min(w - 1, Math.max(0, x));
          sum += src[(y * w + cx) * 4 + c];
          count++;
        }
        for (let x = 0; x < w; x++) {
          tmp[(y * w + x) * 4 + c] = sum / count;
          const add = Math.min(w - 1, x + radius + 1);
          const rem = Math.max(0, x - radius);
          sum += src[(y * w + add) * 4 + c] - src[(y * w + rem) * 4 + c];
        }
      }
    }
    // vertical
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let count = 0;
        for (let y = -radius; y <= radius; y++) {
          const cy = Math.min(h - 1, Math.max(0, y));
          sum += tmp[(cy * w + x) * 4 + c];
          count++;
        }
        for (let y = 0; y < h; y++) {
          out[(y * w + x) * 4 + c] = sum / count;
          const add = Math.min(h - 1, y + radius + 1);
          const rem = Math.max(0, y - radius);
          sum += tmp[(add * w + x) * 4 + c] - tmp[(rem * w + x) * 4 + c];
        }
      }
    }
    src = out;
  }

  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return new ImageData(out, w, h);
}

/** Unsharp mask: original + amount * (original - blurred). */
function sharpen(img: ImageData, amount: number, radius = 2): ImageData {
  const b = blur(img, radius);
  const out = clone(img);
  const o = out.data;
  const s = img.data;
  const bd = b.data;
  for (let i = 0; i < o.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      o[i + c] = s[i + c] + amount * (s[i + c] - bd[i + c]);
    }
  }
  return out;
}

/**
 * Stretch the luminance range between its 1st and 99th percentile,
 * leaving hue and saturation alone. Stands in for the desktop app's
 * CLAHE-on-the-L-channel step.
 */
function autoLevels(img: ImageData): ImageData {
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const luma = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    hist[luma | 0]++;
  }
  const total = d.length / 4;
  const cut = total * 0.01;
  let lo = 0;
  let hi = 255;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc > cut) {
      lo = i;
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc > cut) {
      hi = i;
      break;
    }
  }
  if (hi - lo < 8) return clone(img);

  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = ((i - lo) * 255) / (hi - lo);

  const out = clone(img);
  const o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    for (let c = 0; c < 3; c++) o[i + c] = lut[d[i + c]];
  }
  return out;
}

function channelLut(img: ImageData, warm: boolean): ImageData {
  const up = new Uint8ClampedArray(256);
  const down = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    up[i] = i * 1.07 + 4;
    down[i] = i * 0.93;
  }
  const out = clone(img);
  const o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    o[i] = warm ? up[o[i]] : down[o[i]]; // red
    o[i + 2] = warm ? down[o[i + 2]] : up[o[i + 2]]; // blue
  }
  return out;
}

const mNatural: LensFn = (img) => img;

const mClear: LensFn = (img) => sharpen(autoLevels(img), 0.45);

const mSharp: LensFn = (img) => sharpen(img, 1.0);

const mWarm: LensFn = (img) => channelLut(autoLevels(img), true);

const mCool: LensFn = (img) => channelLut(autoLevels(img), false);

const mSoft: LensFn = (img) => {
  const b = blur(img, 4);
  const out = clone(img);
  const o = out.data;
  const s = img.data;
  const bd = b.data;
  for (let i = 0; i < o.length; i += 4) {
    for (let c = 0; c < 3; c++) o[i + c] = s[i + c] * 0.65 + bd[i + c] * 0.35 + 4;
  }
  return out;
};

const mMono: LensFn = (img) => {
  const out = autoLevels(img);
  const o = out.data;
  for (let i = 0; i < o.length; i += 4) {
    const luma = (o[i] * 299 + o[i + 1] * 587 + o[i + 2] * 114) / 1000;
    o[i] = o[i + 1] = o[i + 2] = luma;
  }
  return out;
};

export const LENSES: Lens[] = [
  { name: "NATURAL", fn: mNatural },
  { name: "CLEAR", fn: mClear },
  { name: "SHARP", fn: mSharp },
  { name: "WARM", fn: mWarm },
  { name: "COOL", fn: mCool },
  { name: "SOFT", fn: mSoft },
  { name: "MONO", fn: mMono },
];
