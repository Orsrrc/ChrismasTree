import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGesture, GestureStabilizer, GESTURE } from '../src/gesture.js';

const WIDTH = 640;
const HEIGHT = 480;

function emptyPixels() {
  return Array.from({ length: 21 }, () => ({ x: 320, y: 350, z: 0 }));
}

function normalize(points, width = WIDTH, height = HEIGHT) {
  return points.map(point => ({ x: point.x / width, y: point.y / height, z: point.z || 0 }));
}

function openPixels() {
  const p = emptyPixels();
  p[0] = { x: 320, y: 430 };
  p[1] = { x: 275, y: 350 }; p[2] = { x: 230, y: 320 }; p[3] = { x: 185, y: 300 }; p[4] = { x: 140, y: 285 };
  const fingers = [
    { mcp: [250, 285], pip: [228, 205], dip: [222, 150], tip: [218, 95] },
    { mcp: [310, 260], pip: [310, 175], dip: [310, 120], tip: [310, 65] },
    { mcp: [370, 275], pip: [388, 195], dip: [396, 140], tip: [404, 85] },
    { mcp: [425, 305], pip: [455, 235], dip: [468, 190], tip: [480, 145] }
  ];
  const bases = [5, 9, 13, 17];
  fingers.forEach((finger, index) => {
    const base = bases[index];
    p[base] = { x: finger.mcp[0], y: finger.mcp[1] };
    p[base + 1] = { x: finger.pip[0], y: finger.pip[1] };
    p[base + 2] = { x: finger.dip[0], y: finger.dip[1] };
    p[base + 3] = { x: finger.tip[0], y: finger.tip[1] };
  });
  return p;
}

function fistPixels() {
  const p = openPixels();
  for (const base of [5, 9, 13, 17]) {
    const { x, y } = p[base];
    p[base + 1] = { x, y: y - 45 };
    p[base + 2] = { x, y: y + 5 };
    p[base + 3] = { x: x - 5, y: y + 45 };
  }
  // Make the most difficult conflict explicit: thumb and index tips touch.
  p[4] = { ...p[8] };
  return p;
}

function pinchPixels() {
  const p = openPixels();
  p[6] = { x: 235, y: 215 };
  p[7] = { x: 270, y: 190 };
  p[8] = { x: 310, y: 225 };
  p[4] = { x: 315, y: 225 };
  return p;
}

function unknownPixels() {
  const p = openPixels();
  for (const base of [13, 17]) {
    const { x, y } = p[base];
    p[base + 1] = { x, y: y - 45 };
    p[base + 2] = { x, y: y + 5 };
    p[base + 3] = { x: x - 5, y: y + 45 };
  }
  return p;
}

function evaluatePixels(points, pinchLatched = false, width = WIDTH, height = HEIGHT) {
  return evaluateGesture(normalize(points, width, height), width, height, pinchLatched);
}

function setThumbGap(points, ratio) {
  const p = points.map(point => ({ ...point }));
  const palmLength = Math.hypot(p[0].x - p[9].x, p[0].y - p[9].y);
  const palmWidth = Math.hypot(p[5].x - p[17].x, p[5].y - p[17].y);
  const scale = Math.max(palmLength, palmWidth * 1.1);
  p[4] = { x: p[8].x + ratio * scale, y: p[8].y };
  return p;
}

test('classifies explicit open, fist, pinch and unknown poses', () => {
  assert.equal(evaluatePixels(openPixels()).gesture, GESTURE.OPEN);
  assert.equal(evaluatePixels(fistPixels()).gesture, GESTURE.FIST);
  assert.equal(evaluatePixels(pinchPixels()).gesture, GESTURE.PINCH);
  assert.equal(evaluatePixels(unknownPixels()).gesture, GESTURE.UNKNOWN);
});

test('fist wins when fist and pinch geometry coexist', () => {
  const result = evaluatePixels(fistPixels());
  assert.equal(result.pinchActive, true);
  assert.equal(result.foldedCount, 4);
  assert.equal(result.gesture, GESTURE.FIST);
});

test('same pixel hand keeps its classification at different scales', () => {
  for (const scale of [0.45, 0.7, 1, 1.4, 2]) {
    const scalePoints = source => source.map(point => ({
      x: 320 + (point.x - 320) * scale,
      y: 350 + (point.y - 350) * scale,
      z: 0
    }));
    assert.equal(evaluatePixels(scalePoints(openPixels())).gesture, GESTURE.OPEN);
    assert.equal(evaluatePixels(scalePoints(fistPixels())).gesture, GESTURE.FIST);
    assert.equal(evaluatePixels(scalePoints(pinchPixels())).gesture, GESTURE.PINCH);
  }
});

test('pixel-based normalization removes aspect-ratio direction bias', () => {
  const source = pinchPixels();
  const original = evaluatePixels(source);
  const rotated = source.map(point => ({
    x: 320 - (point.y - 350),
    y: 350 + (point.x - 320),
    z: 0
  }));
  const afterRotation = evaluatePixels(rotated);
  assert.equal(afterRotation.gesture, GESTURE.PINCH);
  assert.ok(Math.abs(original.pinchRatio - afterRotation.pinchRatio) < 1e-9);
  assert.ok(Math.abs(original.fingers[0].angle - afterRotation.fingers[0].angle) < 1e-9);
});

test('pinch uses separate enter and release thresholds', () => {
  const entered = evaluatePixels(setThumbGap(openPixels(), 0.28), false);
  assert.equal(entered.gesture, GESTURE.PINCH);
  const held = evaluatePixels(setThumbGap(openPixels(), 0.40), true);
  assert.equal(held.gesture, GESTURE.PINCH);
  const released = evaluatePixels(setThumbGap(openPixels(), 0.55), true);
  assert.equal(released.gesture, GESTURE.OPEN);
});

test('seven-frame voting rejects isolated misclassifications', () => {
  const filter = new GestureStabilizer();
  const open = normalize(openPixels());
  const fist = normalize(fistPixels());
  for (let i = 0; i < 5; i++) filter.update(open, WIDTH, HEIGHT);
  assert.equal(filter.stableGesture, GESTURE.OPEN);
  filter.update(fist, WIDTH, HEIGHT);
  filter.update(open, WIDTH, HEIGHT);
  assert.equal(filter.stableGesture, GESTURE.OPEN);
});

test('pinch fires one stable transition and survives a one-frame interruption', () => {
  const filter = new GestureStabilizer();
  const pinch = normalize(pinchPixels());
  const open = normalize(openPixels());
  let changes = 0;
  for (let i = 0; i < 5; i++) {
    if (filter.update(pinch, WIDTH, HEIGHT).changed) changes++;
  }
  assert.equal(filter.stableGesture, GESTURE.PINCH);
  assert.equal(changes, 1);
  filter.update(open, WIDTH, HEIGHT);
  filter.update(pinch, WIDTH, HEIGHT);
  filter.update(pinch, WIDTH, HEIGHT);
  assert.equal(filter.stableGesture, GESTURE.PINCH);
  assert.equal(filter.update(pinch, WIDTH, HEIGHT).changed, false);
});

test('short hand loss keeps the stable gesture; sustained loss becomes unknown', () => {
  const filter = new GestureStabilizer();
  const open = normalize(openPixels());
  for (let i = 0; i < 5; i++) filter.update(open, WIDTH, HEIGHT);
  filter.updateWithoutHand();
  assert.equal(filter.stableGesture, GESTURE.OPEN);
  for (let i = 0; i < 5; i++) filter.updateWithoutHand();
  assert.equal(filter.stableGesture, GESTURE.UNKNOWN);
});

test('invalid landmarks never become an open palm', () => {
  assert.equal(evaluateGesture([], WIDTH, HEIGHT).gesture, GESTURE.UNKNOWN);
  assert.equal(evaluateGesture(null, WIDTH, HEIGHT).gesture, GESTURE.UNKNOWN);
  assert.equal(evaluateGesture(Array.from({ length: 21 }, () => ({ x: 0, y: 0 })), WIDTH, HEIGHT).gesture, GESTURE.UNKNOWN);
});
