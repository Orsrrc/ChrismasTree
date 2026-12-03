import * as THREE from 'three';

// Keep uploaded memories in the unobstructed central/right interaction area.
// Coordinates are normalized viewport positions, not world-space sphere points.
const PHOTO_SLOTS = [
  { x: 0.43, y: 0.34 },
  { x: 0.80, y: 0.69 },
  { x: 0.73, y: 0.27 },
  { x: 0.43, y: 0.76 },
  { x: 0.59, y: 0.54 },
  { x: 0.80, y: 0.43 }
];

export function getPhotoAnchor(index, photoCount = 1) {
  if (photoCount === 1) return { x: 0.58, y: 0.50 };
  if (index < PHOTO_SLOTS.length) return { ...PHOTO_SLOTS[index] };
  // Deterministic low-discrepancy placement for larger galleries.
  return {
    x: 0.42 + 0.38 * ((index * 0.61803398875) % 1),
    y: 0.27 + 0.52 * ((index * 0.41421356237) % 1)
  };
}

/**
 * Return a group-local point that projects to a stable, reachable screen slot.
 * Recomputing the inverse group transform keeps photos selectable after the
 * user rotates the particle cloud. The sinusoidal offset is absolute, so it
 * cannot accumulate frame after frame and push a photo off the bottom edge.
 */
export function getPhotoScatterPosition(index, photoCount, camera, group, time = 0) {
  const anchor = getPhotoAnchor(index, photoCount);
  const floatingY = Math.min(0.88, anchor.y + Math.sin(time + index) * 0.006);
  const ray = new THREE.Vector3(anchor.x * 2 - 1, 1 - floatingY * 2, 0.5)
    .unproject(camera)
    .sub(camera.position)
    .normalize();
  const worldPosition = ray.multiplyScalar(70).add(camera.position);
  return group.worldToLocal(worldPosition);
}
