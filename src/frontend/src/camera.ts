/**
 * Camera controller with orbit controls, flyTo animation, and auto-rotation.
 * Adapted from JARVIS orb camera behavior into a proper orbit + fly system.
 */

import * as THREE from 'three';

export interface CameraController {
  update(dt: number): void;
  flyTo(target: THREE.Vector3, duration?: number): void;
  reset(): void;
  enableAutoRotate(enabled: boolean): void;
  getCamera(): THREE.PerspectiveCamera;
  onPointerDown(e: PointerEvent): void;
  onPointerMove(e: PointerEvent): void;
  onPointerUp(e: PointerEvent): void;
  onWheel(e: WheelEvent): void;
  onResize(): void;
  getLookTarget(): THREE.Vector3;
}

const DEFAULT_DISTANCE = 120;
const MIN_DISTANCE = 20;
const MAX_DISTANCE = 400;

export function createCamera(canvas: HTMLCanvasElement): CameraController {
  const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.5,
    2000
  );

  // Spherical coords for orbit
  let theta = 0;        // horizontal angle
  let phi = Math.PI / 3; // vertical angle (60 deg from top)
  let radius = DEFAULT_DISTANCE;
  let lookTarget = new THREE.Vector3(0, 0, 0);

  // Target values for smooth interpolation
  let targetTheta = theta;
  let targetPhi = phi;
  let targetRadius = radius;
  let targetLookAt = new THREE.Vector3(0, 0, 0);

  // Drag state
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  // Auto-rotation
  let autoRotate = true;
  let autoRotateSpeed = 0.08; // radians per second
  let userInteractedTime = 0;  // time of last user interaction

  // Fly-to animation
  let flying = false;
  let flyStartPos = new THREE.Vector3();
  let flyEndPos = new THREE.Vector3();
  let flyStartLook = new THREE.Vector3();
  let flyEndLook = new THREE.Vector3();
  let flyProgress = 0;
  let flyDuration = 1.5;

  function updateCameraFromSpherical() {
    const sinPhi = Math.sin(phi);
    camera.position.set(
      lookTarget.x + radius * sinPhi * Math.sin(theta),
      lookTarget.y + radius * Math.cos(phi),
      lookTarget.z + radius * sinPhi * Math.cos(theta)
    );
    camera.lookAt(lookTarget);
  }

  // Initialize position
  updateCameraFromSpherical();

  // Smooth ease function
  function easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function update(dt: number) {
    if (flying) {
      flyProgress += dt / flyDuration;
      if (flyProgress >= 1) {
        flyProgress = 1;
        flying = false;
      }
      const t = easeInOutCubic(flyProgress);
      camera.position.lerpVectors(flyStartPos, flyEndPos, t);
      const look = new THREE.Vector3().lerpVectors(flyStartLook, flyEndLook, t);
      lookTarget.copy(look);
      targetLookAt.copy(look);
      camera.lookAt(look);

      if (!flying) {
        // Extract spherical coords from final position
        const offset = new THREE.Vector3().subVectors(camera.position, lookTarget);
        radius = offset.length();
        targetRadius = radius;
        phi = Math.acos(Math.max(-1, Math.min(1, offset.y / radius)));
        targetPhi = phi;
        theta = Math.atan2(offset.x, offset.z);
        targetTheta = theta;
      }
      return;
    }

    // Auto-rotation (pause for 3s after user interaction)
    const now = performance.now() / 1000;
    if (autoRotate && now - userInteractedTime > 3) {
      targetTheta += autoRotateSpeed * dt;
    }

    // Smooth interpolation
    theta += (targetTheta - theta) * Math.min(1, 6 * dt);
    phi += (targetPhi - phi) * Math.min(1, 6 * dt);
    radius += (targetRadius - radius) * Math.min(1, 6 * dt);
    lookTarget.lerp(targetLookAt, Math.min(1, 4 * dt));

    // Clamp phi
    phi = Math.max(0.1, Math.min(Math.PI - 0.1, phi));

    updateCameraFromSpherical();
  }

  function flyTo(target: THREE.Vector3, duration = 1.5) {
    flying = true;
    flyProgress = 0;
    flyDuration = duration;
    flyStartPos.copy(camera.position);
    flyStartLook.copy(lookTarget);
    flyEndLook.copy(target);

    // Position camera at a nice viewing distance from target
    const dir = new THREE.Vector3().subVectors(camera.position, lookTarget).normalize();
    flyEndPos.copy(target).addScaledVector(dir, 40);
  }

  function reset() {
    flyTo(new THREE.Vector3(0, 0, 0), 1.2);
    targetRadius = DEFAULT_DISTANCE;
  }

  function onPointerDown(e: PointerEvent) {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    userInteractedTime = performance.now() / 1000;
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    targetTheta -= dx * 0.005;
    targetPhi += dy * 0.005;
    targetPhi = Math.max(0.1, Math.min(Math.PI - 0.1, targetPhi));
    userInteractedTime = performance.now() / 1000;
  }

  function onPointerUp(_e: PointerEvent) {
    dragging = false;
  }

  function onWheel(e: WheelEvent) {
    targetRadius += e.deltaY * 0.1;
    targetRadius = Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, targetRadius));
    userInteractedTime = performance.now() / 1000;
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }

  return {
    update,
    flyTo,
    reset,
    enableAutoRotate(enabled: boolean) { autoRotate = enabled; },
    getCamera() { return camera; },
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    onResize,
    getLookTarget() { return lookTarget.clone(); },
  };
}
