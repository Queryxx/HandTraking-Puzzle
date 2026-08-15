export type Viewport = {
  w: number;
  h: number;
  phone: boolean;
  /** Phone puzzle mode: the board takes over the whole screen. */
  fullscreen?: boolean;
};

/**
 * Working resolution for the canvas.
 *
 * Normally it matches the camera's own aspect ratio and the whole frame is
 * drawn — nothing cropped, so the field of view stays 1x and both hands stay
 * in shot. The one exception is a phone in puzzle mode, where the canvas takes
 * the viewport's portrait shape so the board can fill the screen; there the
 * feed is only a dim backdrop, so cropping it costs nothing.
 */
export function canvasSize(
  videoW: number,
  videoH: number,
  view: Viewport,
  maxW = 960,
  maxH = 720,
) {
  if (view.phone && view.fullscreen) {
    const aspect = view.w / Math.max(1, view.h);
    const H = 900;
    return { W: Math.max(320, Math.round((H * aspect) / 2) * 2), H };
  }
  const box = view.phone ? { w: 640, h: 640 } : { w: maxW, h: maxH };
  // Never scale past 1: upscaling the source adds no detail and multiplies the
  // cost of the per-pixel warp.
  const scale = Math.min(box.w / videoW, box.h / videoH, 1);
  return {
    W: Math.max(2, Math.round((videoW * scale) / 2) * 2),
    H: Math.max(2, Math.round((videoH * scale) / 2) * 2),
  };
}

/**
 * Source crop that fills W x H without distorting — the drawImage equivalent
 * of CSS object-fit: cover. Used only when the canvas shape deliberately
 * differs from the camera's.
 */
export function coverRect(
  videoW: number,
  videoH: number,
  W: number,
  H: number,
) {
  const s = Math.max(W / videoW, H / videoH);
  const sw = W / s;
  const sh = H / s;
  return { sx: (videoW - sw) / 2, sy: (videoH - sh) / 2, sw, sh };
}
