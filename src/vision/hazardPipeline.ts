import {
  DEFAULT_LANDER_PARAMS,
  Quat,
  RAD_TO_DEG,
  Vec3,
  clamp,
  rotateVecByQuat,
} from '../sim/physics';
import {
  ReachabilityEnvelope,
  computeReachabilityEnvelope,
  evaluateReachabilityNormalizedSq,
} from '../sim/gnc';
import { LunarTerrainData } from '../sim/terrain';

export interface VisionInput {
  width: number;
  height: number;
  fovDeg: number;
  simTime: number;
  /** 128x128 grayscale luminance buffer [0..255], top-down row-major */
  grayscale: Uint8Array;
  /** 128x128 slant range buffer (m), top-down row-major */
  depthRange: Float32Array;
  /** 128x128 world elevation buffer (m), top-down row-major */
  elevationPatch: Float32Array;
  landerPos: Vec3;
  landerVel: Vec3;
  landerQuat: Quat;
  altitude: number;
  cameraPos: Vec3;
  cameraQuat: Quat;
  currentTarget: { x: number; z: number };
  originalTarget: { x: number; z: number };
  deltaVRemaining: number;
  legSpan?: number;
  dustFactor?: number;
}

export interface VisionOutput {
  width: number;
  height: number;
  simTime: number;
  /** 128x128 colorized Hazard Costmap RGBA buffer (Green=safe, Yellow=marginal, Red=hazard) */
  costmapRgba: Uint8Array;
  safeX: number;
  safeZ: number;
  bestPixelCol: number;
  bestPixelRow: number;
  /** Confidence score [0..100] */
  confidence: number;
  divertTriggered: boolean;
  currentTargetSafe: boolean;
  currentTargetHazard: boolean;
  currentTargetInView: boolean;
  safePixelCount: number;
  hazardPixelCount: number;
  marginalPixelCount: number;
  erosionRadiusPx: number;
  metersPerPixel: number;
  reachability: ReachabilityEnvelope;
  opticalOccluded: boolean;
}

const MAX_SLOPE_HAZARD_DEG = 10.0;
const MARGINAL_SLOPE_DEG = 6.5;
const SAFETY_MARGIN_M = 2.5;

/**
 * Computes exact 2D Euclidean distance (in pixels) to the nearest hazard cell
 * in O(W * H) time using Felzenszwalb & Huttenlocher's separable 2-pass transform.
 */
function computeEuclideanDistanceToHazards(
  isHazard: Uint8Array,
  width: number,
  height: number,
  outDistPx: Float32Array,
): void {
  const INF = 1e9;
  const g = new Float32Array(width * height);
  const v = new Int32Array(Math.max(width, height));
  const z = new Float32Array(Math.max(width, height) + 1);
  const f = new Float32Array(Math.max(width, height));

  // Pass 1: vertical 1D distance transform along columns
  for (let x = 0; x < width; x++) {
    let dist = isHazard[x] ? 0 : INF;
    g[x] = dist;
    for (let y = 1; y < height; y++) {
      const idx = y * width + x;
      dist = isHazard[idx] ? 0 : dist + 1;
      g[idx] = dist;
    }
    for (let y = height - 2; y >= 0; y--) {
      const idx = y * width + x;
      const below = g[(y + 1) * width + x] + 1;
      if (below < g[idx]) {
        g[idx] = below;
      }
    }
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      const d = g[idx];
      g[idx] = d >= INF * 0.5 ? INF : d * d;
    }
  }

  // Pass 2: horizontal 1D parabolic envelope along rows
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = g[rowOff + x];
    }

    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;

    for (let q = 1; q < width; q++) {
      let s = 0;
      while (true) {
        const r = v[k];
        s = (f[q] + q * q - (f[r] + r * r)) / (2 * q - 2 * r);
        if (s > z[k]) break;
        k--;
        if (k < 0) {
          k = 0;
          break;
        }
      }
      if (k === 0 && s <= z[0]) {
        v[0] = q;
        z[0] = -INF;
        z[1] = INF;
      } else {
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = INF;
      }
    }

    k = 0;
    for (let q = 0; q < width; q++) {
      while (z[k + 1] < q) {
        k++;
      }
      const dx = q - v[k];
      outDistPx[rowOff + q] = Math.sqrt(dx * dx + f[v[k]]);
    }
  }
}

function drawCrosshair(
  rgba: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
): void {
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const o = (y * width + x) * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  };

  for (let d = -6; d <= 6; d++) {
    if (Math.abs(d) >= 2) {
      setPx(cx + d, cy, 255, 255, 255);
      setPx(cx, cy + d, 255, 255, 255);
      setPx(cx + d, cy - 1, 15, 23, 42);
      setPx(cx + d, cy + 1, 15, 23, 42);
    }
  }
  setPx(cx, cy, 34, 211, 238);
}

/** Separable [1, 2, 1] / 4 3x3 smoothing pass for noisy range/elevation rasters. */
function smoothGrid2D(
  src: Float32Array,
  width: number,
  height: number,
  scratch: Float32Array,
  dst: Float32Array,
): void {
  for (let y = 0; y < height; y++) {
    const off = y * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      scratch[off + x] = (src[off + xm] + 2 * src[off + x] + src[off + xp]) * 0.25;
    }
  }
  for (let y = 0; y < height; y++) {
    const ym = (y > 0 ? y - 1 : 0) * width;
    const yc = y * width;
    const yp = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x++) {
      dst[yc + x] = (scratch[ym + x] + 2 * scratch[yc + x] + scratch[yp + x]) * 0.25;
    }
  }
}

/**
 * Pure TypeScript 4-stage Computer Vision Hazard Detection & Avoidance pipeline:
 * 1. Shadow & boulder segmentation (adaptive local thresholding + Sobel gradient)
 * 2. Local 3D slope & roughness estimation from smoothed LiDAR elevation patch
 * 3. Physical safety footprint erosion (legSpan / 2 + 2.5m margin via O(N) EDT)
 * 4. Multi-criteria safe-site scoring (hazard distance, flatness, fuel cost, reachability)
 */
export function analyzeNadirFrame(input: VisionInput): VisionOutput {
  const { width, height, fovDeg, grayscale, depthRange, elevationPatch } = input;
  const pixelCount = width * height;
  const legSpan = input.legSpan ?? DEFAULT_LANDER_PARAMS.legSpan;
  const safetyRadiusM = legSpan * 0.5 + SAFETY_MARGIN_M; // 4.6 m

  const tanHalfFov = Math.tan(((fovDeg * 0.5) * Math.PI) / 180);
  const centerIdx = Math.floor(height * 0.5) * width + Math.floor(width * 0.5);
  const centerRange = clamp(
    depthRange[centerIdx] > 0 && depthRange[centerIdx] < 1100
      ? depthRange[centerIdx]
      : Math.max(0.8, input.altitude),
    0.8,
    900,
  );
  const metersPerPixel = Math.max(0.007, (2 * centerRange * tanHalfFov) / width);
  const fovWidthM = width * metersPerPixel;
  // Below ~16 m altitude FOV is narrower than 2.5 * legSpan+margin; cap erosion to keep interior check valid
  const effectiveSafetyM = Math.min(safetyRadiusM, fovWidthM * 0.28);
  const erosionRadiusPx = Math.max(
    1,
    Math.min(18, Math.ceil(effectiveSafetyM / metersPerPixel)),
  );

  // --- Stage 1: Shadow & Boulder Segmentation (Integral-Image Adaptive Threshold + Sobel) ---
  const integralW = width + 1;
  const integral = new Uint32Array(integralW * (height + 1));
  let sumLum = 0;
  let sumLumSq = 0;

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOff = y * width;
    const intCurr = (y + 1) * integralW;
    const intPrev = y * integralW;
    for (let x = 0; x < width; x++) {
      const lum = grayscale[rowOff + x];
      sumLum += lum;
      sumLumSq += lum * lum;
      rowSum += lum;
      integral[intCurr + x + 1] = integral[intPrev + x + 1] + rowSum;
    }
  }
  const meanLum = sumLum / pixelCount;
  const lumStd = Math.sqrt(Math.max(0, sumLumSq / pixelCount - meanLum * meanLum));
  const dustFactor = input.dustFactor ?? 0;
  const opticalOccluded = dustFactor >= 0.42 || (dustFactor >= 0.25 && lumStd < 16);

  // Compute Sobel gradient magnitude
  const sobelGrad = new Float32Array(pixelCount);
  let gradSum = 0;
  let gradSqSum = 0;
  for (let y = 1; y < height - 1; y++) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const tl = grayscale[r0 + x - 1];
      const tc = grayscale[r0 + x];
      const tr = grayscale[r0 + x + 1];
      const ml = grayscale[r1 + x - 1];
      const mr = grayscale[r1 + x + 1];
      const bl = grayscale[r2 + x - 1];
      const bc = grayscale[r2 + x];
      const br = grayscale[r2 + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.hypot(gx, gy);
      sobelGrad[r1 + x] = mag;
      gradSum += mag;
      gradSqSum += mag * mag;
    }
  }
  const gradMean = gradSum / pixelCount;
  const gradStd = Math.sqrt(Math.max(0, gradSqSum / pixelCount - gradMean * gradMean));
  const edgeThreshold = Math.max(58, gradMean + 1.85 * gradStd);

  const opticalHazard = new Uint8Array(pixelCount);
  const winR = 7; // 15x15 adaptive local box

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - winR);
    const y1 = Math.min(height - 1, y + winR);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - winR);
      const x1 = Math.min(width - 1, x + winR);
      const area = (y1 - y0 + 1) * (x1 - x0 + 1);
      const localSum =
        integral[(y1 + 1) * integralW + (x1 + 1)] -
        integral[y0 * integralW + (x1 + 1)] -
        integral[(y1 + 1) * integralW + x0] +
        integral[y0 * integralW + x0];
      const localMean = localSum / area;

      const idx = y * width + x;
      const lum = grayscale[idx];
      const grad = sobelGrad[idx];

      // Cast shadow: sharply darker than local terrain OR deep crater shadow
      const isCastShadow =
        (lum < localMean * 0.52 && localMean > 24 && lum < 45) ||
        (lum < Math.min(18, meanLum * 0.28));
      // Sunlit boulder rim / steep sharp contrast edge
      const isBoulderEdge = grad > edgeThreshold && (lum > localMean + 18 || lum < localMean - 18);

      if (isCastShadow || isBoulderEdge) {
        opticalHazard[idx] = 1;
      }
    }
  }

  // --- Stage 2: Smooth elevation & project 3D world coords + local slope & roughness ---
  const worldX = new Float32Array(pixelCount);
  const worldZ = new Float32Array(pixelCount);
  const smoothElev = new Float32Array(pixelCount);
  const smoothRange = new Float32Array(pixelCount);
  const tempH = new Float32Array(pixelCount);

  // Separable 3x3 smoothing of elevationPatch to suppress LiDAR Gaussian noise
  smoothGrid2D(elevationPatch, width, height, tempH, smoothElev);

  // Estimate actual LiDAR noise sigma from 68th percentile of local residuals (~0.80 * sigma)
  const expectedNoiseSigma = 0.035 + 0.0007 * centerRange;
  const roughSampleStep = Math.max(1, Math.floor(pixelCount / 512));
  const roughSamples: number[] = [];
  for (let i = 0; i < pixelCount; i += roughSampleStep) {
    roughSamples.push(Math.abs(elevationPatch[i] - smoothElev[i]));
  }
  roughSamples.sort((a, b) => a - b);
  const p68Residual =
    roughSamples[Math.floor(roughSamples.length * 0.68)] ?? expectedNoiseSigma * 0.8;
  const adaptiveNoise = Math.max(expectedNoiseSigma, p68Residual * 1.25);
  const roughnessThresh = Math.max(0.35, 3.2 * adaptiveNoise);

  // Compute local roughness against 1-pass smoothed terrain before optional extra smoothing
  const roughnessM = new Float32Array(pixelCount);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(width - 1, x + 1);
      let rmsAcc = 0;
      let cnt = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const yOff = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          const k = yOff + xx;
          const diff = elevationPatch[k] - smoothElev[k];
          rmsAcc += diff * diff;
          cnt++;
        }
      }
      roughnessM[y * width + x] = Math.sqrt(rmsAcc / Math.max(1, cnt));
    }
  }

  // Under elevated LiDAR noise, run a 2nd smoothing pass (5x5 effective Gaussian) and smooth range
  if (adaptiveNoise > 0.2) {
    smoothGrid2D(smoothElev, width, height, tempH, smoothElev);
    smoothGrid2D(depthRange, width, height, tempH, smoothRange);
  } else {
    smoothRange.set(depthRange);
  }

  const camRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, input.cameraQuat);
  const camUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, input.cameraQuat);
  const camFwd = rotateVecByQuat({ x: 0, y: 0, z: -1 }, input.cameraQuat);

  for (let row = 0; row < height; row++) {
    const v = 1 - ((row + 0.5) / height) * 2;
    const cy = v * tanHalfFov;
    const rowOff = row * width;
    for (let col = 0; col < width; col++) {
      const u = ((col + 0.5) / width) * 2 - 1;
      const cx = u * tanHalfFov;
      const invLen = 1 / Math.sqrt(cx * cx + cy * cy + 1);
      const dirX = (cx * camRight.x + cy * camUp.x + camFwd.x) * invLen;
      const dirZ = (cx * camRight.z + cy * camUp.z + camFwd.z) * invLen;
      const idx = rowOff + col;
      const r = smoothRange[idx] > 0 && smoothRange[idx] < 1100 ? smoothRange[idx] : centerRange;
      worldX[idx] = input.cameraPos.x + r * dirX;
      worldZ[idx] = input.cameraPos.z + r * dirZ;
    }
  }

  const slopeDeg = new Float32Array(pixelCount);
  const rawHazard = new Uint8Array(pixelCount);
  const marginalMask = new Uint8Array(pixelCount);

  // Widen slope baseline when LiDAR noise is elevated so flat ground stays < 10 deg
  const targetBaselineM = adaptiveNoise > 0.2 ? 3.8 : 1.6;
  const slopeHalfSpanPx = Math.max(2, Math.min(36, Math.round(targetBaselineM / metersPerPixel)));

  let hazardPixelCount = 0;
  let marginalPixelCount = 0;

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - slopeHalfSpanPx);
    const yp = Math.min(height - 1, y + slopeHalfSpanPx);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - slopeHalfSpanPx);
      const xp = Math.min(width - 1, x + slopeHalfSpanPx);
      const idx = y * width + x;

      const idxL = y * width + xm;
      const idxR = y * width + xp;
      const idxU = ym * width + x;
      const idxD = yp * width + x;

      // Tangent vectors in world space across +/- slopeHalfSpanPx baseline
      const ux = worldX[idxR] - worldX[idxL];
      const uy = smoothElev[idxR] - smoothElev[idxL];
      const uz = worldZ[idxR] - worldZ[idxL];

      const vx = worldX[idxD] - worldX[idxU];
      const vy = smoothElev[idxD] - smoothElev[idxU];
      const vz = worldZ[idxD] - worldZ[idxU];

      // Surface normal = v x u
      const nx = vy * uz - vz * uy;
      const ny = vz * ux - vx * uz;
      const nz = vx * uy - vy * ux;
      const nLen = Math.hypot(nx, ny, nz);
      const cosSlope = nLen > 1e-6 ? Math.abs(ny) / nLen : 1;
      const deg = Math.acos(clamp(cosSlope, 0, 1)) * RAD_TO_DEG;
      slopeDeg[idx] = deg;
      const rough = roughnessM[idx];

      if (deg > MAX_SLOPE_HAZARD_DEG || rough > roughnessThresh || opticalHazard[idx]) {
        rawHazard[idx] = 1;
        hazardPixelCount++;
      } else if (deg > MARGINAL_SLOPE_DEG) {
        marginalMask[idx] = 1;
        marginalPixelCount++;
      }
    }
  }

  // --- Stage 3: Physical Safety Footprint Erosion via Exact 2D EDT ---
  const distToHazardPx = new Float32Array(pixelCount);
  if (hazardPixelCount > 0) {
    computeEuclideanDistanceToHazards(rawHazard, width, height, distToHazardPx);
  } else {
    distToHazardPx.fill(999);
  }

  // --- Stage 4: Multi-Criteria Safe-Site Scoring ---
  const borderPx = Math.max(2, Math.min(10, Math.floor(erosionRadiusPx * 0.45)));
  const altAgl = Math.max(5, input.altitude);
  const estTimeRemaining =
    altAgl / Math.max(2.0, Math.abs(input.landerVel.y) + 1.5) + 10;
  const reachability = computeReachabilityEnvelope(
    input.landerPos,
    input.landerVel,
    altAgl,
    input.deltaVRemaining,
    input.currentTarget,
    DEFAULT_LANDER_PARAMS,
  );
  const availDivertDv = reachability.availDivertDv;

  let bestScore = -1;
  let bestIdx = centerIdx;
  let safePixelCount = 0;

  let currentTargetIdx = centerIdx;
  let minCurTargetDist = Infinity;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;

      const dCur = Math.hypot(
        worldX[idx] - input.currentTarget.x,
        worldZ[idx] - input.currentTarget.z,
      );
      if (dCur < minCurTargetDist) {
        minCurTargetDist = dCur;
        currentTargetIdx = idx;
      }

      const distHazardM = distToHazardPx[idx] * metersPerPixel;
      const inBounds =
        x >= borderPx &&
        x < width - borderPx &&
        y >= borderPx &&
        y < height - borderPx;

      if (!inBounds || rawHazard[idx] || distHazardM < effectiveSafetyM) {
        continue;
      }

      // 3) Fuel / delta-V cost to divert from current target / trajectory
      const divertDistM = Math.hypot(
        worldX[idx] - input.currentTarget.x,
        worldZ[idx] - input.currentTarget.z,
      );
      const estDivertDv = (2 * divertDistM) / Math.max(8, estTimeRemaining) + 0.12 * divertDistM;
      const reachNormSq = evaluateReachabilityNormalizedSq(
        worldX[idx],
        worldZ[idx],
        reachability,
      );

      // 4) Reachability within remaining fuel & altitude elliptical footprint
      if (reachNormSq > 1.02 || (altAgl <= 250 && estDivertDv > availDivertDv * 0.9)) {
        continue;
      }

      safePixelCount++;

      // 1) Distance from nearest hazard
      const hazardScore = clamp((distHazardM - effectiveSafetyM) / 14.0, 0, 1);

      // 2) Surface flatness & smoothness
      const flatScore =
        clamp(1 - slopeDeg[idx] / MAX_SLOPE_HAZARD_DEG, 0, 1) *
        (1 - clamp(roughnessM[idx] / (roughnessThresh * 1.5), 0, 0.5));

      const fuelScore = Math.exp(-divertDistM / 65.0);
      const reachScore = clamp(
        (availDivertDv - estDivertDv) / Math.max(25, availDivertDv),
        0,
        1,
      );

      // Small continuity bonus near current target if already safe
      const continuityBonus = divertDistM < 8 ? 0.03 : 0;

      const score =
        0.38 * hazardScore +
        0.30 * flatScore +
        0.22 * fuelScore +
        0.10 * reachScore +
        continuityBonus;

      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
  }

  const currentTargetInView = minCurTargetDist < metersPerPixel * 3.2;
  const currentTargetDistToHazardM = currentTargetInView
    ? distToHazardPx[currentTargetIdx] * metersPerPixel
    : 0;
  const currentTargetSafe =
    currentTargetInView &&
    !rawHazard[currentTargetIdx] &&
    currentTargetDistToHazardM >= effectiveSafetyM &&
    slopeDeg[currentTargetIdx] <= MARGINAL_SLOPE_DEG;
  const currentTargetHazard =
    !currentTargetInView ||
    rawHazard[currentTargetIdx] === 1 ||
    currentTargetDistToHazardM < Math.min(3.5, effectiveSafetyM) ||
    slopeDeg[currentTargetIdx] > MAX_SLOPE_HAZARD_DEG;

  const hasSafeCandidate = bestScore > 0;
  const safeX = hasSafeCandidate ? worldX[bestIdx] : input.currentTarget.x;
  const safeZ = hasSafeCandidate ? worldZ[bestIdx] : input.currentTarget.z;
  const bestCol = bestIdx % width;
  const bestRow = Math.floor(bestIdx / width);

  const shiftFromOriginal = Math.hypot(
    safeX - input.originalTarget.x,
    safeZ - input.originalTarget.z,
  );
  const divertTriggered = hasSafeCandidate && (!currentTargetSafe || shiftFromOriginal > 6.0);

  const safeClusterFactor = clamp(safePixelCount / 140, 0, 1);
  const rawConfidence = hasSafeCandidate
    ? Math.round(clamp((bestScore * 0.72 + safeClusterFactor * 0.28) * 100, 15, 99))
    : 0;
  const confidence = opticalOccluded
    ? Math.min(rawConfidence || 24, Math.round(clamp((1 - dustFactor) * 45, 12, 28)))
    : rawConfidence;

  // --- Render 128x128 Colorized Hazard Costmap ---
  const costmapRgba = new Uint8Array(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    const shade = 0.45 + 0.55 * (grayscale[i] / 255);
    const inFootprint =
      evaluateReachabilityNormalizedSq(worldX[i], worldZ[i], reachability) <= 1.0;
    const reachDim = inFootprint ? 1.0 : 0.6;
    const distHazardM = distToHazardPx[i] * metersPerPixel;
    const o = i * 4;

    if (opticalOccluded) {
      // Softened dusty slate/amber wash showing degraded optical visibility under blowback
      costmapRgba[o] = Math.round((135 * shade + 40) * reachDim);
      costmapRgba[o + 1] = Math.round((120 * shade + 35) * reachDim);
      costmapRgba[o + 2] = Math.round((95 * shade + 28) * reachDim);
    } else if (rawHazard[i]) {
      // Red: raw boulder / shadow / steep slope hazard (> 10 deg)
      costmapRgba[o] = Math.round(235 * shade * reachDim);
      costmapRgba[o + 1] = Math.round(45 * shade * reachDim);
      costmapRgba[o + 2] = Math.round(45 * shade * reachDim);
    } else if (distHazardM < effectiveSafetyM) {
      // Soft Red-Orange: footprint safety-margin buffer (erosion zone)
      costmapRgba[o] = Math.round(220 * shade * reachDim);
      costmapRgba[o + 1] = Math.round(85 * shade * reachDim);
      costmapRgba[o + 2] = Math.round(45 * shade * reachDim);
    } else if (marginalMask[i] || distHazardM < effectiveSafetyM + 2.5) {
      // Yellow: marginal slope (6.5-10 deg) or narrow clearance margin
      costmapRgba[o] = Math.round(235 * shade * reachDim);
      costmapRgba[o + 1] = Math.round(188 * shade * reachDim);
      costmapRgba[o + 2] = Math.round(32 * shade * reachDim);
    } else {
      // Emerald Green: verified safe landing site
      costmapRgba[o] = Math.round(24 * shade * reachDim);
      costmapRgba[o + 1] = Math.round(210 * shade * reachDim);
      costmapRgba[o + 2] = Math.round(125 * shade * reachDim);
    }
    costmapRgba[o + 3] = 255;
  }

  if (hasSafeCandidate && !opticalOccluded) {
    drawCrosshair(costmapRgba, width, height, bestCol, bestRow);
  }

  return {
    width,
    height,
    simTime: input.simTime,
    costmapRgba,
    safeX: opticalOccluded ? input.currentTarget.x : safeX,
    safeZ: opticalOccluded ? input.currentTarget.z : safeZ,
    bestPixelCol: bestCol,
    bestPixelRow: bestRow,
    confidence,
    divertTriggered: opticalOccluded ? false : divertTriggered,
    currentTargetSafe: opticalOccluded ? true : currentTargetSafe,
    currentTargetHazard: opticalOccluded ? false : currentTargetHazard,
    currentTargetInView,
    safePixelCount,
    hazardPixelCount,
    marginalPixelCount,
    erosionRadiusPx,
    metersPerPixel,
    reachability,
    opticalOccluded,
  };
}

/**
 * Projects a 3D world coordinate onto pixel coordinates (col, row) of the nadir camera.
 * Returns null if behind camera or outside frame.
 */
export function projectWorldPointToNadirPixel(
  wx: number,
  wy: number,
  wz: number,
  cameraPos: Vec3,
  cameraQuat: Quat,
  width = 128,
  height = 128,
  fovDeg = 60,
): { col: number; row: number } | null {
  const dx = wx - cameraPos.x;
  const dy = wy - cameraPos.y;
  const dz = wz - cameraPos.z;
  const invQuat: Quat = {
    x: -cameraQuat.x,
    y: -cameraQuat.y,
    z: -cameraQuat.z,
    w: cameraQuat.w,
  };
  const camLocal = rotateVecByQuat({ x: dx, y: dy, z: dz }, invQuat);
  if (camLocal.z >= -0.5) return null;

  const tanHalf = Math.tan(((fovDeg * 0.5) * Math.PI) / 180);
  const u = camLocal.x / (-camLocal.z * tanHalf);
  const v = camLocal.y / (-camLocal.z * tanHalf);
  if (Math.abs(u) > 1 || Math.abs(v) > 1) return null;

  return {
    col: Math.round(((u + 1) * 0.5) * width - 0.5),
    row: Math.round(((1 - v) * 0.5) * height - 0.5),
  };
}

/**
 * Generates a deterministic grayscale nadir image directly from terrain geometry
 * for headless Vitest & Monte Carlo verification (with boulder footprint pre-culling).
 */
export function renderHeadlessNadirGrayscale(
  cameraPos: Vec3,
  cameraQuat: Quat,
  terrain: LunarTerrainData,
  width = 128,
  height = 128,
  fovDeg = 60,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const tanHalf = Math.tan(((fovDeg * 0.5) * Math.PI) / 180);
  const sunElev = (12 * Math.PI) / 180;
  const sunAz = (-35 * Math.PI) / 180;
  const sx = Math.cos(sunElev) * Math.cos(sunAz);
  const sy = Math.sin(sunElev);
  const sz = Math.cos(sunElev) * Math.sin(sunAz);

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

  const visibleBoulders = terrain.boulders.filter(
    (b) => Math.hypot(b.x - footCenterX, b.z - footCenterZ) <= footprintRadius + b.radius,
  );
  const nBoulders = visibleBoulders.length;
  const eps = 1.0;
  const invTwoEps = 0.5;

  for (let row = 0; row < height; row++) {
    const v = 1 - ((row + 0.5) / height) * 2;
    const cy = v * tanHalf;
    const baseDx = cy * camUp.x + centerDir.x;
    const baseDy = cy * camUp.y + centerDir.y;
    const baseDz = cy * camUp.z + centerDir.z;
    const rowOff = row * width;

    for (let col = 0; col < width; col++) {
      const u = ((col + 0.5) / width) * 2 - 1;
      const cx = u * tanHalf;
      const invLen = 1 / Math.sqrt(cx * cx + cy * cy + 1);
      const dy = (cx * camRight.y + baseDy) * invLen;
      const dx = (cx * camRight.x + baseDx) * invLen;
      const dz = (cx * camRight.z + baseDz) * invLen;
      const t = dy < -0.1 ? Math.max(1, oy / -dy) : oy;
      const wx = ox + t * dx;
      const wz = oz + t * dz;

      // Inline central-difference surface normal (zero object allocations)
      const hL = terrain.getElevation(wx - eps, wz);
      const hR = terrain.getElevation(wx + eps, wz);
      const hD = terrain.getElevation(wx, wz - eps);
      const hU = terrain.getElevation(wx, wz + eps);
      const nx = (hL - hR) * invTwoEps;
      const nz = (hD - hU) * invTwoEps;
      const nInv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      const ndotl = Math.max(0, (nx * sx + sy + nz * sz) * nInv);
      let lum = 28 + ndotl * 195;

      let minBoulderDist = Infinity;
      for (let bi = 0; bi < nBoulders; bi++) {
        const b = visibleBoulders[bi];
        const bdx = wx - b.x;
        const bdz = wz - b.z;
        const d = Math.sqrt(bdx * bdx + bdz * bdz) - b.radius;
        if (d < minBoulderDist) minBoulderDist = d;
      }
      if (minBoulderDist < 0.8) {
        lum = minBoulderDist < 0.05 ? 205 : 22;
      }

      const clampedLum = lum < 8 ? 8 : lum > 245 ? 245 : Math.round(lum);
      out[rowOff + col] = clampedLum;
    }
  }
  return out;
}
