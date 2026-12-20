/**
 * Pure viewport, adaptive FOV, camera framing, and physical render-target math
 * for consistent image sharpness, perspective fidelity, and framing across
 * portrait phones, standard 16:9 displays, and ultrawide 20:9 landscape phones.
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export interface PhysicalRenderSize {
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface AoRenderSize {
  width: number;
  height: number;
}

export interface CameraFraming {
  isPortrait: boolean;
  isUltrawideLandscape: boolean;
  shoulderOffset: number;
  onFootBaseDist: number;
  vehicleBaseDist: number;
}

/**
 * Computes an adaptive vertical FOV (degrees) that preserves standard `Hor+`
 * behavior on portrait, 4:3, and 16:9 screens while smoothly capping horizontal
 * FOV on ultrawide landscape phones (e.g. 20:9 / 21:9).
 *
 * Prevents extreme rectilinear edge stretching and recovers vertical px/deg
 * sharpness without changing desktop 16:9 or portrait framing.
 */
export function computeAdaptiveVerticalFov(
  baseVerticalFovDeg: number,
  aspect: number,
  maxHorizontalFovDeg?: number
): number {
  const safeBase = Math.max(30, Math.min(100, baseVerticalFovDeg));
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 16 / 9;

  // Keep 16:9 (~1.778) untouched at 62° (hFOV ≈ 93.7°) while allowing slight
  // dynamic kick above 62° (sprint / high-speed driving) to still feel faster.
  const dynamicSlack = Math.max(0, safeBase - 62) * 0.55;
  const hCapDeg = maxHorizontalFovDeg ?? (94 + dynamicSlack);

  const vHalfRad = (safeBase * 0.5) * DEG_TO_RAD;
  const uncappedHFovDeg = 2 * Math.atan(Math.tan(vHalfRad) * safeAspect) * RAD_TO_DEG;
  if (uncappedHFovDeg <= hCapDeg) {
    return safeBase;
  }

  const hCapHalfRad = (hCapDeg * 0.5) * DEG_TO_RAD;
  const clampedVFovDeg = 2 * Math.atan(Math.tan(hCapHalfRad) / safeAspect) * RAD_TO_DEG;
  return Math.max(42, Math.min(safeBase, clampedVFovDeg));
}

/**
 * Computes floored integer logical and physical pixel dimensions so
 * WebGLRenderer, EffectComposer ping-pong targets, and shader uResolution
 * always match 1:1 with zero subpixel mismatch.
 */
export function computePhysicalSize(
  logicalWidth: number,
  logicalHeight: number,
  pixelRatio: number
): PhysicalRenderSize {
  const width = Math.max(2, Math.floor(logicalWidth));
  const height = Math.max(2, Math.floor(logicalHeight));
  const safePr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  return {
    width,
    height,
    pixelWidth: Math.max(2, Math.floor(width * safePr)),
    pixelHeight: Math.max(2, Math.floor(height * safePr)),
  };
}

/**
 * Computes GTAO render-target size in physical pixels (never logical CSS pixels).
 */
export function computeAoSize(
  pixelWidth: number,
  pixelHeight: number,
  aoScale: number
): AoRenderSize {
  const safeScale = Math.max(0.2, Math.min(1, aoScale));
  return {
    width: Math.max(2, Math.floor(pixelWidth * safeScale)),
    height: Math.max(2, Math.floor(pixelHeight * safeScale)),
  };
}

/**
 * Responsive over-the-shoulder and chase-camera framing.
 * Avoids pulling the camera uncomfortably close on ultrawide landscape phones
 * where adaptive vertical FOV narrows slightly to stop edge distortion.
 */
export function computeCameraFraming(aspect: number): CameraFraming {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 ? aspect : 1;
  const isPortrait = safeAspect < 0.85;
  const isUltrawideLandscape = safeAspect > 1.85;
  return {
    isPortrait,
    isUltrawideLandscape,
    shoulderOffset: isPortrait ? 0.34 : isUltrawideLandscape ? 0.44 : 0.48,
    onFootBaseDist: isPortrait ? 3.55 : isUltrawideLandscape ? 3.45 : 3.05,
    vehicleBaseDist: isPortrait ? 7.6 : isUltrawideLandscape ? 7.0 : 6.4,
  };
}
