import * as THREE from 'three';

export function shouldAttemptPhotoSelection(frame, currentState) {
  return currentState !== 'zoom' && frame?.stableGesture === 'PINCH' &&
    frame.pinchActive === true && !!frame.pinchPoint;
}

/**
 * Find the intended photo. Screen rectangles decide which photos are plausible
 * candidates; among overlapping candidates, the closest center wins. This
 * prevents a large neighboring rectangle from stealing a pinch aimed at a
 * smaller nearby portrait.
 */
export function findNearestPhotoIndex(photoMeshes, camera, pinchPoint, width, height) {
  if (!photoMeshes.length || !pinchPoint || !(width > 0) || !(height > 0)) return -1;

  const targetX = pinchPoint.x * width;
  const targetY = pinchPoint.y * height;
  const tolerance = photoMeshes.length === 1 ? Infinity : Math.max(36, Math.min(width, height) * 0.08);
  const worldPosition = new THREE.Vector3();
  const corner = new THREE.Vector3();
  let bestIndex = -1;
  let bestCenterDistance = Infinity;

  photoMeshes.forEach((mesh, index) => {
    mesh.getWorldPosition(worldPosition);
    const projectedCenter = worldPosition.clone().project(camera);
    if (projectedCenter.z < -1 || projectedCenter.z > 1) return;

    const centerX = (projectedCenter.x + 1) * width / 2;
    const centerY = (1 - projectedCenter.y) * height / 2;
    const centerDistance = Math.hypot(centerX - targetX, centerY - targetY);
    if (centerDistance >= bestCenterDistance) return;

    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    if (!bounds) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let allBehindCamera = true;
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        corner.set(x, y, 0).applyMatrix4(mesh.matrixWorld).project(camera);
        if (corner.z >= -1 && corner.z <= 1) allBehindCamera = false;
        const screenX = (corner.x + 1) * width / 2;
        const screenY = (1 - corner.y) * height / 2;
        minX = Math.min(minX, screenX);
        minY = Math.min(minY, screenY);
        maxX = Math.max(maxX, screenX);
        maxY = Math.max(maxY, screenY);
      }
    }
    if (allBehindCamera || maxX < 0 || maxY < 0 || minX > width || minY > height) return;
    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(width, maxX);
    maxY = Math.min(height, maxY);

    const dx = Math.max(minX - targetX, 0, targetX - maxX);
    const dy = Math.max(minY - targetY, 0, targetY - maxY);
    const edgeDistance = Math.hypot(dx, dy);
    if (edgeDistance <= tolerance) {
      bestCenterDistance = centerDistance;
      bestIndex = index;
    }
  });

  return bestIndex;
}
