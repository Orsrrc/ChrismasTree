export const GESTURE = Object.freeze({
  FIST: 'FIST',
  OPEN: 'OPEN',
  PINCH: 'PINCH',
  UNKNOWN: 'UNKNOWN'
});

export const GESTURE_LIMITS = Object.freeze({
  pinchEnterRatio: 0.30,
  pinchExitRatio: 0.45,
  foldedMaxAngle: 130,
  foldedMaxWristRatio: 1.35,
  extendedMinAngle: 155,
  extendedMinWristRatio: 1.5
});

const FINGERS = [
  { name: 'index', mcp: 5, pip: 6, tip: 8 },
  { name: 'middle', mcp: 9, pip: 10, tip: 12 },
  { name: 'ring', mcp: 13, pip: 14, tip: 16 },
  { name: 'pinky', mcp: 17, pip: 18, tip: 20 }
];

function distancePixels(a, b, width, height) {
  return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
}

function jointAngle(a, b, c, width, height) {
  const abx = (a.x - b.x) * width;
  const aby = (a.y - b.y) * height;
  const cbx = (c.x - b.x) * width;
  const cby = (c.y - b.y) * height;
  const denominator = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (denominator < 1e-6) return 0;
  const cosine = Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / denominator));
  return Math.acos(cosine) * 180 / Math.PI;
}

/**
 * Classify one frame. All distances are measured in pixels and normalized by
 * palm size, so camera distance and non-square video aspect ratios have much
 * less influence than raw normalized-image thresholds.
 */
export function evaluateGesture(landmarks, width, height, pinchLatched = false) {
  const empty = {
    gesture: GESTURE.UNKNOWN,
    pinchActive: false,
    pinchRatio: Infinity,
    pinchPoint: null,
    foldedCount: 0,
    extendedCount: 0,
    fingers: []
  };
  if (!landmarks || landmarks.length < 21 || !(width > 0) || !(height > 0)) return empty;

  const palmLength = distancePixels(landmarks[0], landmarks[9], width, height);
  const palmWidth = distancePixels(landmarks[5], landmarks[17], width, height);
  const rawPalmScale = Math.max(palmLength, palmWidth * 1.1);
  if (!Number.isFinite(rawPalmScale) || rawPalmScale < 4) return empty;
  const palmScale = rawPalmScale;
  const pinchRatio = distancePixels(landmarks[4], landmarks[8], width, height) / palmScale;
  const pinchActive = pinchLatched
    ? pinchRatio < GESTURE_LIMITS.pinchExitRatio
    : pinchRatio < GESTURE_LIMITS.pinchEnterRatio;

  const fingers = FINGERS.map(({ name, mcp, pip, tip }) => {
    const angle = jointAngle(landmarks[mcp], landmarks[pip], landmarks[tip], width, height);
    const wristRatio = distancePixels(landmarks[tip], landmarks[0], width, height) / palmScale;
    const folded = angle < GESTURE_LIMITS.foldedMaxAngle && wristRatio < GESTURE_LIMITS.foldedMaxWristRatio;
    const extended = angle > GESTURE_LIMITS.extendedMinAngle && wristRatio > GESTURE_LIMITS.extendedMinWristRatio;
    return { name, angle, wristRatio, folded, extended };
  });

  const foldedCount = fingers.filter(finger => finger.folded).length;
  const extendedCount = fingers.filter(finger => finger.extended).length;

  let gesture = GESTURE.UNKNOWN;
  // Classification priority is independent of the scene state. In particular,
  // a fist that also closes thumb/index tips must never become a pinch command.
  if (foldedCount >= 3 && extendedCount === 0) {
    gesture = GESTURE.FIST;
  } else if (pinchActive && foldedCount <= 2) {
    gesture = GESTURE.PINCH;
  } else if (extendedCount >= 3 && foldedCount === 0 && !pinchActive) {
    gesture = GESTURE.OPEN;
  }

  return {
    gesture,
    pinchActive,
    pinchRatio,
    pinchPoint: {
      x: (landmarks[4].x + landmarks[8].x) / 2,
      y: (landmarks[4].y + landmarks[8].y) / 2
    },
    foldedCount,
    extendedCount,
    fingers
  };
}

const WINDOW_SIZE = 7;
const LABEL_ENTER_VOTES = 5;
const UNKNOWN_ENTER_VOTES = 6;

/** Seven-frame voting with independent pinch enter/exit thresholds. */
export class GestureStabilizer {
  constructor() {
    this.reset();
  }

  reset() {
    this.stableGesture = GESTURE.UNKNOWN;
    this.history = [];
    this.pinchLatched = false;
  }

  update(landmarks, width, height) {
    const frame = evaluateGesture(landmarks, width, height, this.pinchLatched);
    this.pinchLatched = frame.pinchActive;
    return this.addVote(frame);
  }

  updateWithoutHand() {
    this.pinchLatched = false;
    return this.addVote({
      gesture: GESTURE.UNKNOWN,
      pinchActive: false,
      pinchRatio: Infinity,
      pinchPoint: null,
      foldedCount: 0,
      extendedCount: 0,
      fingers: []
    });
  }

  addVote(frame) {
    this.history.push(frame.gesture);
    if (this.history.length > WINDOW_SIZE) this.history.shift();

    const counts = { FIST: 0, OPEN: 0, PINCH: 0, UNKNOWN: 0 };
    this.history.forEach(gesture => counts[gesture]++);
    const previousGesture = this.stableGesture;

    for (const gesture of [GESTURE.FIST, GESTURE.OPEN, GESTURE.PINCH]) {
      if (counts[gesture] >= LABEL_ENTER_VOTES) this.stableGesture = gesture;
    }
    if (counts.UNKNOWN >= UNKNOWN_ENTER_VOTES) this.stableGesture = GESTURE.UNKNOWN;

    return {
      ...frame,
      rawGesture: frame.gesture,
      stableGesture: this.stableGesture,
      previousGesture,
      changed: previousGesture !== this.stableGesture,
      votes: counts
    };
  }
}
