import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANDER_PARAMS,
  LUNAR_GRAVITY,
  PHYSICS_DT,
  RAD_TO_DEG,
  createInitialLanderState,
  stepPhysics,
} from './physics';
import {
  GncPhase,
  createInitialGncState,
  retargetLandingZone,
  stepGnc,
} from './gnc';

interface SimRunMetrics {
  finalState: ReturnType<typeof createInitialLanderState>;
  finalGnc: ReturnType<typeof createInitialGncState>;
  phasesSeen: Set<GncPhase>;
  maxHazardDetectionTiltDeg: number;
  maxTerminalTiltDeg: number;
  terminalEndHorizontalSpeed: number;
  terminalEndVy: number;
  divertTriggered: boolean;
  maxAltitude: number;
}

function runHeadlessDescent(divertTarget?: { x: number; z: number }): SimRunMetrics {
  let state = createInitialLanderState({
    position: { x: 280, y: 600, z: 0 },
    velocity: { x: -45, y: -15, z: 0 },
  });
  let gnc = createInitialGncState({ x: 0, z: 0, groundY: 0 }, state.fuel);

  const phasesSeen = new Set<GncPhase>([gnc.phase]);
  let divertTriggered = false;
  let maxHazardDetectionTiltDeg = 0;
  let maxTerminalTiltDeg = 0;
  let terminalEndHorizontalSpeed = 0;
  let terminalEndVy = 0;
  let maxAltitude = state.position.y;

  const maxSteps = 20000; // 200 seconds at dt = 0.01s
  for (let step = 0; step < maxSteps && !state.landed; step++) {
    if (divertTarget && !divertTriggered && state.position.y <= 150) {
      gnc = retargetLandingZone(gnc, {
        x: divertTarget.x,
        z: divertTarget.z,
        groundY: 0,
      });
      divertTriggered = true;
    }

    const { control, gncState } = stepGnc(state, gnc);
    gnc = gncState;
    phasesSeen.add(gnc.phase);

    if (gnc.phase === 'HAZARD_DETECTION') {
      maxHazardDetectionTiltDeg = Math.max(maxHazardDetectionTiltDeg, state.tiltDeg);
    }
    if (gnc.phase === 'TERMINAL_DESCENT') {
      if (state.position.y < 24) {
        maxTerminalTiltDeg = Math.max(maxTerminalTiltDeg, state.tiltDeg);
      }
      terminalEndHorizontalSpeed = Math.hypot(state.velocity.x, state.velocity.z);
      terminalEndVy = state.velocity.y;
    }

    state = stepPhysics(state, control, PHYSICS_DT, DEFAULT_LANDER_PARAMS, {
      groundHeight: 0,
    });
    maxAltitude = Math.max(maxAltitude, state.position.y);
  }

  // Final GNC tick after touchdown to confirm LANDED state and engine cutoff
  const finalStep = stepGnc(state, gnc);
  gnc = finalStep.gncState;
  phasesSeen.add(gnc.phase);

  return {
    finalState: state,
    finalGnc: gnc,
    phasesSeen,
    maxHazardDetectionTiltDeg,
    maxTerminalTiltDeg,
    terminalEndHorizontalSpeed,
    terminalEndVy,
    divertTriggered,
    maxAltitude,
  };
}

describe('Lunar-TRN RK4 Physics & 4-Phase Autonomous GNC', () => {
  it('completes headless descent from 600 m to 0 m with a mid-flight 45 m lateral divert at 150 m altitude', () => {
    const divertedTarget = { x: 0, z: 45 };
    const result = runHeadlessDescent(divertedTarget);
    const { finalState, finalGnc, phasesSeen } = result;

    expect(result.divertTriggered).toBe(true);
    expect(finalState.landed).toBe(true);
    expect(finalState.position.y).toBe(0);
    expect(finalState.engineOn).toBe(false);
    expect(finalState.thrust).toBe(0);
    expect(finalState.throttle).toBe(0);

    // All 4 active flight phases + LANDED visited
    expect(phasesSeen.has('BRAKING')).toBe(true);
    expect(phasesSeen.has('HAZARD_DETECTION')).toBe(true);
    expect(phasesSeen.has('DIVERT_APPROACH')).toBe(true);
    expect(phasesSeen.has('TERMINAL_DESCENT')).toBe(true);
    expect(phasesSeen.has('LANDED')).toBe(true);

    // Phase-specific attitude & guidance invariants
    expect(result.maxHazardDetectionTiltDeg).toBeLessThan(20);
    expect(result.maxTerminalTiltDeg).toBeLessThan(2.5);
    expect(result.terminalEndHorizontalSpeed).toBeLessThan(0.3);
    expect(result.terminalEndVy).toBeCloseTo(-1.2, 1);

    // Required Step 1 touchdown assertions
    const horizSpeed = Math.hypot(finalState.velocity.x, finalState.velocity.z);
    const distToTarget = Math.hypot(
      finalState.position.x - divertedTarget.x,
      finalState.position.z - divertedTarget.z,
    );

    expect(Math.abs(finalState.velocity.y)).toBeLessThanOrEqual(2.0);
    expect(horizSpeed).toBeLessThanOrEqual(0.5);
    expect(finalState.tiltDeg).toBeLessThanOrEqual(5.0);
    expect(finalState.fuel).toBeGreaterThan(0);
    expect(distToTarget).toBeLessThanOrEqual(3.0);
    expect(finalGnc.deltaVRemaining).toBeGreaterThan(0);
  });

  it('completes headless descent with a diagonal 45 m lateral divert at 150 m altitude', () => {
    const offset = 45 / Math.SQRT2; // 45 m diagonal lateral divert
    const divertedTarget = { x: offset, z: -offset };
    const result = runHeadlessDescent(divertedTarget);
    const { finalState } = result;

    expect(finalState.landed).toBe(true);
    const horizSpeed = Math.hypot(finalState.velocity.x, finalState.velocity.z);
    const distToTarget = Math.hypot(
      finalState.position.x - divertedTarget.x,
      finalState.position.z - divertedTarget.z,
    );

    expect(Math.abs(finalState.velocity.y)).toBeLessThanOrEqual(2.0);
    expect(horizSpeed).toBeLessThanOrEqual(0.5);
    expect(finalState.tiltDeg).toBeLessThanOrEqual(5.0);
    expect(finalState.fuel).toBeGreaterThan(0);
    expect(distToTarget).toBeLessThanOrEqual(3.0);
  });

  it('satisfies variable mass equation dm/dt = -T / (Isp * g0), minThrottle, and gravity', () => {
    let state = createInitialLanderState({
      position: { x: 0, y: 500, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
    });

    // Command 0 throttle while airborne -> must clamp to minThrottle = 0.20 (1800 N)
    const steps = 100; // 1.00 second
    for (let i = 0; i < steps; i++) {
      state = stepPhysics(
        state,
        {
          throttle: 0,
          desiredUp: { x: 0, y: 1, z: 0 },
          engineCutoff: false,
        },
        PHYSICS_DT,
      );
    }

    const expectedThrust = DEFAULT_LANDER_PARAMS.minThrottle * DEFAULT_LANDER_PARAMS.maxThrust;
    const expectedFuelBurn =
      (expectedThrust * 1.0) / (DEFAULT_LANDER_PARAMS.isp * DEFAULT_LANDER_PARAMS.g0);

    expect(state.thrust).toBeCloseTo(expectedThrust, 6);
    expect(state.throttle).toBeCloseTo(DEFAULT_LANDER_PARAMS.minThrottle, 6);
    expect(DEFAULT_LANDER_PARAMS.initialFuel - state.fuel).toBeCloseTo(expectedFuelBurn, 4);

    // Check vertical acceleration matches T/m - g cleanly via velocity after 1s
    const avgMass = DEFAULT_LANDER_PARAMS.dryMass + DEFAULT_LANDER_PARAMS.initialFuel - expectedFuelBurn * 0.5;
    const expectedVy = (expectedThrust / avgMass - LUNAR_GRAVITY) * 1.0;
    expect(state.velocity.y).toBeCloseTo(expectedVy, 3);
  });

  it('enforces maxGimbalRate <= 25 deg/s and maxTiltCommand <= 35 deg', () => {
    let state = createInitialLanderState({
      position: { x: 0, y: 500, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
    });

    let maxObservedGimbalRateDegPerSec = 0;
    let maxObservedTiltDeg = 0;

    // Command extreme 80 deg tilt -> physics must clamp to <= 35 deg and slew gimbal <= 25 deg/s
    for (let i = 0; i < 400; i++) {
      const prevGimbalX = state.gimbal.x;
      const prevGimbalZ = state.gimbal.z;

      state = stepPhysics(
        state,
        {
          throttle: 0.7,
          desiredUp: { x: Math.sin((80 * Math.PI) / 180), y: Math.cos((80 * Math.PI) / 180), z: 0 },
        },
        PHYSICS_DT,
      );

      const rateX = (Math.abs(state.gimbal.x - prevGimbalX) * RAD_TO_DEG) / PHYSICS_DT;
      const rateZ = (Math.abs(state.gimbal.z - prevGimbalZ) * RAD_TO_DEG) / PHYSICS_DT;
      maxObservedGimbalRateDegPerSec = Math.max(maxObservedGimbalRateDegPerSec, rateX, rateZ);
      maxObservedTiltDeg = Math.max(maxObservedTiltDeg, state.tiltDeg);
    }

    expect(maxObservedGimbalRateDegPerSec).toBeLessThanOrEqual(
      DEFAULT_LANDER_PARAMS.maxGimbalRateDeg + 0.05,
    );
    expect(maxObservedTiltDeg).toBeLessThanOrEqual(DEFAULT_LANDER_PARAMS.maxTiltCommandDeg + 1.5);
  });

  it('completes nominal headless descent without divert and respects touchdown/abort cutoff', () => {
    const result = runHeadlessDescent(undefined);
    const { finalState, finalGnc } = result;

    expect(result.divertTriggered).toBe(false);
    expect(finalState.landed).toBe(true);
    expect(finalState.engineOn).toBe(false);
    expect(finalState.thrust).toBe(0);
    expect(finalGnc.phase).toBe('LANDED');

    const horizSpeed = Math.hypot(finalState.velocity.x, finalState.velocity.z);
    const distToTarget = Math.hypot(finalState.position.x, finalState.position.z);

    expect(Math.abs(finalState.velocity.y)).toBeLessThanOrEqual(2.0);
    expect(horizSpeed).toBeLessThanOrEqual(0.5);
    expect(finalState.tiltDeg).toBeLessThanOrEqual(5.0);
    expect(finalState.fuel).toBeGreaterThan(0);
    expect(distToTarget).toBeLessThanOrEqual(3.0);

    // Verify abort / engineCutoff shuts off thrust completely in flight
    const airborne = createInitialLanderState({
      position: { x: 0, y: 200, z: 0 },
      velocity: { x: 0, y: -5, z: 0 },
    });
    const aborted = stepPhysics(
      airborne,
      { throttle: 0.8, desiredUp: { x: 0, y: 1, z: 0 }, engineCutoff: true },
      PHYSICS_DT,
    );
    expect(aborted.engineOn).toBe(false);
    expect(aborted.thrust).toBe(0);
    expect(aborted.fuel).toBe(airborne.fuel);
  });
});
