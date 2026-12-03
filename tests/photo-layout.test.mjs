import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getPhotoAnchor, getPhotoScatterPosition } from '../src/photo-layout.js';

function setup(width = 1057, height = 706) {
  const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
  camera.position.set(0, 0, 110);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const group = new THREE.Group();
  return { camera, group, width, height };
}

function projectLocal(local, group, camera) {
  group.updateMatrixWorld(true);
  const point = local.clone().applyMatrix4(group.matrixWorld).project(camera);
  return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
}

test('one photo starts in a reachable central-right screen region', () => {
  const { camera, group, width, height } = setup();
  const local = getPhotoScatterPosition(0, 1, camera, group, 0);
  const point = projectLocal(local, group, camera);
  assert.ok(Math.abs(point.x - 0.58) < 1e-9);
  assert.ok(Math.abs(point.y - 0.50) < 1e-9);
  assert.ok(point.x * width > 340 && point.y * height < height * 0.8);
});

test('two-photo layout keeps a wide horizontal and vertical separation', () => {
  const first = getPhotoAnchor(0, 2);
  const second = getPhotoAnchor(1, 2);
  const pixelDistance = Math.hypot((first.x - second.x) * 1170, (first.y - second.y) * 699);
  assert.ok(pixelDistance > 480, `photo centers are only ${pixelDistance}px apart`);
  assert.ok(Math.abs(first.x - second.x) >= 0.35);
  assert.ok(Math.abs(first.y - second.y) >= 0.30);
});

test('photo targets remain on screen after particle-cloud rotation', () => {
  const { camera, group } = setup();
  group.rotation.set(0.45, 1.2, -0.1);
  for (let index = 0; index < 8; index++) {
    const local = getPhotoScatterPosition(index, 8, camera, group, 2);
    const point = projectLocal(local, group, camera);
    assert.ok(point.x >= 0.40 && point.x <= 0.82, `photo ${index} x=${point.x}`);
    assert.ok(point.y >= 0.24 && point.y <= 0.82, `photo ${index} y=${point.y}`);
    const expected = getPhotoAnchor(index, 8);
    assert.ok(Math.abs(point.x - expected.x) < 1e-9);
  }
});

test('floating is bounded instead of accumulating toward the bottom', () => {
  const { camera, group } = setup();
  const first = projectLocal(getPhotoScatterPosition(0, 1, camera, group, 0), group, camera);
  const later = projectLocal(getPhotoScatterPosition(0, 1, camera, group, 1000), group, camera);
  assert.ok(Math.abs(first.y - later.y) <= 0.012);
  assert.ok(first.y < 0.51 && later.y < 0.51);
});

test('safe photo placement works at wide and narrow viewport ratios', () => {
  for (const [width, height] of [[1920, 1080], [800, 1200], [1057, 706]]) {
    const { camera, group } = setup(width, height);
    for (let index = 0; index < 6; index++) {
      const point = projectLocal(getPhotoScatterPosition(index, 6, camera, group, 1), group, camera);
      assert.ok(point.x > 0.40 && point.x < 0.82);
      assert.ok(point.y > 0.24 && point.y < 0.82);
    }
  }
});
