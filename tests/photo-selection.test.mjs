import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { findNearestPhotoIndex, shouldAttemptPhotoSelection } from '../src/photo-selection.js';

function setup() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.1, 1000);
  camera.position.set(0, 0, 110);
  camera.lookAt(0, 0, 0);
  scene.add(camera);
  const makePhoto = (x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial());
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  // Index 0 is closer to the camera, but lies on the opposite screen side.
  const closer = makePhoto(15, 0, 50);
  const farther = makePhoto(-15, 0, 0);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  return { scene, camera, photos: [closer, farther] };
}

function normalizedScreenPoint(mesh, camera) {
  const point = mesh.getWorldPosition(new THREE.Vector3()).project(camera);
  return { x: (point.x + 1) / 2, y: (1 - point.y) / 2 };
}

test('nearby large rectangle cannot steal a pinch intended for the white portrait', () => {
  const { camera, photos } = setup();
  const whitePortrait = photos[0];
  const neighboringPhoto = photos[1];
  whitePortrait.position.set(0, 0, 0);
  whitePortrait.scale.setScalar(1);
  neighboringPhoto.position.set(20, 0, 0);
  neighboringPhoto.scale.setScalar(20);
  camera.parent.updateMatrixWorld(true);
  const intendedPoint = new THREE.Vector3(3, 0, 0).project(camera);
  const pinch = { x: (intendedPoint.x + 1) / 2, y: (1 - intendedPoint.y) / 2 };
  assert.equal(findNearestPhotoIndex([whitePortrait, neighboringPhoto], camera, pinch, 800, 600), 0);
});

test('held pinch can retry after a missed attempt without another gesture edge', () => {
  const heldPinch = { stableGesture: 'PINCH', pinchActive: true, pinchPoint: { x: 0.6, y: 0.5 }, changed: false };
  assert.equal(shouldAttemptPhotoSelection(heldPinch, 'scatter'), true);
  assert.equal(shouldAttemptPhotoSelection(heldPinch, 'tree'), true);
  assert.equal(shouldAttemptPhotoSelection(heldPinch, 'zoom'), false);
  assert.equal(shouldAttemptPhotoSelection({ ...heldPinch, pinchActive: false }, 'scatter'), false);
  assert.equal(shouldAttemptPhotoSelection({ ...heldPinch, stableGesture: 'OPEN' }, 'scatter'), false);
});

test('selects by pinch screen position instead of camera distance', () => {
  const { camera, photos } = setup();
  assert.ok(photos[0].position.distanceTo(camera.position) < photos[1].position.distanceTo(camera.position));
  assert.equal(findNearestPhotoIndex(photos, camera, normalizedScreenPoint(photos[1], camera), 800, 600), 1);
  assert.equal(findNearestPhotoIndex(photos, camera, normalizedScreenPoint(photos[0], camera), 800, 600), 0);
});

test('rejects an empty pinch far from multiple photos', () => {
  const { camera, photos } = setup();
  assert.equal(findNearestPhotoIndex(photos, camera, { x: 0.99, y: 0.99 }, 800, 600), -1);
});

test('one visible photo remains easy to select', () => {
  const { camera, photos } = setup();
  assert.equal(findNearestPhotoIndex([photos[1]], camera, { x: 0.99, y: 0.99 }, 800, 600), 0);
});

test('photos behind the camera are not selectable', () => {
  const { camera, photos } = setup();
  photos[0].position.set(0, 0, 200);
  camera.parent.updateMatrixWorld(true);
  assert.equal(findNearestPhotoIndex([photos[0]], camera, { x: 0.5, y: 0.5 }, 800, 600), -1);
});

test('partially visible bottom-edge photo can be selected by its visible region', () => {
  const { camera, photos } = setup();
  const photo = photos[1];
  photo.position.set(0, -32, 40);
  camera.parent.updateMatrixWorld(true);
  const point = normalizedScreenPoint(photo, camera);
  assert.ok(point.y > 0.8);
  const selectionPoint = { x: point.x, y: Math.min(0.99, point.y) };
  assert.equal(findNearestPhotoIndex([photo], camera, selectionPoint, 800, 600), 0);
});

test('invalid input and empty galleries return no target', () => {
  const { camera, photos } = setup();
  assert.equal(findNearestPhotoIndex([], camera, { x: 0.5, y: 0.5 }, 800, 600), -1);
  assert.equal(findNearestPhotoIndex(photos, camera, null, 800, 600), -1);
  assert.equal(findNearestPhotoIndex(photos, camera, { x: 0.5, y: 0.5 }, 0, 600), -1);
});
