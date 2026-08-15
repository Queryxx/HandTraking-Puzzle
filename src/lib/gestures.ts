import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

export const FINGER_THRESH = 1.12;
export const THUMB_THRESH = 1.15;

/** [thumb, index, middle, ring, pinky] */
export type Fingers = [boolean, boolean, boolean, boolean, boolean];

function dist(a: NormalizedLandmark, b: NormalizedLandmark) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function openFingers(hand: NormalizedLandmark[]): Fingers {
  const wrist = hand[0];
  const ref = hand[17];
  const out: boolean[] = [
    dist(hand[4], ref) > dist(hand[2], ref) * THUMB_THRESH,
  ];
  for (const [tip, pip] of [
    [8, 6],
    [12, 10],
    [16, 14],
    [20, 18],
  ]) {
    out.push(dist(hand[tip], wrist) > dist(hand[pip], wrist) * FINGER_THRESH);
  }
  return out as Fingers;
}

export const isL = (f: Fingers) => f[0] && f[1] && !f[2] && !f[3] && !f[4];

/** Pointing - thumb IGNORED. Used while drawing. */
export const isPoint = (f: Fingers) => f[1] && !f[2] && !f[3] && !f[4];

/** Pointing with the thumb tucked in, so it never clashes with L. */
export const isPointStrict = (f: Fingers) => isPoint(f) && !f[0];

export const isPeace = (f: Fingers) => f[1] && f[2] && !f[3] && !f[4];

export const isFist = (f: Fingers) => !f.some(Boolean);

export const isPalm = (f: Fingers) => f.every(Boolean);

/** Landmark pairs to draw as the hand skeleton. */
export const HAND_LINKS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
