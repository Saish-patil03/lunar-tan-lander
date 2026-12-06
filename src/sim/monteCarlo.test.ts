import { describe, expect, it } from 'vitest';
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
  retargetLandingZone,
  stepGnc,
} from './gnc';
import { generateLunarTerrain, injectBoulderAt } from './terrain';
import {
  NADIR_FOV_DEG,
  NADIR_RES,
  captureSyntheticLidarPatch,
  computeNadirCameraPose,
} from './nadirCamera';
import {
  analyzeNadirFrame,
  renderHeadlessNadirGrayscale,
} from '../vision/hazardPipeline';
import { runMonteCarloSuite } from './monteCarlo';

describe('Monte Carlo Verification & Off-Nominal Fault Injection', () => {
  it('runs 50 randomized closed-loop missions in under 3 seconds with Flight Readiness metrics', () => {
    const report = runMonteCarloSuite({ missionCount: 50, baseSeed: 20261206 });

    expect(report.missionCount).toBe(50);
    expect(report.durationMs).toBeLessThan(3000);
    expect(report.successRatePct).toBeGreaterThanOrEqual(90);
    expect(report.averageFuelRemainingKg).toBeGreaterThan(80);
    expect(report.p95VerticalSpeedMs).toBeLessThanOrEqual(2.0);
    expect(report.p95TiltDeg).toBeLessThanOrEqual(5.0);
  });

  it('survives 20% Engine Thrust Loss fault with adaptive terminal descent control', () => {
    const terrain = generateLunarTerrain();
    let lander = createInitialLanderState({
      position: { x: 280, y: 600, z: 0 },
      velocity: { x: -45, y: -15, z: 0 },
    });
    let gnc = createInitialGncState(
      { x: 0, z: 45, groundY: terrain.getElevation(0, 45) },
      lander.fuel,
    );

    for (let i = 0; i < 22000 && !lander.landed; i++) {
      const out = stepGnc(lander, gnc);
      gnc = out.gncState;
      lander = stepPhysics(lander, out.control, PHYSICS_DT, DEFAULT_LANDER_PARAMS, {
        terrain,
        thrustMultiplier: 0.8, // 20% engine thrust loss fault
      });
    }

    expect(lander.landed).toBe(true);
    expect(lander.touchdown?.safe).toBe(true);
    expect(Math.abs(lander.velocity.y)).toBeLessThanOrEqual(2.0);
    expect(Math.hypot(lander.velocity.x, lander.velocity.z)).toBeLessThanOrEqual(0.5);
    expect(lander.tiltDeg).toBeLessThanOrEqual(5.0);
    expect(lander.fuel).toBeGreaterThan(0);
  });

  it('detects Surprise Boulder spawned mid-flight at target and re-diverts safely under high sensor noise', () => {
    let terrain = generateLunarTerrain();
    let lander = createInitialLanderState({
      position: { x: 0, y: 180, z: 45 },
      velocity: { x: 0, y: -4, z: 0 },
    });
    let gnc = createInitialGncState(
      { x: 0, z: 45, groundY: terrain.getElevation(0, 45) },
      220,
      DEFAULT_LANDER_PARAMS,
      true,
    );
    // Advance into HAZARD_DETECTION and record initial target commit
    gnc = retargetLandingZone(gnc, {
      x: 0,
      z: 45,
      groundY: terrain.getElevation(0, 45),
    });

    const depthBuf = new Float32Array(NADIR_RES * NADIR_RES);
    const elevBuf = new Float32Array(NADIR_RES * NADIR_RES);
    let boulderInjected = false;
    let nextVision = 0;

    for (let i = 0; i < 12000 && !lander.landed; i++) {
      const agl = Math.max(0, lander.position.y - terrain.getElevation(lander.position.x, lander.position.z));

      // Inject surprise 3.8 m boulder directly onto active landing target (0, 45) at 130 m AGL
      if (!boulderInjected && agl <= 130) {
        terrain = injectBoulderAt(terrain, 0, 45, 3.8);
        boulderInjected = true;
        expect(terrain.getNearestBoulderDistance(0, 45)).toBe(0);
      }

      if (agl >= 45 && lander.time >= nextVision) {
        nextVision = lander.time + 0.2;
        const pose = computeNadirCameraPose(lander);
        const gray = renderHeadlessNadirGrayscale(pose.position, pose.quaternion, terrain);
        captureSyntheticLidarPatch(
          pose.position,
          pose.quaternion,
          terrain,
          depthBuf,
          elevBuf,
          true,
          4.5, // High sensor noise stress test
        );
        const out = analyzeNadirFrame({
          width: NADIR_RES,
          height: NADIR_RES,
          fovDeg: NADIR_FOV_DEG,
          simTime: lander.time,
          grayscale: gray,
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
        gnc = integrateVisionDecision(gnc, lander, out, (x, z) =>
          terrain.getElevation(x, z),
        );
      }

      const step = stepGnc(lander, gnc);
      gnc = step.gncState;
      lander = stepPhysics(lander, step.control, PHYSICS_DT, DEFAULT_LANDER_PARAMS, {
        terrain,
      });
    }

    expect(boulderInjected).toBe(true);
    expect(lander.landed).toBe(true);
    // Lander must have re-diverted away from the surprise boulder at (0, 45)
    expect(Math.hypot(lander.position.x - 0, lander.position.z - 45)).toBeGreaterThan(5.0);
    expect(lander.touchdown?.safe).toBe(true);
  });
});
