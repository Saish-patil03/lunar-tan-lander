import {
  DEFAULT_LANDER_PARAMS,
  PHYSICS_DT,
  computeRemainingDeltaV,
  createInitialLanderState,
  stepPhysics,
} from './physics';
import {
  createInitialGncState,
  integrateVisionDecision,
  stepGnc,
} from './gnc';
import { generateLunarTerrain } from './terrain';
import {
  NADIR_FOV_DEG,
  captureSyntheticLidarPatch,
  computeNadirCameraPose,
} from './nadirCamera';
import {
  analyzeNadirFrame,
  renderHeadlessNadirGrayscale,
} from '../vision/hazardPipeline';

export interface MonteCarloMissionResult {
  index: number;
  seed: number;
  success: boolean;
  touchdownX: number;
  touchdownZ: number;
  targetX: number;
  targetZ: number;
  dispersionFromTargetM: number;
  verticalSpeedMs: number;
  horizontalSpeedMs: number;
  tiltDeg: number;
  fuelRemainingKg: number;
  slopeDeg: number;
  boulderClearanceM: number;
  divertCount: number;
  flightTimeSec: number;
  failureReason: string | null;
}

export interface MonteCarloReport {
  missionCount: number;
  successCount: number;
  successRatePct: number;
  averageFuelRemainingKg: number;
  p95VerticalSpeedMs: number;
  p95TiltDeg: number;
  meanDispersionM: number;
  durationMs: number;
  missions: MonteCarloMissionResult[];
}

export interface MonteCarloOptions {
  missionCount?: number;
  baseSeed?: number;
  onProgress?: (completed: number, total: number) => void;
}

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[idx];
}

const MC_SENSOR_RES = 40;

/**
 * Runs a single headless closed-loop autonomous TRN descent with randomized terrain and initial state.
 */
export function runSingleMonteCarloMission(
  index: number,
  seed: number,
  depthBuf: Float32Array,
  elevBuf: Float32Array,
): MonteCarloMissionResult {
  const rng = createSeededRng(seed);
  const terrain = generateLunarTerrain(seed, 88);

  // Randomize initial approach trajectory envelope
  const initX = 250 + rng() * 55; // [250, 305] m
  const initY = 565 + rng() * 70; // [565, 635] m
  const initZ = (rng() - 0.5) * 60; // [-30, +30] m
  const initVx = -41 - rng() * 7; // [-48, -41] m/s
  const initVy = -12 - rng() * 6; // [-18, -12] m/s
  const initVz = (rng() - 0.5) * 6; // [-3, +3] m/s

  let lander = createInitialLanderState({
    position: { x: initX, y: initY, z: initZ },
    velocity: { x: initVx, y: initVy, z: initVz },
  });
  let gnc = createInitialGncState(
    { x: 0, z: 0, groundY: terrain.getElevation(0, 0) },
    lander.fuel,
    DEFAULT_LANDER_PARAMS,
    true,
  );

  let nextVisionSimTime = 0;
  const maxSteps = 22000;

  for (let step = 0; step < maxSteps && !lander.landed; step++) {
    const agl = Math.max(
      0,
      lander.position.y - terrain.getElevation(lander.position.x, lander.position.z),
    );

    // Run closed-loop CV sensor + pipeline during hazard scan until safe divert locks
    const inVisionBand = agl <= 255 && agl >= 45;
    if (inVisionBand && lander.time >= nextVisionSimTime) {
      const interval = gnc.divertCount === 0 || gnc.vision.confirmCount > 0 ? 0.35 : 5.0;
      nextVisionSimTime = lander.time + interval;

      const pose = computeNadirCameraPose(lander);
      const grayscale = renderHeadlessNadirGrayscale(
        pose.position,
        pose.quaternion,
        terrain,
        MC_SENSOR_RES,
        MC_SENSOR_RES,
        NADIR_FOV_DEG,
      );
      captureSyntheticLidarPatch(
        pose.position,
        pose.quaternion,
        terrain,
        depthBuf,
        elevBuf,
        true,
        1.0,
        MC_SENSOR_RES,
      );

      const visionOut = analyzeNadirFrame({
        width: MC_SENSOR_RES,
        height: MC_SENSOR_RES,
        fovDeg: NADIR_FOV_DEG,
        simTime: lander.time,
        grayscale,
        depthRange: depthBuf,
        elevationPatch: elevBuf,
        landerPos: lander.position,
        landerVel: lander.velocity,
        landerQuat: lander.quaternion,
        altitude: agl,
        cameraPos: pose.position,
        cameraQuat: pose.quaternion,
        currentTarget: gnc.target,
        originalTarget: gnc.originalTarget,
        deltaVRemaining: computeRemainingDeltaV(lander.fuel),
      });

      gnc = integrateVisionDecision(gnc, lander, visionOut, (x, z) =>
        terrain.getElevation(x, z),
      );
    }

    const stepDt = agl > 265 ? PHYSICS_DT * 3 : agl > 45 ? PHYSICS_DT * 2 : PHYSICS_DT;
    const gncOut = stepGnc(lander, gnc, DEFAULT_LANDER_PARAMS);
    gnc = gncOut.gncState;
    lander = stepPhysics(
      lander,
      gncOut.control,
      stepDt,
      DEFAULT_LANDER_PARAMS,
      { terrain },
    );
  }

  const td = lander.touchdown;
  const verticalSpeedMs = Math.abs(lander.velocity.y);
  const horizontalSpeedMs = Math.hypot(lander.velocity.x, lander.velocity.z);
  const dispersionFromTargetM = Math.hypot(
    lander.position.x - gnc.target.x,
    lander.position.z - gnc.target.z,
  );
  const slopeDeg = td ? td.terrainSlopeDeg : terrain.getSlopeDeg(lander.position.x, lander.position.z);
  const boulderClearanceM = td
    ? td.boulderClearanceM
    : terrain.getNearestBoulderDistance(lander.position.x, lander.position.z);

  let failureReason: string | null = null;
  if (!lander.landed) {
    failureReason = 'Timeout before touchdown';
  } else if (lander.fuel <= 0) {
    failureReason = 'Propellant exhausted';
  } else if (verticalSpeedMs > 2.0) {
    failureReason = `Hard landing |vy|=${verticalSpeedMs.toFixed(2)} m/s`;
  } else if (horizontalSpeedMs > 0.5) {
    failureReason = `Lateral drift ${horizontalSpeedMs.toFixed(2)} m/s`;
  } else if (lander.tiltDeg > 5.0) {
    failureReason = `Excess tilt ${lander.tiltDeg.toFixed(1)} deg`;
  } else if (slopeDeg > 10.0) {
    failureReason = `Steep slope ${slopeDeg.toFixed(1)} deg`;
  } else if (boulderClearanceM < DEFAULT_LANDER_PARAMS.legSpan * 0.5) {
    failureReason = `Boulder hazard clearance ${boulderClearanceM.toFixed(1)} m`;
  } else if (dispersionFromTargetM > 3.0) {
    failureReason = `Target dispersion ${dispersionFromTargetM.toFixed(1)} m`;
  }

  const success = failureReason === null && Boolean(td?.safe);

  return {
    index,
    seed,
    success,
    touchdownX: lander.position.x,
    touchdownZ: lander.position.z,
    targetX: gnc.target.x,
    targetZ: gnc.target.z,
    dispersionFromTargetM,
    verticalSpeedMs,
    horizontalSpeedMs,
    tiltDeg: lander.tiltDeg,
    fuelRemainingKg: lander.fuel,
    slopeDeg,
    boulderClearanceM,
    divertCount: gnc.divertCount,
    flightTimeSec: lander.time,
    failureReason,
  };
}

/**
 * Executes N randomized autonomous TRN descent missions and aggregates Flight Readiness statistics.
 */
export function runMonteCarloSuite(options: MonteCarloOptions = {}): MonteCarloReport {
  const missionCount = options.missionCount ?? 50;
  const baseSeed = options.baseSeed ?? 20261206;
  const startMs = performance.now();

  const depthBuf = new Float32Array(MC_SENSOR_RES * MC_SENSOR_RES);
  const elevBuf = new Float32Array(MC_SENSOR_RES * MC_SENSOR_RES);
  const missions: MonteCarloMissionResult[] = [];

  for (let i = 0; i < missionCount; i++) {
    const seed = (baseSeed + i * 7919) >>> 0;
    const result = runSingleMonteCarloMission(i, seed, depthBuf, elevBuf);
    missions.push(result);
    options.onProgress?.(i + 1, missionCount);
  }

  const durationMs = performance.now() - startMs;
  const successCount = missions.filter((m) => m.success).length;
  const successRatePct = (successCount / Math.max(1, missionCount)) * 100;
  const averageFuelRemainingKg =
    missions.reduce((acc, m) => acc + m.fuelRemainingKg, 0) / Math.max(1, missionCount);
  const meanDispersionM =
    missions.reduce((acc, m) => acc + m.dispersionFromTargetM, 0) / Math.max(1, missionCount);

  return {
    missionCount,
    successCount,
    successRatePct,
    averageFuelRemainingKg,
    p95VerticalSpeedMs: percentile95(missions.map((m) => m.verticalSpeedMs)),
    p95TiltDeg: percentile95(missions.map((m) => m.tiltDeg)),
    meanDispersionM,
    durationMs,
    missions,
  };
}
