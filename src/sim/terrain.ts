import { Vec3, clamp } from './physics';
import type { LunarBiome } from './lunarSites';

export interface TerrainSiteProfile {
  biome: LunarBiome;
  roughnessScale: number;
  craterCount: number;
  boulderCount: number;
  regolithRgb: [number, number, number];
}

const DEFAULT_SITE_PROFILE: TerrainSiteProfile = {
  biome: 'polar',
  roughnessScale: 1.0,
  craterCount: 68,
  boulderCount: 210,
  regolithRgb: [0.27, 0.26, 0.245],
};

export const TERRAIN_GRID_SIZE = 256;
export const TERRAIN_WORLD_SIZE = 800; // 800m x 800m ([-400, 400])
export const TERRAIN_HALF_SIZE = TERRAIN_WORLD_SIZE * 0.5;
export const TERRAIN_CELL_SIZE = TERRAIN_WORLD_SIZE / (TERRAIN_GRID_SIZE - 1);

export interface Boulder {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  rotationY: number;
  rotationX: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export interface CraterSpec {
  x: number;
  z: number;
  radius: number;
  depth: number;
}

export interface TerrainQuery {
  getElevation(x: number, z: number): number;
  getSurfaceNormal(x: number, z: number): Vec3;
  getSlopeDeg(x: number, z: number): number;
  getNearestBoulderDistance(x: number, z: number): number;
}

export interface LunarTerrainData extends TerrainQuery {
  seed: number;
  gridSize: number;
  worldSize: number;
  heights: Float32Array;
  minElevation: number;
  maxElevation: number;
  boulders: Boulder[];
  craters: CraterSpec[];
  isCustomDem: boolean;
  biome: LunarBiome;
  regolithRgb: [number, number, number];
}

export interface CustomDemOptions {
  minHeight?: number;
  maxHeight?: number;
  boulderSeed?: number;
  includeBoulders?: boolean;
}

// Mulberry32 deterministic PRNG
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast deterministic 2D gradient / Perlin noise
function buildPermTable(seed: number): Uint8Array {
  const rng = createRng(seed);
  const p = new Uint8Array(512);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = base[i];
    base[i] = base[j];
    base[j] = tmp;
  }
  for (let i = 0; i < 512; i++) p[i] = base[i & 255];
  return p;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

function grad2(hash: number, x: number, y: number): number {
  switch (hash & 7) {
    case 0:
      return x + y;
    case 1:
      return -x + y;
    case 2:
      return x - y;
    case 3:
      return -x - y;
    case 4:
      return x * 1.4142135;
    case 5:
      return -x * 1.4142135;
    case 6:
      return y * 1.4142135;
    default:
      return -y * 1.4142135;
  }
}

function perlin2D(x: number, y: number, perm: Uint8Array): number {
  const xi = Math.floor(x) & 255;
  const yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = fade(xf);
  const v = fade(yf);

  const aa = perm[perm[xi] + yi];
  const ab = perm[perm[xi] + yi + 1];
  const ba = perm[perm[xi + 1] + yi];
  const bb = perm[perm[xi + 1] + yi + 1];

  const x1 = lerp(grad2(aa, xf, yf), grad2(ba, xf - 1, yf), u);
  const x2 = lerp(grad2(ab, xf, yf - 1), grad2(bb, xf - 1, yf - 1), u);
  return lerp(x1, x2, v);
}

function fbm2D(x: number, y: number, perm: Uint8Array, octaves = 5): number {
  let value = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * perlin2D(x * frequency, y * frequency, perm);
    norm += amplitude;
    amplitude *= 0.48;
    frequency *= 2.05;
  }
  return value / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Bowl-shaped lunar impact crater with a raised ejecta rim peaking at r ~ R.
 */
function evaluateCraterDelta(dx: number, dz: number, crater: CraterSpec): number {
  const dist = Math.hypot(dx, dz);
  const u = dist / crater.radius;
  if (u > 1.65) return 0;

  if (u < 1.0) {
    // Bowl interior blended into raised rim crest
    const bowl = -crater.depth * Math.pow(1 - u * u, 1.35);
    const rimRise = crater.depth * 0.22 * Math.exp(-Math.pow((u - 1.0) / 0.19, 2));
    return bowl + rimRise;
  }

  // Outer ejecta skirt tapering smoothly to 0
  return crater.depth * 0.22 * Math.exp(-Math.pow((u - 1.0) / 0.26, 2));
}

function createTerrainAccessors(
  heights: Float32Array,
  gridSize: number,
  worldSize: number,
  boulders: Boulder[],
): TerrainQuery {
  const half = worldSize * 0.5;
  const cellSize = worldSize / (gridSize - 1);

  const getElevation = (x: number, z: number): number => {
    const fx = clamp((x + half) / cellSize, 0, gridSize - 1);
    const fz = clamp((z + half) / cellSize, 0, gridSize - 1);

    const ix0 = Math.floor(fx);
    const iz0 = Math.floor(fz);
    const ix1 = Math.min(gridSize - 1, ix0 + 1);
    const iz1 = Math.min(gridSize - 1, iz0 + 1);

    const tx = fx - ix0;
    const tz = fz - iz0;

    const h00 = heights[iz0 * gridSize + ix0];
    const h10 = heights[iz0 * gridSize + ix1];
    const h01 = heights[iz1 * gridSize + ix0];
    const h11 = heights[iz1 * gridSize + ix1];

    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    const h = hx0 + (hx1 - hx0) * tz;

    // Smoothly taper elevation beyond the 800m x 800m grid to match the outer horizon skirt
    const outDist = Math.max(0, Math.abs(x) - half, Math.abs(z) - half);
    if (outDist > 0) {
      const taper = Math.min(1, outDist / 320);
      return h + (-4 - h) * taper;
    }
    return h;
  };

  const getSurfaceNormal = (x: number, z: number): Vec3 => {
    const eps = Math.max(0.75, cellSize * 0.5);
    const hL = getElevation(x - eps, z);
    const hR = getElevation(x + eps, z);
    const hD = getElevation(x, z - eps);
    const hU = getElevation(x, z + eps);

    const dhdx = (hR - hL) / (2 * eps);
    const dhdz = (hU - hD) / (2 * eps);

    const nx = -dhdx;
    const ny = 1;
    const nz = -dhdz;
    const len = Math.hypot(nx, ny, nz);
    return { x: nx / len, y: ny / len, z: nz / len };
  };

  const getSlopeDeg = (x: number, z: number): number => {
    const n = getSurfaceNormal(x, z);
    return Math.acos(clamp(n.y, -1, 1)) * (180 / Math.PI);
  };

  const getNearestBoulderDistance = (x: number, z: number): number => {
    if (boulders.length === 0) return Infinity;
    let minEdgeDist = Infinity;
    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i];
      const d = Math.hypot(x - b.x, z - b.z) - b.radius;
      if (d < minEdgeDist) {
        minEdgeDist = d;
      }
    }
    return Math.max(0, minEdgeDist);
  };

  return {
    getElevation,
    getSurfaceNormal,
    getSlopeDeg,
    getNearestBoulderDistance,
  };
}

/**
 * Generates deterministic Lunar terrain (256x256 over 800m x 800m) adapted to the selected
 * lunar geology profile (Maria smooth basalt, Polar grazing craters, Highlands, or Ejecta).
 */
export function generateLunarTerrain(
  seed = 20261206,
  gridSize: number = TERRAIN_GRID_SIZE,
  profile: TerrainSiteProfile = DEFAULT_SITE_PROFILE,
): LunarTerrainData {
  const rng = createRng(seed);
  const perm = buildPermTable(seed ^ 0x9e3779b9);
  const cellSize = TERRAIN_WORLD_SIZE / (gridSize - 1);
  const heights = new Float32Array(gridSize * gridSize);
  const rScale = clamp(profile.roughnessScale, 0.3, 1.6);

  // Guaranteed safe flat landing plateaus (slope < 8 deg, boulder-free >= 8 m)
  const safeZones = [
    { x: 0, z: 45, radius: 15, targetElev: 0.4 * rScale },
    { x: -46, z: -32, radius: 14, targetElev: 1.2 * rScale },
  ];

  // Build deterministic crater catalog
  const craters: CraterSpec[] = [];

  // Curated hazard craters near nominal (0, 0) scaled softly on flat basalt maria vs steep highlands
  if (profile.biome === 'maria') {
    craters.push({ x: 8.5, z: -6.5, radius: 10.5, depth: 3.1 });
  } else {
    craters.push({ x: 7.5, z: -6.0, radius: 13.5, depth: 5.4 * Math.min(1.25, rScale) });
    craters.push({ x: -9.0, z: 5.5, radius: 8.5, depth: 3.1 * Math.min(1.25, rScale) });
  }

  // Regional background lunar craters scaled by biome density & relief
  const totalRandomCraters = Math.max(24, Math.round(profile.craterCount));
  for (let i = 0; i < totalRandomCraters; i++) {
    const isLarge = i < Math.round(totalRandomCraters * 0.18);
    const radius = isLarge ? 26 + rng() * 44 : 5.5 + rng() * 16;
    const x = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 80);
    const z = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 80);

    // Keep craters from encroaching on guaranteed safe zones
    let overlapsSafe = false;
    for (const sz of safeZones) {
      if (Math.hypot(x - sz.x, z - sz.z) < sz.radius + radius * 1.45) {
        overlapsSafe = true;
        break;
      }
    }
    if (overlapsSafe) continue;

    // Also keep central trap dominated by our curated hazard crater
    if (Math.hypot(x, z) < radius + 16) continue;

    const depth = radius * (0.14 + rng() * 0.1) * (0.55 + 0.45 * rScale);
    craters.push({ x, z, radius, depth });
  }

  const microBuf = new Float32Array(gridSize * gridSize);

  for (let iz = 0; iz < gridSize; iz++) {
    const z = -TERRAIN_HALF_SIZE + iz * cellSize;
    for (let ix = 0; ix < gridSize; ix++) {
      const x = -TERRAIN_HALF_SIZE + ix * cellSize;

      // Multi-octave topographic ridges + fine regolith undulation tuned by lunar biome roughness
      const macro = fbm2D(x * 0.0042 + 11.3, z * 0.0042 - 5.7, perm, 4) * 18.0 * rScale;
      const meso = fbm2D(x * 0.019 - 3.1, z * 0.019 + 8.4, perm, 4) * 3.4 * rScale;
      const micro = fbm2D(x * 0.075 + 2.7, z * 0.075 - 1.9, perm, 3) * 0.65 * (0.6 + 0.4 * rScale);

      const idx = iz * gridSize + ix;
      microBuf[idx] = micro;
      heights[idx] = macro + meso + micro;
    }
  }

  // Add crater bowls and ejecta rims over each crater's bounded footprint (fast O(R^2) per crater)
  for (let c = 0; c < craters.length; c++) {
    const cr = craters[c];
    const span = cr.radius * 1.65;
    const ixMin = Math.max(0, Math.floor((cr.x - span + TERRAIN_HALF_SIZE) / cellSize));
    const ixMax = Math.min(gridSize - 1, Math.ceil((cr.x + span + TERRAIN_HALF_SIZE) / cellSize));
    const izMin = Math.max(0, Math.floor((cr.z - span + TERRAIN_HALF_SIZE) / cellSize));
    const izMax = Math.min(gridSize - 1, Math.ceil((cr.z + span + TERRAIN_HALF_SIZE) / cellSize));

    for (let iz = izMin; iz <= izMax; iz++) {
      const z = -TERRAIN_HALF_SIZE + iz * cellSize;
      for (let ix = ixMin; ix <= ixMax; ix++) {
        const x = -TERRAIN_HALF_SIZE + ix * cellSize;
        heights[iz * gridSize + ix] += evaluateCraterDelta(x - cr.x, z - cr.z, cr);
      }
    }
  }

  // Smoothly level guaranteed safe landing basins over their local bounding boxes
  for (const sz of safeZones) {
    const span = sz.radius + 14;
    const ixMin = Math.max(0, Math.floor((sz.x - span + TERRAIN_HALF_SIZE) / cellSize));
    const ixMax = Math.min(gridSize - 1, Math.ceil((sz.x + span + TERRAIN_HALF_SIZE) / cellSize));
    const izMin = Math.max(0, Math.floor((sz.z - span + TERRAIN_HALF_SIZE) / cellSize));
    const izMax = Math.min(gridSize - 1, Math.ceil((sz.z + span + TERRAIN_HALF_SIZE) / cellSize));

    for (let iz = izMin; iz <= izMax; iz++) {
      const z = -TERRAIN_HALF_SIZE + iz * cellSize;
      for (let ix = ixMin; ix <= ixMax; ix++) {
        const x = -TERRAIN_HALF_SIZE + ix * cellSize;
        const dist = Math.hypot(x - sz.x, z - sz.z);
        if (dist < span) {
          const idx = iz * gridSize + ix;
          const blend = 1 - smoothstep(sz.radius * 0.72, span, dist);
          const gentleMicro = microBuf[idx] * 0.25;
          heights[idx] = lerp(heights[idx], sz.targetElev + gentleMicro, blend);
        }
      }
    }
  }

  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (h < minElevation) minElevation = h;
    if (h > maxElevation) maxElevation = h;
  }

  // Generate 3D boulder catalog (radius 0.8 m to 5.5 m)
  const boulders: Boulder[] = [];
  let boulderId = 0;

  const isInsideSafeClearance = (x: number, z: number, radius: number): boolean => {
    for (const sz of safeZones) {
      if (Math.hypot(x - sz.x, z - sz.z) < sz.radius + radius + 2.5) {
        return true;
      }
    }
    return false;
  };

  // Guaranteed boulder cluster hazard right around nominal target (0, 0)
  const trapBoulders = [
    { x: 0.4, z: -0.6, radius: 1.85 },
    { x: -3.2, z: 2.1, radius: 2.4 },
    { x: 4.1, z: 3.4, radius: 1.55 },
    { x: -2.4, z: -4.2, radius: 3.1 },
    { x: 5.8, z: -2.9, radius: 1.35 },
  ];

  // Temporarily construct height-only accessor for grounding boulders
  const tempAccessor = createTerrainAccessors(heights, gridSize, TERRAIN_WORLD_SIZE, boulders);

  for (const tb of trapBoulders) {
    const gy = tempAccessor.getElevation(tb.x, tb.z);
    boulders.push({
      id: boulderId++,
      x: tb.x,
      y: gy + tb.radius * 0.28,
      z: tb.z,
      radius: tb.radius,
      rotationY: rng() * Math.PI * 2,
      rotationX: (rng() - 0.5) * 0.5,
      scaleX: 0.9 + rng() * 0.35,
      scaleY: 0.68 + rng() * 0.28,
      scaleZ: 0.9 + rng() * 0.35,
    });
  }

  // Scatter field boulders across the 800m x 800m landing region
  const targetBoulders = Math.max(45, Math.round(profile.boulderCount));
  let attempts = 0;
  while (boulders.length < targetBoulders && attempts < 1400) {
    attempts++;
    const x = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 40);
    const z = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 40);
    // Skew distribution toward realistic 0.8–3.2 m rocks with occasional 3.5–5.5 m monoliths
    const radius = 0.8 + Math.pow(rng(), 2.1) * 4.7;

    if (isInsideSafeClearance(x, z, radius)) continue;

    // Avoid overlapping existing boulders strongly
    let tooClose = false;
    for (let i = 0; i < boulders.length; i++) {
      const b = boulders[i];
      if (Math.hypot(x - b.x, z - b.z) < (radius + b.radius) * 0.95) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const gy = tempAccessor.getElevation(x, z);
    boulders.push({
      id: boulderId++,
      x,
      y: gy + radius * 0.28,
      z,
      radius,
      rotationY: rng() * Math.PI * 2,
      rotationX: (rng() - 0.5) * 0.6,
      scaleX: 0.85 + rng() * 0.4,
      scaleY: 0.65 + rng() * 0.35,
      scaleZ: 0.85 + rng() * 0.4,
    });
  }

  const accessors = createTerrainAccessors(heights, gridSize, TERRAIN_WORLD_SIZE, boulders);

  return {
    seed,
    gridSize,
    worldSize: TERRAIN_WORLD_SIZE,
    heights,
    minElevation,
    maxElevation,
    boulders,
    craters,
    isCustomDem: false,
    biome: profile.biome,
    regolithRgb: profile.regolithRgb,
    ...accessors,
  };
}

/**
 * Builds a LunarTerrainData grid from raw RGBA/grayscale image pixel data (256x256).
 */
export function buildTerrainFromGrayscalePixels(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: CustomDemOptions = {},
): LunarTerrainData {
  const minH = options.minHeight ?? -18;
  const maxH = options.maxHeight ?? 26;
  const span = maxH - minH;
  const heights = new Float32Array(TERRAIN_GRID_SIZE * TERRAIN_GRID_SIZE);

  let minElevation = Infinity;
  let maxElevation = -Infinity;

  for (let iz = 0; iz < TERRAIN_GRID_SIZE; iz++) {
    const sy = Math.min(height - 1, Math.round((iz / (TERRAIN_GRID_SIZE - 1)) * (height - 1)));
    for (let ix = 0; ix < TERRAIN_GRID_SIZE; ix++) {
      const sx = Math.min(width - 1, Math.round((ix / (TERRAIN_GRID_SIZE - 1)) * (width - 1)));
      const idx = (sy * width + sx) * 4;
      const lum = (0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2]) / 255;
      const elev = minH + lum * span;
      heights[iz * TERRAIN_GRID_SIZE + ix] = elev;
      if (elev < minElevation) minElevation = elev;
      if (elev > maxElevation) maxElevation = elev;
    }
  }

  const boulders: Boulder[] = [];
  const tempAccessors = createTerrainAccessors(heights, TERRAIN_GRID_SIZE, TERRAIN_WORLD_SIZE, boulders);

  if (options.includeBoulders ?? true) {
    const rng = createRng(options.boulderSeed ?? 90421);
    for (let i = 0; i < 90; i++) {
      const x = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 60);
      const z = (rng() - 0.5) * (TERRAIN_WORLD_SIZE - 60);
      const radius = 0.8 + Math.pow(rng(), 2.2) * 4.2;
      const gy = tempAccessors.getElevation(x, z);
      boulders.push({
        id: i,
        x,
        y: gy + radius * 0.28,
        z,
        radius,
        rotationY: rng() * Math.PI * 2,
        rotationX: (rng() - 0.5) * 0.5,
        scaleX: 0.88 + rng() * 0.35,
        scaleY: 0.65 + rng() * 0.3,
        scaleZ: 0.88 + rng() * 0.35,
      });
    }
  }

  const accessors = createTerrainAccessors(heights, TERRAIN_GRID_SIZE, TERRAIN_WORLD_SIZE, boulders);

  return {
    seed: options.boulderSeed ?? 0,
    gridSize: TERRAIN_GRID_SIZE,
    worldSize: TERRAIN_WORLD_SIZE,
    heights,
    minElevation,
    maxElevation,
    boulders,
    craters: [],
    isCustomDem: true,
    biome: 'highlands',
    regolithRgb: [0.26, 0.25, 0.235],
    ...accessors,
  };
}

/**
 * Loads a custom grayscale heightmap PNG (e.g., NASA LRO LOLA DEM tile) into a 256x256 terrain grid.
 */
export async function loadTerrainFromPngFile(
  file: File,
  options: CustomDemOptions = {},
): Promise<LunarTerrainData> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = TERRAIN_GRID_SIZE;
  canvas.height = TERRAIN_GRID_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Failed to create 2D canvas context while decoding DEM PNG.');
  }
  ctx.drawImage(bitmap, 0, 0, TERRAIN_GRID_SIZE, TERRAIN_GRID_SIZE);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, TERRAIN_GRID_SIZE, TERRAIN_GRID_SIZE);
  return buildTerrainFromGrayscalePixels(imgData.data, imgData.width, imgData.height, options);
}

/**
 * Dynamically injects a surprise hazardous 3D boulder at (x, z) for off-nominal fault testing,
 * returning an updated LunarTerrainData with refreshed boulder queries.
 */
export function injectBoulderAt(
  terrain: LunarTerrainData,
  x: number,
  z: number,
  radius = 3.6,
): LunarTerrainData {
  const gy = terrain.getElevation(x, z);
  const newBoulder: Boulder = {
    id: terrain.boulders.length + 1000,
    x,
    y: gy + radius * 0.34,
    z,
    radius,
    rotationY: 0.7,
    rotationX: 0.18,
    scaleX: 1.05,
    scaleY: 0.85,
    scaleZ: 0.98,
  };
  const nextBoulders = [...terrain.boulders, newBoulder];
  const accessors = createTerrainAccessors(
    terrain.heights,
    terrain.gridSize,
    terrain.worldSize,
    nextBoulders,
  );

  return {
    ...terrain,
    boulders: nextBoulders,
    ...accessors,
  };
}
