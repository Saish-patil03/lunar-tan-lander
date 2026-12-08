export type LunarBiome = 'maria' | 'highlands' | 'polar' | 'ejecta' | 'basin';

export interface LunarLandingSite {
  id: string;
  name: string;
  subtitle: string;
  latDeg: number;
  lonDeg: number;
  seed: number;
  biome: LunarBiome;
  albedo: number;
  regolithRgb: [number, number, number];
  roughnessScale: number;
  craterCount: number;
  boulderCount: number;
  solarElevDeg: number;
  gravityMs2: number;
  isPreset: boolean;
}

export const PRESET_LUNAR_SITES: LunarLandingSite[] = [
  {
    id: 'shackleton-rim',
    name: 'Shackleton Crater Rim',
    subtitle: 'South Pole Highlands · Grazing Sun (Artemis III)',
    latDeg: -89.5,
    lonDeg: 0.0,
    seed: 202604,
    biome: 'polar',
    albedo: 0.25,
    regolithRgb: [0.27, 0.26, 0.245],
    roughnessScale: 1.0,
    craterCount: 68,
    boulderCount: 210,
    solarElevDeg: 8.5,
    gravityMs2: 1.622,
    isPreset: true,
  },
  {
    id: 'mare-tranquillitatis',
    name: 'Mare Tranquillitatis',
    subtitle: 'Smooth Dark Basalt Plain (Apollo 11)',
    latDeg: 0.67,
    lonDeg: 23.47,
    seed: 196911,
    biome: 'maria',
    albedo: 0.16,
    regolithRgb: [0.165, 0.168, 0.175],
    roughnessScale: 0.44,
    craterCount: 42,
    boulderCount: 105,
    solarElevDeg: 38,
    gravityMs2: 1.623,
    isPreset: true,
  },
  {
    id: 'shiv-shakti',
    name: 'Statio Shiv Shakti',
    subtitle: 'Southern Highland Plains (Chandrayaan-3)',
    latDeg: -69.37,
    lonDeg: 32.32,
    seed: 202308,
    biome: 'highlands',
    albedo: 0.24,
    regolithRgb: [0.25, 0.242, 0.228],
    roughnessScale: 0.88,
    craterCount: 64,
    boulderCount: 185,
    solarElevDeg: 14,
    gravityMs2: 1.622,
    isPreset: true,
  },
  {
    id: 'hadley-apennine',
    name: 'Hadley–Apennine',
    subtitle: 'Mare Imbrium Border & Massif (Apollo 15)',
    latDeg: 26.13,
    lonDeg: 3.63,
    seed: 197115,
    biome: 'basin',
    albedo: 0.2,
    regolithRgb: [0.215, 0.21, 0.2],
    roughnessScale: 0.94,
    craterCount: 58,
    boulderCount: 170,
    solarElevDeg: 31,
    gravityMs2: 1.625,
    isPreset: true,
  },
  {
    id: 'oceanus-procellarum',
    name: 'Oceanus Procellarum',
    subtitle: 'Western Basalt Maria (Chang’e-5)',
    latDeg: 43.06,
    lonDeg: -51.92,
    seed: 202005,
    biome: 'maria',
    albedo: 0.15,
    regolithRgb: [0.158, 0.16, 0.168],
    roughnessScale: 0.42,
    craterCount: 38,
    boulderCount: 95,
    solarElevDeg: 26,
    gravityMs2: 1.624,
    isPreset: true,
  },
  {
    id: 'tycho-rim',
    name: 'Tycho Crater Ejecta',
    subtitle: 'Fresh Bright Rays & Blocky Boulders',
    latDeg: -43.31,
    lonDeg: -11.36,
    seed: 433111,
    biome: 'ejecta',
    albedo: 0.34,
    regolithRgb: [0.345, 0.335, 0.315],
    roughnessScale: 1.24,
    craterCount: 82,
    boulderCount: 265,
    solarElevDeg: 27,
    gravityMs2: 1.621,
    isPreset: true,
  },
  {
    id: 'von-karman',
    name: 'Von Kármán (Farside)',
    subtitle: 'South Pole–Aitken Basin Floor (Chang’e-4)',
    latDeg: -45.46,
    lonDeg: 177.6,
    seed: 201904,
    biome: 'basin',
    albedo: 0.22,
    regolithRgb: [0.22, 0.215, 0.21],
    roughnessScale: 0.86,
    craterCount: 74,
    boulderCount: 195,
    solarElevDeg: 25,
    gravityMs2: 1.619,
    isPreset: true,
  },
  {
    id: 'aristarchus-plateau',
    name: 'Aristarchus Plateau',
    subtitle: 'Volcanic Highlands & Bright Pyroclastics',
    latDeg: 23.7,
    lonDeg: -47.4,
    seed: 237474,
    biome: 'ejecta',
    albedo: 0.31,
    regolithRgb: [0.315, 0.305, 0.288],
    roughnessScale: 1.08,
    craterCount: 70,
    boulderCount: 230,
    solarElevDeg: 33,
    gravityMs2: 1.623,
    isPreset: true,
  },
  {
    id: 'mare-crisium',
    name: 'Mare Crisium',
    subtitle: 'Isolated Eastern Basalt Sea (Luna 24)',
    latDeg: 17.0,
    lonDeg: 59.1,
    seed: 170591,
    biome: 'maria',
    albedo: 0.16,
    regolithRgb: [0.162, 0.166, 0.172],
    roughnessScale: 0.48,
    craterCount: 44,
    boulderCount: 112,
    solarElevDeg: 36,
    gravityMs2: 1.627,
    isPreset: true,
  },
];

export const DEFAULT_LUNAR_SITE: LunarLandingSite = PRESET_LUNAR_SITES[0];

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function clampLatLon(
  latDeg: number,
  lonDeg: number,
): { latDeg: number; lonDeg: number } {
  const clampedLat = Math.max(-89.9, Math.min(89.9, latDeg));
  let wrappedLon = ((lonDeg + 180) % 360 + 360) % 360 - 180;
  if (wrappedLon === -180 && lonDeg > 0) wrappedLon = 180;
  return {
    latDeg: Math.round(clampedLat * 100) / 100,
    lonDeg: Math.round(wrappedLon * 100) / 100,
  };
}

export function formatLatLon(latDeg: number, lonDeg: number): string {
  const latStr = `${Math.abs(latDeg).toFixed(2)}°${latDeg >= 0 ? 'N' : 'S'}`;
  const lonStr = `${Math.abs(lonDeg).toFixed(2)}°${lonDeg >= 0 ? 'E' : 'W'}`;
  return `${latStr}, ${lonStr}`;
}

/**
 * Converts equirectangular SphereGeometry UVs (phiStart = 0) into selenographic lat/lon.
 * Matches NASA LRO moon.jpg where u=0.5 is 0° Prime Meridian and u=0/1 is ±180° Farside.
 */
export function uvToLatLon(u: number, v: number): { latDeg: number; lonDeg: number } {
  const uNorm = ((u % 1) + 1) % 1;
  const vNorm = Math.max(0, Math.min(1, v));
  return clampLatLon(vNorm * 180 - 90, uNorm * 360 - 180);
}

/**
 * Local 3D unit vector on Three.js SphereGeometry(R, segs, segs, phiStart = 0)
 * corresponding to equirectangular selenographic coordinates (latDeg, lonDeg).
 */
export function latLonToLocalUnitVec(
  latDeg: number,
  lonDeg: number,
): [number, number, number] {
  const latRad = latDeg * DEG2RAD;
  const lonRad = lonDeg * DEG2RAD;
  const cosLat = Math.cos(latRad);
  return [
    cosLat * Math.cos(lonRad),
    Math.sin(latRad),
    -cosLat * Math.sin(lonRad),
  ];
}

/**
 * Converts a local point on the unrotated SphereGeometry(phiStart = 0) to selenographic lat/lon.
 */
export function localVecToLatLon(
  x: number,
  y: number,
  z: number,
): { latDeg: number; lonDeg: number } {
  const r = Math.hypot(x, y, z) || 1;
  const latDeg = Math.asin(Math.max(-1, Math.min(1, y / r))) * RAD2DEG;
  const lonDeg = Math.atan2(-z, x) * RAD2DEG;
  return clampLatLon(latDeg, lonDeg);
}

/**
 * Exact singularity-free quaternion [x, y, z, w] rotating SphereGeometry(phiStart = 0)
 * so that (latDeg, lonDeg) points straight UP (+Y) beneath the Phase 4 local DEM patch:
 * q = Rx(latRad - PI/2) * Ry(-lonRad - PI/2).
 */
export function computeMoonQuaternionForSite(
  latDeg: number,
  lonDeg: number,
): [number, number, number, number] {
  const hx = (latDeg * DEG2RAD - Math.PI * 0.5) * 0.5;
  const hy = (-lonDeg * DEG2RAD - Math.PI * 0.5) * 0.5;
  const sx = Math.sin(hx);
  const cx = Math.cos(hx);
  const sy = Math.sin(hy);
  const cy = Math.cos(hy);
  return [sx * cy, cx * sy, sx * sy, cx * cy];
}

export function coordsToSeed(latDeg: number, lonDeg: number): number {
  const qLat = Math.round((latDeg + 90) * 100);
  const qLon = Math.round((lonDeg + 180) * 100);
  let h = (qLat * 73856093) ^ (qLon * 19349663) ^ 0x517cc1b7;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

export interface SampledAlbedoColor {
  luminance: number; // 0..1
  rgb: [number, number, number]; // linear-ish 0..1 scaled regolith color
}

/**
 * Classifies lunar region geology, topographic roughness, and solar angle from selenographic
 * coordinates + optional sampled LRO moon.jpg pixel brightness at (lat, lon).
 */
export function resolveLunarSiteFromCoords(
  rawLatDeg: number,
  rawLonDeg: number,
  sampled?: SampledAlbedoColor | null,
  customName?: string,
): LunarLandingSite {
  const { latDeg, lonDeg } = clampLatLon(rawLatDeg, rawLonDeg);

  // If close to an iconic preset without an override, preserve curated metadata
  const nearbyPreset = PRESET_LUNAR_SITES.find(
    (p) =>
      Math.abs(p.latDeg - latDeg) < 0.35 &&
      Math.abs(p.lonDeg - lonDeg) < 0.35,
  );
  if (nearbyPreset && !customName) {
    return nearbyPreset;
  }

  const seed = coordsToSeed(latDeg, lonDeg);
  const absLat = Math.abs(latDeg);
  const solarElevDeg = Math.round(Math.max(4.5, Math.min(46, 42 * Math.cos((absLat * Math.PI) / 185) + 4)) * 10) / 10;

  // Approximate known major nearside maria if no image sample is loaded yet
  const inMareHeuristic =
    (lonDeg > -65 && lonDeg < 65 && latDeg > -25 && latDeg < 52 && !(latDeg < -10 && lonDeg > -25 && lonDeg < 25)) &&
    absLat < 56;
  const lum = sampled ? sampled.luminance : inMareHeuristic ? 0.34 : 0.62;

  let biome: LunarBiome;
  let subtitle: string;
  let roughnessScale: number;
  let craterCount: number;
  let boulderCount: number;
  let albedo: number;
  let regolithRgb: [number, number, number];

  if (absLat >= 72) {
    biome = 'polar';
    subtitle = `${latDeg < 0 ? 'South' : 'North'} Polar Highlands · Grazing ${solarElevDeg.toFixed(0)}° Sun`;
    roughnessScale = 0.96;
    craterCount = 68;
    boulderCount = 205;
    albedo = 0.24;
    regolithRgb = [0.255, 0.248, 0.235];
  } else if (lum < 0.44) {
    biome = 'maria';
    subtitle = 'Lunar Maria · Flat Basaltic Lava Plain';
    roughnessScale = 0.45;
    craterCount = 42;
    boulderCount = 105;
    albedo = 0.16;
    regolithRgb = sampled
      ? [
          Math.max(0.13, Math.min(0.24, sampled.rgb[0] * 0.48)),
          Math.max(0.13, Math.min(0.24, sampled.rgb[1] * 0.48)),
          Math.max(0.14, Math.min(0.25, sampled.rgb[2] * 0.5)),
        ]
      : [0.165, 0.168, 0.174];
  } else if (lum > 0.72) {
    biome = 'ejecta';
    subtitle = 'Fresh Impact Ejecta · Bright Rugged Terrain';
    roughnessScale = 1.22;
    craterCount = 80;
    boulderCount = 255;
    albedo = 0.33;
    regolithRgb = [0.33, 0.32, 0.3];
  } else if (Math.abs(lonDeg) > 100 && latDeg < -15 && latDeg > -70) {
    biome = 'basin';
    subtitle = 'Farside South Pole–Aitken Basin Floor';
    roughnessScale = 0.88;
    craterCount = 74;
    boulderCount = 195;
    albedo = 0.21;
    regolithRgb = [0.215, 0.21, 0.205];
  } else {
    biome = 'highlands';
    subtitle =
      Math.abs(lonDeg) > 95
        ? 'Lunar Farside Highlands · Heavily Cratered Crust'
        : 'Lunar Highlands · Anorthositic Cratered Terrain';
    roughnessScale = 1.02;
    craterCount = 72;
    boulderCount = 215;
    albedo = 0.26;
    regolithRgb = sampled
      ? [
          Math.max(0.2, Math.min(0.35, sampled.rgb[0] * 0.44)),
          Math.max(0.19, Math.min(0.34, sampled.rgb[1] * 0.43)),
          Math.max(0.18, Math.min(0.32, sampled.rgb[2] * 0.41)),
        ]
      : [0.26, 0.252, 0.238];
  }

  const gravityMs2 = Math.round((1.62 + Math.cos(lonDeg * 2 * DEG2RAD) * 0.004) * 1000) / 1000;
  const hemisphere = Math.abs(lonDeg) <= 95 ? 'Nearside' : 'Farside';

  return {
    id: `custom-${latDeg.toFixed(2)}-${lonDeg.toFixed(2)}`,
    name: customName ?? `${hemisphere} (${formatLatLon(latDeg, lonDeg)})`,
    subtitle,
    latDeg,
    lonDeg,
    seed,
    biome,
    albedo,
    regolithRgb,
    roughnessScale,
    craterCount,
    boulderCount,
    solarElevDeg,
    gravityMs2,
    isPreset: false,
  };
}

let cachedImageSampler: ((latDeg: number, lonDeg: number) => SampledAlbedoColor) | null =
  null;
let imageSamplerPromise:
  | Promise<((latDeg: number, lonDeg: number) => SampledAlbedoColor) | null>
  | null = null;

/**
 * Loads `/assets/moon1024x512.jpg` once into an offscreen 256x128 pixel lookup buffer
 * so clicking any (lat, lon) on the Moon samples true LRO regolith albedo & color.
 */
export function loadLunarAlbedoSampler(): Promise<
  ((latDeg: number, lonDeg: number) => SampledAlbedoColor) | null
> {
  if (cachedImageSampler) return Promise.resolve(cachedImageSampler);
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  if (imageSamplerPromise) return imageSamplerPromise;

  imageSamplerPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = 256;
        const h = 128;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        cachedImageSampler = (latDeg: number, lonDeg: number) => {
          const u = (((lonDeg + 180) / 360) % 1 + 1) % 1;
          const vFromTop = Math.max(0, Math.min(0.9999, (90 - latDeg) / 180));
          const px = Math.min(w - 1, Math.floor(u * w));
          const py = Math.min(h - 1, Math.floor(vFromTop * h));
          const idx = (py * w + px) * 4;
          const r = data[idx] / 255;
          const g = data[idx + 1] / 255;
          const b = data[idx + 2] / 255;
          const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          return { luminance, rgb: [r, g, b] };
        };
        resolve(cachedImageSampler);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = '/assets/moon1024x512.jpg';
  });

  return imageSamplerPromise;
}
