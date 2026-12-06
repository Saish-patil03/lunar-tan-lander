import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANDER_PARAMS,
  PHYSICS_DT,
  createInitialLanderState,
  quatFromUpAndYaw,
  stepPhysics,
} from './physics';
import {
  TERRAIN_GRID_SIZE,
  TERRAIN_WORLD_SIZE,
  buildTerrainFromGrayscalePixels,
  generateLunarTerrain,
} from './terrain';
import {
  NADIR_RES,
  captureSyntheticLidarPatch,
} from './nadirCamera';

describe('Lunar South Pole Terrain & 3D Ground Contact', () => {
  it('generates deterministic 256x256 terrain over 800m x 800m with boulder radius in [0.8, 5.5]', () => {
    const t1 = generateLunarTerrain(20261206);
    const t2 = generateLunarTerrain(20261206);

    expect(t1.gridSize).toBe(TERRAIN_GRID_SIZE);
    expect(t1.worldSize).toBe(TERRAIN_WORLD_SIZE);
    expect(t1.heights.length).toBe(256 * 256);
    expect(t1.heights[1234]).toBe(t2.heights[1234]);
    expect(t1.boulders.length).toBeGreaterThan(50);

    for (const b of t1.boulders) {
      expect(b.radius).toBeGreaterThanOrEqual(0.8);
      expect(b.radius).toBeLessThanOrEqual(5.5);
    }
  });

  it('places a genuine hazard trap at (0, 0) and a safe flat boulder-free zone nearby', () => {
    const terrain = generateLunarTerrain();

    // Nominal (0, 0) must be unsafe (steep slope > 14 deg and/or boulders clustered nearby)
    const origSlope = terrain.getSlopeDeg(0, 0);
    const origClearance = terrain.getNearestBoulderDistance(0, 0);
    expect(origSlope > 14 || origClearance < 2.0).toBe(true);
    expect(origSlope).toBeGreaterThan(14);

    // Nearby safe landing zone at (0, 45): slope < 8 deg and boulder-free radius >= 8 m
    const safeSlope = terrain.getSlopeDeg(0, 45);
    const safeClearance = terrain.getNearestBoulderDistance(0, 45);
    const normal = terrain.getSurfaceNormal(0, 45);

    expect(safeSlope).toBeLessThan(8);
    expect(safeClearance).toBeGreaterThanOrEqual(8);
    expect(Math.hypot(normal.x, normal.y, normal.z)).toBeCloseTo(1, 5);
  });

  it('decodes grayscale heightmap pixels (LOLA DEM format) into 256x256 terrain', () => {
    const w = 64;
    const h = 64;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = Math.round((x / (w - 1)) * 255);
        const i = (y * w + x) * 4;
        pixels[i] = val;
        pixels[i + 1] = val;
        pixels[i + 2] = val;
        pixels[i + 3] = 255;
      }
    }

    const dem = buildTerrainFromGrayscalePixels(pixels, w, h, {
      minHeight: -10,
      maxHeight: 20,
      includeBoulders: false,
    });

    expect(dem.isCustomDem).toBe(true);
    expect(dem.getElevation(-400, 0)).toBeCloseTo(-10, 1);
    expect(dem.getElevation(400, 0)).toBeCloseTo(20, 1);
    expect(dem.getNearestBoulderDistance(0, 0)).toBe(Infinity);
  });

  it('checks true 3D ground elevation, slope, and boulder clearance on touchdown', () => {
    const terrain = generateLunarTerrain();
    const safeGroundY = terrain.getElevation(0, 45);

    // Drop gently from 1.2m above the safe plateau at (0, 45)
    let state = createInitialLanderState({
      position: { x: 0, y: safeGroundY + 1.2, z: 45 },
      velocity: { x: 0, y: -1.2, z: 0 },
    });

    for (let i = 0; i < 400 && !state.landed; i++) {
      state = stepPhysics(
        state,
        {
          throttle: (state.mass * DEFAULT_LANDER_PARAMS.lunarGravity) / DEFAULT_LANDER_PARAMS.maxThrust,
          desiredUp: { x: 0, y: 1, z: 0 },
        },
        PHYSICS_DT,
        DEFAULT_LANDER_PARAMS,
        { terrain },
      );
    }

    expect(state.landed).toBe(true);
    expect(state.touchdown?.safe).toBe(true);
    expect(state.touchdown?.terrainSlopeDeg).toBeLessThan(8);
    expect(state.touchdown?.boulderClearanceM).toBeGreaterThanOrEqual(8);

    // Touchdown over the (0, 0) hazard trap must be flagged unsafe
    const hazardGroundY = terrain.getElevation(0, 0);
    let hazardState = createInitialLanderState({
      position: { x: 0, y: hazardGroundY + 2.0, z: 0 },
      velocity: { x: 0, y: -1.2, z: 0 },
    });

    for (let i = 0; i < 400 && !hazardState.landed; i++) {
      hazardState = stepPhysics(
        hazardState,
        {
          throttle: (hazardState.mass * DEFAULT_LANDER_PARAMS.lunarGravity) / DEFAULT_LANDER_PARAMS.maxThrust,
          desiredUp: { x: 0, y: 1, z: 0 },
        },
        PHYSICS_DT,
        DEFAULT_LANDER_PARAMS,
        { terrain },
      );
    }

    expect(hazardState.landed).toBe(true);
    expect(hazardState.touchdown?.safe).toBe(false);
  });

  it('captures synthetic 128x128 Flash LiDAR depth range patch matching terrain elevation', () => {
    const terrain = generateLunarTerrain();
    const camPos = { x: 0, y: 120, z: 45 };
    // Looking straight down (-Y) corresponds to rotating camera -Z to -Y -> -90 deg around X
    const qDown = quatFromUpAndYaw({ x: 0, y: 0, z: 1 }, 0);
    // Use explicit downward look quaternion matching PerspectiveCamera rotated -90 deg around X
    const s = Math.sin(-Math.PI / 4);
    const c = Math.cos(-Math.PI / 4);
    const camQuat = { x: s, y: 0, z: 0, w: c };
    void qDown;

    const depthRange = new Float32Array(NADIR_RES * NADIR_RES);
    const elevationPatch = new Float32Array(NADIR_RES * NADIR_RES);

    const centerRange = captureSyntheticLidarPatch(
      camPos,
      camQuat,
      terrain,
      depthRange,
      elevationPatch,
      false,
    );

    const expectedRange = 120 - terrain.getElevation(0, 45);
    expect(centerRange).toBeCloseTo(expectedRange, 0);

    const centerIdx = Math.floor(NADIR_RES / 2) * NADIR_RES + Math.floor(NADIR_RES / 2);
    expect(elevationPatch[centerIdx]).toBeCloseTo(terrain.getElevation(0, 45), 0);
  });
});
