import * as THREE from 'three';
import { LanderState, Quat, Vec3, rotateVecByQuat } from './physics';
import { Boulder, LunarTerrainData } from './terrain';

export const NADIR_RES = 128;
export const NADIR_FOV_DEG = 60;
export const NADIR_CAPTURE_INTERVAL_MS = 200; // Strictly 5 Hz cap

export interface NadirSensorFrame {
  width: number;
  height: number;
  fovDeg: number;
  simTime: number;
  captureTimestampMs: number;
  cameraPos: Vec3;
  cameraQuat: Quat;
  /** Top-down row-major 128x128 RGBA image buffer */
  rgba: Uint8Array;
  /** Top-down row-major 128x128 synthetic LiDAR slant range (meters) with Gaussian noise */
  depthRange: Float32Array;
  /** Top-down row-major 128x128 surface elevation reconstructed from LiDAR range (meters) */
  elevationPatch: Float32Array;
  centerRangeM: number;
  dustFactor: number;
}

const TAN_HALF_FOV = Math.tan(((NADIR_FOV_DEG * 0.5) * Math.PI) / 180);
const DOWN_LOOK_QUAT = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  -Math.PI / 2,
);

// Fast Marsaglia polar Gaussian PRNG state
let hasSpareGaussian = false;
let spareGaussian = 0;

function sampleGaussian(stdDev: number): number {
  if (hasSpareGaussian) {
    hasSpareGaussian = false;
    return spareGaussian * stdDev;
  }
  let u = 0;
  let v = 0;
  let s = 0;
  do {
    u = Math.random() * 2 - 1;
    v = Math.random() * 2 - 1;
    s = u * u + v * v;
  } while (s >= 1 || s === 0);
  const mul = Math.sqrt((-2.0 * Math.log(s)) / s);
  spareGaussian = v * mul;
  hasSpareGaussian = true;
  return u * mul * stdDev;
}

/**
 * Computes camera world pose attached to the underside of the lander looking straight nadir.
 */
export function computeNadirCameraPose(lander: LanderState): {
  position: Vec3;
  quaternion: Quat;
} {
  const offset = rotateVecByQuat({ x: 0, y: 0.45, z: 0 }, lander.quaternion);
  const position: Vec3 = {
    x: lander.position.x + offset.x,
    y: lander.position.y + offset.y,
    z: lander.position.z + offset.z,
  };

  const qLander = new THREE.Quaternion(
    lander.quaternion.x,
    lander.quaternion.y,
    lander.quaternion.z,
    lander.quaternion.w,
  );
  const qCam = qLander.multiply(DOWN_LOOK_QUAT);

  return {
    position,
    quaternion: { x: qCam.x, y: qCam.y, z: qCam.z, w: qCam.w },
  };
}

/**
 * Generates a synthetic 128x128 Flash LiDAR / depth range patch matching the 60-deg nadir camera,
 * ray-marching the terrain heightgrid and visible boulders with realistic Gaussian noise.
 */
export function captureSyntheticLidarPatch(
  cameraPos: Vec3,
  cameraQuat: Quat,
  terrain: LunarTerrainData,
  outDepthRange: Float32Array,
  outElevationPatch: Float32Array,
  addNoise = true,
  noiseMultiplier = 1.0,
  res = NADIR_RES,
): number {
  const width = res;
  const height = res;
  const ox = cameraPos.x;
  const oy = cameraPos.y;
  const oz = cameraPos.z;

  // Precompute camera orthonormal basis once per frame to avoid per-pixel object allocations
  const camRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, cameraQuat);
  const camUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, cameraQuat);
  const centerDir = rotateVecByQuat({ x: 0, y: 0, z: -1 }, cameraQuat);
  const estHeight = Math.max(4, oy - terrain.getElevation(ox, oz));
  const footprintRadius = estHeight * 1.15 + 25;
  const centerRayScale = centerDir.y < -0.1 ? estHeight / -centerDir.y : estHeight;
  const footCenterX = ox + centerDir.x * centerRayScale;
  const footCenterZ = oz + centerDir.z * centerRayScale;

  const visibleBoulders: Boulder[] = [];
  for (let i = 0; i < terrain.boulders.length; i++) {
    const b = terrain.boulders[i];
    const bdx = b.x - footCenterX;
    const bdz = b.z - footCenterZ;
    if (Math.sqrt(bdx * bdx + bdz * bdz) <= footprintRadius + b.radius) {
      visibleBoulders.push(b);
    }
  }
  const nVisibleBoulders = visibleBoulders.length;

  const minTerrainY = terrain.minElevation - 1.5;
  const maxTerrainY = terrain.maxElevation + 1.5;
  const steps = res <= 64 ? 6 : 12;
  const bisections = res <= 64 ? 2 : 4;

  for (let row = 0; row < height; row++) {
    const v = 1 - ((row + 0.5) / height) * 2;
    const cy = v * TAN_HALF_FOV;
    const baseDx = cy * camUp.x + centerDir.x;
    const baseDy = cy * camUp.y + centerDir.y;
    const baseDz = cy * camUp.z + centerDir.z;
    const rowOff = row * width;

    for (let col = 0; col < width; col++) {
      const u = ((col + 0.5) / width) * 2 - 1;
      const cx = u * TAN_HALF_FOV;

      const invLen = 1 / Math.sqrt(cx * cx + cy * cy + 1);
      const dx = (cx * camRight.x + baseDx) * invLen;
      const dy = (cx * camRight.y + baseDy) * invLen;
      const dz = (cx * camRight.z + baseDz) * invLen;

      const idx = rowOff + col;
      if (dy >= -0.04) {
        outDepthRange[idx] = 1200;
        outElevationPatch[idx] = oy + 1200 * dy;
        continue;
      }

      const invNegDy = 1 / -dy;
      const tEnter = Math.max(0.5, (oy - maxTerrainY) * invNegDy);
      const tExit = Math.max(tEnter + 2, (oy - minTerrainY) * invNegDy);

      // Ray-march heightfield
      const stepSize = (tExit - tEnter) / steps;
      let tLow = tEnter;
      let tHigh = tExit;
      let hitGround = false;

      for (let s = 0; s <= steps; s++) {
        const t = tEnter + s * stepSize;
        const hx = ox + t * dx;
        const hy = oy + t * dy;
        const hz = oz + t * dz;
        const groundY = terrain.getElevation(hx, hz);

        if (hy <= groundY) {
          tHigh = t;
          tLow = Math.max(0.5, t - stepSize);
          hitGround = true;
          break;
        }
      }

      let bestT = hitGround ? tHigh : tExit;
      if (hitGround) {
        for (let b = 0; b < bisections; b++) {
          const mid = 0.5 * (tLow + tHigh);
          const hy = oy + mid * dy;
          const groundY = terrain.getElevation(ox + mid * dx, oz + mid * dz);
          if (hy <= groundY) {
            tHigh = mid;
          } else {
            tLow = mid;
          }
        }
        bestT = 0.5 * (tLow + tHigh);
      }

      // Check boulder sphere hits along ray
      for (let bi = 0; bi < nVisibleBoulders; bi++) {
        const b = visibleBoulders[bi];
        const rx = ox - b.x;
        const ry = oy - b.y;
        const rz = oz - b.z;
        const bDot = rx * dx + ry * dy + rz * dz;
        const rEff = b.radius * 0.92;
        const cVal = rx * rx + ry * ry + rz * rz - rEff * rEff;
        const disc = bDot * bDot - cVal;
        if (disc > 0) {
          const tHit = -bDot - Math.sqrt(disc);
          if (tHit > 0.5 && tHit < bestT) {
            bestT = tHit;
          }
        }
      }

      const noiseSigma = addNoise ? (0.035 + 0.0007 * bestT) * noiseMultiplier : 0;
      const noisyT = Math.max(0.5, bestT + (addNoise ? sampleGaussian(noiseSigma) : 0));
      outDepthRange[idx] = noisyT;
      outElevationPatch[idx] = oy + noisyT * dy;
    }
  }

  const centerIdx = Math.floor(height / 2) * width + Math.floor(width / 2);
  return outDepthRange[centerIdx];
}

/**
 * Applies turbulent backlit regolith dust blowback over the optical nadir buffer below ~30 m AGL,
 * softening sharp boulder/crater contrast so optical TRN falls back cleanly to locked inertial hold.
 */
function applyPlumeDustOcclusion(
  rgba: Uint8Array,
  width: number,
  height: number,
  dustFactor: number,
  simTime: number,
): void {
  if (dustFactor <= 0.02) return;
  const copy = new Uint8Array(rgba);
  const strength = Math.min(0.92, dustFactor);
  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  for (let row = 0; row < height; row++) {
    const dy = (row - cy) / height;
    const rowOff = row * width;
    for (let col = 0; col < width; col++) {
      const dx = (col - cx) / width;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      // Radial turbulent ejecta streaks + swirling central haze
      const streak =
        0.5 +
        0.5 *
          Math.sin(ang * 9.0 + simTime * 7.5 + r * 14.0) *
          Math.cos(ang * 5.0 - simTime * 5.2 + r * 8.0);
      const plumeMask = Math.min(1, 0.58 + (1 - Math.min(1, r * 1.45)) * 0.34 + streak * 0.22);
      const blend = Math.min(0.93, strength * plumeMask);
      const dustLum = 148 + streak * 36;

      // Separable neighborhood soften to degrade high-frequency rock edges
      const xm = col > 0 ? col - 1 : 0;
      const xp = col + 1 < width ? col + 1 : width - 1;
      const ym = row > 0 ? row - 1 : 0;
      const yp = row + 1 < height ? row + 1 : height - 1;
      const oC = (rowOff + col) * 4;
      const oL = (rowOff + xm) * 4;
      const oR = (rowOff + xp) * 4;
      const oU = (ym * width + col) * 4;
      const oD = (yp * width + col) * 4;

      for (let c = 0; c < 3; c++) {
        const blurred =
          0.36 * copy[oC + c] +
          0.16 * (copy[oL + c] + copy[oR + c] + copy[oU + c] + copy[oD + c]);
        const washed = blurred * (1 - blend) + dustLum * blend;
        rgba[oC + c] = Math.max(0, Math.min(255, Math.round(washed)));
      }
      rgba[oC + 3] = 255;
    }
  }
}

/**
 * Manages a reusable 128x128 offscreen PerspectiveCamera + WebGLRenderTarget
 * captured at <= 5 Hz to keep GPU and thermal load low.
 */
export class NadirCameraSensor {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly rawReadBuffer: Uint8Array;
  private readonly rgbaBuffer: Uint8Array;
  private readonly depthBuffer: Float32Array;
  private readonly elevationBuffer: Float32Array;
  private lastCaptureMs = -Infinity;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(NADIR_FOV_DEG, 1, 0.5, 1200);
    this.renderTarget = new THREE.WebGLRenderTarget(NADIR_RES, NADIR_RES, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });
    const pixelCount = NADIR_RES * NADIR_RES;
    this.rawReadBuffer = new Uint8Array(pixelCount * 4);
    this.rgbaBuffer = new Uint8Array(pixelCount * 4);
    this.depthBuffer = new Float32Array(pixelCount);
    this.elevationBuffer = new Float32Array(pixelCount);
  }

  public resetThrottle(): void {
    this.lastCaptureMs = -Infinity;
  }

  /**
   * Captures a nadir RGB + LiDAR depth frame if >= 200 ms (5 Hz) elapsed since last capture
   * or when force=true. Returns null when throttled.
   */
  public captureIfDue(
    gl: THREE.WebGLRenderer,
    scene: THREE.Scene,
    lander: LanderState,
    terrain: LunarTerrainData,
    nowMs: number,
    hiddenObjects: THREE.Object3D[] = [],
    force = false,
    noiseMultiplier = 1.0,
    dustFactor = 0.0,
  ): NadirSensorFrame | null {
    if (!force && nowMs - this.lastCaptureMs < NADIR_CAPTURE_INTERVAL_MS) {
      return null;
    }
    this.lastCaptureMs = nowMs;

    const pose = computeNadirCameraPose(lander);
    this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.camera.quaternion.set(
      pose.quaternion.x,
      pose.quaternion.y,
      pose.quaternion.z,
      pose.quaternion.w,
    );
    this.camera.updateMatrixWorld(true);

    // Temporarily hide lander & overlay markers so the nadir camera observes unobstructed terrain
    const prevVisibility = hiddenObjects.map((obj) => obj.visible);
    for (let i = 0; i < hiddenObjects.length; i++) {
      hiddenObjects[i].visible = false;
    }

    const prevTarget = gl.getRenderTarget();
    const prevShadowAuto = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(this.renderTarget);
    gl.clear();
    gl.render(scene, this.camera);
    gl.readRenderTargetPixels(
      this.renderTarget,
      0,
      0,
      NADIR_RES,
      NADIR_RES,
      this.rawReadBuffer,
    );
    gl.setRenderTarget(prevTarget);
    gl.shadowMap.autoUpdate = prevShadowAuto;

    for (let i = 0; i < hiddenObjects.length; i++) {
      hiddenObjects[i].visible = prevVisibility[i];
    }

    // Flip WebGL bottom-up rows to standard top-down image rows so RGB & LiDAR pixels align 1:1
    const rowBytes = NADIR_RES * 4;
    for (let row = 0; row < NADIR_RES; row++) {
      const srcStart = (NADIR_RES - 1 - row) * rowBytes;
      const dstStart = row * rowBytes;
      this.rgbaBuffer.set(
        this.rawReadBuffer.subarray(srcStart, srcStart + rowBytes),
        dstStart,
      );
    }

    if (dustFactor > 0.02) {
      applyPlumeDustOcclusion(
        this.rgbaBuffer,
        NADIR_RES,
        NADIR_RES,
        dustFactor,
        lander.time,
      );
    }

    const effectiveNoiseMult = noiseMultiplier * (1 + dustFactor * 2.2);
    const centerRangeM = captureSyntheticLidarPatch(
      pose.position,
      pose.quaternion,
      terrain,
      this.depthBuffer,
      this.elevationBuffer,
      true,
      effectiveNoiseMult,
    );

    return {
      width: NADIR_RES,
      height: NADIR_RES,
      fovDeg: NADIR_FOV_DEG,
      simTime: lander.time,
      captureTimestampMs: nowMs,
      cameraPos: pose.position,
      cameraQuat: pose.quaternion,
      rgba: this.rgbaBuffer,
      depthRange: this.depthBuffer,
      elevationPatch: this.elevationBuffer,
      centerRangeM,
      dustFactor,
    };
  }

  public dispose(): void {
    this.renderTarget.dispose();
  }
}
