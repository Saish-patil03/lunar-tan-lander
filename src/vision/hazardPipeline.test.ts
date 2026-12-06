import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANDER_PARAMS,
  PHYSICS_DT,
  computeRemainingDeltaV,
  createInitialLanderState,
  stepPhysics,
} from '../sim/physics';
import {
  createInitialGncState,
  integrateVisionDecision,
  stepGnc,
} from '../sim/gnc';
import { generateLunarTerrain } from '../sim/terrain';
import {
  NADIR_FOV_DEG,
  NADIR_RES,
  captureSyntheticLidarPatch,
  computeNadirCameraPose,
} from '../sim/nadirCamera';
import {
  analyzeNadirFrame,
  renderHeadlessNadirGrayscale,
} from './hazardPipeline';

function runClosedLoopVisionFlight(autonomyEnabled: boolean) {
  const terrain = generateLunarTerrain();
  let lander = createInitialLanderState({
    position: { x: 280, y: 600, z: 0 },
    velocity: { x: -45, y: -15, z: 0 },
  });
  let gnc = createInitialGncState(
    { x: 0, z: 0, groundY: terrain.getElevation(0, 0) },
    lander.fuel,
    DEFAULT_LANDER_PARAMS,
    autonomyEnabled,
  );

  const depthRange = new Float32Array(NADIR_RES * NADIR_RES);
  const elevationPatch = new Float32Array(NADIR_RES * NADIR_RES);

  let nextVisionSimTime = 0; // 5 Hz = every 0.20s
  let visionFramesProcessed = 0;
  let divertConfidence = 0;
  let lastConfidence = 0;
  let sawDivertDecision = false;
  let safePixelsAtDivert = 0;

  const maxSteps = 22000;
  for (let i = 0; i < maxSteps && !lander.landed; i++) {
    const aglNow = Math.max(
      0,
      lander.position.y - terrain.getElevation(lander.position.x, lander.position.z),
    );
    const visionInterval = aglNow <= 265 && aglNow >= 30 ? 0.2 : 1.0;
    if (lander.time >= nextVisionSimTime) {
      nextVisionSimTime = lander.time + visionInterval;
      const pose = computeNadirCameraPose(lander);
      const grayscale = renderHeadlessNadirGrayscale(
        pose.position,
        pose.quaternion,
        terrain,
        NADIR_RES,
        NADIR_RES,
        NADIR_FOV_DEG,
      );
      captureSyntheticLidarPatch(
        pose.position,
        pose.quaternion,
        terrain,
        depthRange,
        elevationPatch,
        true,
      );

      const agl = Math.max(0, lander.position.y - terrain.getElevation(lander.position.x, lander.position.z));
      const visionOut = analyzeNadirFrame({
        width: NADIR_RES,
        height: NADIR_RES,
        fovDeg: NADIR_FOV_DEG,
        simTime: lander.time,
        grayscale,
        depthRange,
        elevationPatch,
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

      visionFramesProcessed++;
      if (agl >= 5) {
        lastConfidence = visionOut.confidence;
      }
      if (visionOut.divertTriggered) {
        sawDivertDecision = true;
        divertConfidence = Math.max(divertConfidence, visionOut.confidence);
        safePixelsAtDivert = visionOut.safePixelCount;
      }

      gnc = integrateVisionDecision(gnc, lander, visionOut, (x, z) =>
        terrain.getElevation(x, z),
      );
    }

    const gncStep = stepGnc(lander, gnc, DEFAULT_LANDER_PARAMS);
    gnc = gncStep.gncState;
    lander = stepPhysics(
      lander,
      gncStep.control,
      PHYSICS_DT,
      DEFAULT_LANDER_PARAMS,
      { terrain },
    );
  }

  gnc = stepGnc(lander, gnc, DEFAULT_LANDER_PARAMS).gncState;

  return {
    lander,
    gnc,
    terrain,
    visionFramesProcessed,
    divertConfidence,
    lastConfidence,
    sawDivertDecision,
    safePixelsAtDivert,
  };
}

describe('Autonomous TRN Computer Vision Pipeline & Closed-Loop Autonomy', () => {
  it('segments hazards, applies footprint erosion, and selects a safe flat site over (0, 0) trap', () => {
    const terrain = generateLunarTerrain();
    const lander = createInitialLanderState({
      position: { x: 0, y: 160, z: 0 },
      velocity: { x: 0, y: -4, z: 0 },
    });
    const pose = computeNadirCameraPose(lander);
    const grayscale = renderHeadlessNadirGrayscale(
      pose.position,
      pose.quaternion,
      terrain,
    );
    const depthRange = new Float32Array(NADIR_RES * NADIR_RES);
    const elevationPatch = new Float32Array(NADIR_RES * NADIR_RES);
    captureSyntheticLidarPatch(
      pose.position,
      pose.quaternion,
      terrain,
      depthRange,
      elevationPatch,
      false,
    );

    const out = analyzeNadirFrame({
      width: NADIR_RES,
      height: NADIR_RES,
      fovDeg: NADIR_FOV_DEG,
      simTime: 10,
      grayscale,
      depthRange,
      elevationPatch,
      landerPos: lander.position,
      landerVel: lander.velocity,
      landerQuat: lander.quaternion,
      altitude: 160 - terrain.getElevation(0, 0),
      cameraPos: pose.position,
      cameraQuat: pose.quaternion,
      currentTarget: { x: 0, z: 0 },
      originalTarget: { x: 0, z: 0 },
      deltaVRemaining: 450,
    });

    expect(out.costmapRgba.length).toBe(NADIR_RES * NADIR_RES * 4);
    expect(out.hazardPixelCount).toBeGreaterThan(200);
    expect(out.safePixelCount).toBeGreaterThan(40);
    expect(out.currentTargetSafe).toBe(false);
    expect(out.divertTriggered).toBe(true);
    expect(out.confidence).toBeGreaterThan(50);

    // Selected site must genuinely sit on safe flat terrain away from boulders
    expect(terrain.getSlopeDeg(out.safeX, out.safeZ)).toBeLessThan(8);
    expect(terrain.getNearestBoulderDistance(out.safeX, out.safeZ)).toBeGreaterThanOrEqual(8);
  });

  it('enforces 3-frame temporal hysteresis and locks target below 45 m altitude', () => {
    const terrain = generateLunarTerrain();
    const landerHigh = createInitialLanderState({
      position: { x: 0, y: 150, z: 0 },
      velocity: { x: 0, y: -4, z: 0 },
    });
    let gnc = createInitialGncState({ x: 0, z: 0, groundY: 0 }, 240);
    // Advance GNC into HAZARD_DETECTION
    gnc = stepGnc(landerHigh, gnc).gncState;
    expect(gnc.phase).toBe('HAZARD_DETECTION');

    const decision = {
      safeX: 0,
      safeZ: 45,
      confidence: 88,
      divertTriggered: true,
      currentTargetSafe: false,
    };

    // Frame 1 & 2: confirmCount increments, target must NOT divert yet
    gnc = integrateVisionDecision(gnc, landerHigh, decision, (x, z) =>
      terrain.getElevation(x, z),
    );
    expect(gnc.vision.confirmCount).toBe(1);
    expect(gnc.divertCount).toBe(0);

    gnc = integrateVisionDecision(gnc, landerHigh, decision, (x, z) =>
      terrain.getElevation(x, z),
    );
    expect(gnc.vision.confirmCount).toBe(2);
    expect(gnc.divertCount).toBe(0);

    // Frame 3: confirms 3 consecutive frames -> commits divert
    gnc = integrateVisionDecision(gnc, landerHigh, decision, (x, z) =>
      terrain.getElevation(x, z),
    );
    expect(gnc.divertCount).toBe(1);
    expect(gnc.target.x).toBe(0);
    expect(gnc.target.z).toBe(45);

    // Below 45 m altitude: target locks and ignores subsequent divert attempts
    const landerLow = createInitialLanderState({
      position: { x: 0, y: terrain.getElevation(0, 45) + 42, z: 45 },
      velocity: { x: 0, y: -2, z: 0 },
    });
    for (let f = 0; f < 4; f++) {
      gnc = integrateVisionDecision(
        gnc,
        landerLow,
        {
          safeX: -46,
          safeZ: -32,
          confidence: 95,
          divertTriggered: true,
          currentTargetSafe: false,
        },
        (x, z) => terrain.getElevation(x, z),
      );
    }
    expect(gnc.vision.targetLocked).toBe(true);
    expect(gnc.target.x).toBe(0);
    expect(gnc.target.z).toBe(45);
  });

  it('TRN Enabled: autonomously detects hazards at (0,0), diverts, and lands safely', () => {
    const run = runClosedLoopVisionFlight(true);
    const { lander, gnc } = run;

    expect(lander.landed).toBe(true);
    expect(run.visionFramesProcessed).toBeGreaterThan(20);
    expect(run.sawDivertDecision).toBe(true);
    expect(run.divertConfidence).toBeGreaterThan(50);
    expect(run.lastConfidence).toBeGreaterThan(30);
    expect(gnc.divertCount).toBeGreaterThanOrEqual(1);
    expect(gnc.vision.targetLocked).toBe(true);

    // Must have diverted away from (0, 0) hazard zone
    const divertFromOrigin = Math.hypot(lander.position.x, lander.position.z);
    expect(divertFromOrigin).toBeGreaterThan(15);

    // Must achieve safe landing tolerances on true 3D terrain
    const horizSpeed = Math.hypot(lander.velocity.x, lander.velocity.z);
    expect(lander.touchdown?.safe).toBe(true);
    expect(lander.touchdown?.terrainSlopeDeg).toBeLessThan(8);
    expect(lander.touchdown?.boulderClearanceM).toBeGreaterThanOrEqual(8);
    expect(Math.abs(lander.velocity.y)).toBeLessThanOrEqual(2.0);
    expect(horizSpeed).toBeLessThanOrEqual(0.5);
    expect(lander.tiltDeg).toBeLessThanOrEqual(5.0);
    expect(lander.fuel).toBeGreaterThan(0);
  });

  it('TRN Disabled (Blind Landing): descends into (0, 0) boulders/crater and fails safety check', () => {
    const run = runClosedLoopVisionFlight(false);
    const { lander, gnc } = run;

    expect(lander.landed).toBe(true);
    expect(gnc.divertCount).toBe(0);
    expect(Math.hypot(lander.position.x, lander.position.z)).toBeLessThan(3.0);

    // Blind landing onto (0, 0) hits the steep crater/boulder trap
    expect(lander.touchdown?.safe).toBe(false);
    expect(
      (lander.touchdown?.terrainSlopeDeg ?? 0) > 10 ||
        (lander.touchdown?.boulderClearanceM ?? Infinity) < 2.1,
    ).toBe(true);
  });
});
