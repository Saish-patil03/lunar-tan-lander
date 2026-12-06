import {
  DEFAULT_LANDER_PARAMS,
  DEG_TO_RAD,
  LanderParams,
  LanderState,
  PhysicsControl,
  RAD_TO_DEG,
  Vec3,
  clamp,
  computeRemainingDeltaV,
} from './physics';

export type GncPhase =
  | 'BRAKING'
  | 'HAZARD_DETECTION'
  | 'DIVERT_APPROACH'
  | 'TERMINAL_DESCENT'
  | 'LANDED'
  | 'ABORT';

export interface GncTarget {
  x: number;
  z: number;
  groundY?: number;
}

export interface GncConfig {
  hazardDetectionStartAlt: number;
  hazardDetectionEndAlt: number;
  terminalDescentAlt: number;
  terminalDescentSpeed: number;
  brakingMaxTiltDeg: number;
  hazardScanMaxTiltDeg: number;
  divertMaxTiltDeg: number;
  terminalMaxTiltDeg: number;
  terminalEntryMaxOffsetM: number;
  terminalEntryMaxSpeedMs: number;
  landingDeltaVBufferMs: number;
}

export const DEFAULT_GNC_CONFIG: GncConfig = {
  hazardDetectionStartAlt: 250,
  hazardDetectionEndAlt: 70,
  terminalDescentAlt: 30,
  terminalDescentSpeed: -1.2,
  brakingMaxTiltDeg: 35,
  hazardScanMaxTiltDeg: 16.5, // Strictly below 20 deg camera-friendly limit
  divertMaxTiltDeg: 35,
  terminalMaxTiltDeg: 1.4, // Strictly below 2 deg terminal level limit
  terminalEntryMaxOffsetM: 1.0,
  terminalEntryMaxSpeedMs: 0.35,
  landingDeltaVBufferMs: 12,
};

export interface GncVisionState {
  autonomyEnabled: boolean;
  targetLocked: boolean;
  candidateTarget: { x: number; z: number } | null;
  confirmCount: number;
  requiredConfirmations: number;
  lockAltitudeM: number;
  clusterRadiusM: number;
  lastConfidence: number;
}

export interface GncState {
  phase: GncPhase;
  target: { x: number; z: number; groundY: number };
  originalTarget: { x: number; z: number };
  divertCount: number;
  lastDivertDistance: number;
  deltaVRemaining: number;
  estimatedDeltaVRequired: number;
  divertDeltaVBudget: number;
  divertFeasible: boolean;
  commandedTiltDeg: number;
  commandedThrottle: number;
  vyIntegral: number;
  vision: GncVisionState;
}

export interface VisionTargetDecision {
  safeX: number;
  safeZ: number;
  confidence: number;
  divertTriggered: boolean;
  currentTargetSafe: boolean;
  currentTargetInView?: boolean;
}

export interface GncStepResult {
  control: PhysicsControl;
  gncState: GncState;
}

export function createInitialGncState(
  initialTarget: GncTarget = { x: 0, z: 0, groundY: 0 },
  fuel: number = DEFAULT_LANDER_PARAMS.initialFuel,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
  autonomyEnabled = true,
): GncState {
  const groundY = initialTarget.groundY ?? 0;
  const dvRem = computeRemainingDeltaV(fuel, params);

  return {
    phase: 'BRAKING',
    target: { x: initialTarget.x, z: initialTarget.z, groundY },
    originalTarget: { x: initialTarget.x, z: initialTarget.z },
    divertCount: 0,
    lastDivertDistance: 0,
    deltaVRemaining: dvRem,
    estimatedDeltaVRequired: 80,
    divertDeltaVBudget: Math.max(0, dvRem - 80),
    divertFeasible: true,
    commandedTiltDeg: 0,
    commandedThrottle: 0,
    vyIntegral: 0,
    vision: {
      autonomyEnabled,
      targetLocked: false,
      candidateTarget: null,
      confirmCount: 0,
      requiredConfirmations: 3,
      lockAltitudeM: 45,
      clusterRadiusM: 14,
      lastConfidence: 0,
    },
  };
}

/**
 * Integrates a 5 Hz Vision Worker hazard detection result into the GNC state
 * with 3-frame temporal hysteresis and automatic target lock below 45 m altitude.
 */
export function integrateVisionDecision(
  gncState: GncState,
  lander: LanderState,
  decision: VisionTargetDecision,
  getGroundHeight: (x: number, z: number) => number,
): GncState {
  const agl = Math.max(0, lander.position.y - getGroundHeight(lander.position.x, lander.position.z));
  const shouldLock = gncState.vision.targetLocked || agl <= gncState.vision.lockAltitudeM;

  if (shouldLock) {
    return {
      ...gncState,
      vision: {
        ...gncState.vision,
        targetLocked: true,
        lastConfidence: decision.confidence,
      },
    };
  }

  if (!gncState.vision.autonomyEnabled || lander.landed) {
    return {
      ...gncState,
      vision: {
        ...gncState.vision,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Only allow autonomous retargeting during HAZARD_DETECTION and upper DIVERT_APPROACH
  const activeVisionPhase =
    gncState.phase === 'HAZARD_DETECTION' || gncState.phase === 'DIVERT_APPROACH';
  if (!activeVisionPhase || !decision.divertTriggered || decision.confidence < 30) {
    return {
      ...gncState,
      vision: {
        ...gncState.vision,
        candidateTarget: decision.currentTargetSafe ? null : gncState.vision.candidateTarget,
        confirmCount: decision.currentTargetSafe ? 0 : gncState.vision.confirmCount,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Once a diverted target is confirmed safe (or temporarily outside the FOV while in transit),
  // keep it steady instead of chasing minor score noise across an open plateau
  if (
    gncState.divertCount > 0 &&
    (decision.currentTargetSafe || decision.currentTargetInView === false)
  ) {
    return {
      ...gncState,
      vision: {
        ...gncState.vision,
        candidateTarget: null,
        confirmCount: 0,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Skip tiny tweaks if current target is already safe and candidate is within 8 m
  const shiftFromActive = Math.hypot(
    decision.safeX - gncState.target.x,
    decision.safeZ - gncState.target.z,
  );
  if (decision.currentTargetSafe && shiftFromActive < 8.0) {
    return {
      ...gncState,
      vision: {
        ...gncState.vision,
        candidateTarget: null,
        confirmCount: 0,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Temporal hysteresis: require 3 consecutive frames confirming the same safe cluster
  const prevCand = gncState.vision.candidateTarget;
  const sameCluster =
    prevCand !== null &&
    Math.hypot(decision.safeX - prevCand.x, decision.safeZ - prevCand.z) <=
      gncState.vision.clusterRadiusM;
  const nextConfirmCount = sameCluster ? gncState.vision.confirmCount + 1 : 1;

  const updatedState: GncState = {
    ...gncState,
    vision: {
      ...gncState.vision,
      candidateTarget: { x: decision.safeX, z: decision.safeZ },
      confirmCount: nextConfirmCount,
      lastConfidence: decision.confidence,
    },
  };

  if (nextConfirmCount >= gncState.vision.requiredConfirmations) {
    const retargeted = retargetLandingZone(updatedState, {
      x: decision.safeX,
      z: decision.safeZ,
      groundY: getGroundHeight(decision.safeX, decision.safeZ),
    });
    return {
      ...retargeted,
      vision: {
        ...retargeted.vision,
        candidateTarget: null,
        confirmCount: 0,
      },
    };
  }

  return updatedState;
}

/**
 * Accepts retargeted landing coordinates (typically from vision during HAZARD_DETECTION).
 */
export function retargetLandingZone(
  gncState: GncState,
  newTarget: GncTarget,
): GncState {
  const dx = newTarget.x - gncState.target.x;
  const dz = newTarget.z - gncState.target.z;
  const shiftDist = Math.hypot(dx, dz);

  return {
    ...gncState,
    target: {
      x: newTarget.x,
      z: newTarget.z,
      groundY: newTarget.groundY ?? gncState.target.groundY,
    },
    divertCount: shiftDist > 0.25 ? gncState.divertCount + 1 : gncState.divertCount,
    lastDivertDistance: shiftDist > 0.25 ? shiftDist : gncState.lastDivertDistance,
  };
}

function computeStoppingVelocity2D(
  ex: number,
  ez: number,
  nomDecel: number,
  maxSpeed: number,
  linearRadius: number,
): { vxDes: number; vzDes: number } {
  const dist = Math.hypot(ex, ez);
  if (dist < 1e-6) {
    return { vxDes: 0, vzDes: 0 };
  }

  let speedDes: number;
  if (dist <= linearRadius) {
    const kp = Math.sqrt((2 * nomDecel) / Math.max(0.5, linearRadius));
    speedDes = kp * dist;
  } else {
    speedDes = Math.sqrt(2 * nomDecel * dist);
  }
  speedDes = Math.min(maxSpeed, speedDes);

  const scale = speedDes / dist;
  return { vxDes: ex * scale, vzDes: ez * scale };
}

function resolveDesiredControlFromAccel(
  axCmd: number,
  ayCmd: number,
  azCmd: number,
  mass: number,
  maxTiltDeg: number,
  params: LanderParams,
): { control: PhysicsControl; tiltDeg: number; throttle: number } {
  const minAccel = (params.minThrottle * params.maxThrust) / mass;
  const rawSpecificFy = Math.max(0.25, ayCmd + params.lunarGravity);
  const rawHoriz = Math.hypot(axCmd, azCmd);

  // When engine hits minThrottle floor, orient tilt against achievable total thrust (minAccel)
  // rather than tiny rawSpecificFy so lateral acceleration isn't amplified 3x into 35-deg oscillation
  const minTiltCos = Math.cos(clamp(maxTiltDeg, 0, params.maxTiltCommandDeg) * DEG_TO_RAD);
  const horizCapForMin = minAccel * Math.sin(clamp(maxTiltDeg, 0, params.maxTiltCommandDeg) * DEG_TO_RAD);
  const cappedForMin = Math.min(rawHoriz, horizCapForMin);
  const minVerticalFloor = Math.sqrt(Math.max(0.04, minAccel * minAccel - cappedForMin * cappedForMin));
  const specificFy = Math.max(rawSpecificFy, Math.min(minAccel * minTiltCos, minVerticalFloor));

  const maxTiltRad = clamp(maxTiltDeg, 0, params.maxTiltCommandDeg) * DEG_TO_RAD;
  const maxHorizRatio = Math.tan(maxTiltRad);

  const maxHorizSpecific = specificFy * maxHorizRatio;

  let fx = axCmd;
  let fz = azCmd;
  if (rawHoriz > maxHorizSpecific && rawHoriz > 1e-9) {
    const scale = maxHorizSpecific / rawHoriz;
    fx *= scale;
    fz *= scale;
  }

  const totalSpecific = Math.hypot(fx, specificFy, fz);
  const desiredUp: Vec3 = {
    x: fx / totalSpecific,
    y: specificFy / totalSpecific,
    z: fz / totalSpecific,
  };

  const desiredThrust = mass * totalSpecific;
  const rawThrottle = desiredThrust / params.maxThrust;
  const throttle = clamp(rawThrottle, params.minThrottle, 1);
  const tiltDeg = Math.atan2(Math.hypot(fx, fz), specificFy) * RAD_TO_DEG;

  return {
    control: {
      throttle,
      desiredUp,
      desiredYaw: 0,
      engineCutoff: false,
    },
    tiltDeg,
    throttle,
  };
}

/**
 * Computes one autonomous GNC update for the current lander state.
 */
export function stepGnc(
  lander: LanderState,
  prevGnc: GncState,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
  config: GncConfig = DEFAULT_GNC_CONFIG,
): GncStepResult {
  const dvRemaining = computeRemainingDeltaV(lander.fuel, params);

  if (lander.landed) {
    return {
      control: {
        throttle: 0,
        desiredUp: { x: 0, y: 1, z: 0 },
        desiredYaw: 0,
        engineCutoff: true,
      },
      gncState: {
        ...prevGnc,
        phase: 'LANDED',
        deltaVRemaining: dvRemaining,
        estimatedDeltaVRequired: 0,
        commandedTiltDeg: 0,
        commandedThrottle: 0,
      },
    };
  }

  if (lander.fuel <= 0 || lander.aborted) {
    return {
      control: {
        throttle: 0,
        desiredUp: { x: 0, y: 1, z: 0 },
        desiredYaw: 0,
        engineCutoff: true,
      },
      gncState: {
        ...prevGnc,
        phase: 'ABORT',
        deltaVRemaining: dvRemaining,
        divertFeasible: false,
        commandedTiltDeg: 0,
        commandedThrottle: 0,
      },
    };
  }

  const alt = lander.position.y - prevGnc.target.groundY;
  const ex = prevGnc.target.x - lander.position.x;
  const ez = prevGnc.target.z - lander.position.z;
  const horizDist = Math.hypot(ex, ez);
  const horizSpeed = Math.hypot(lander.velocity.x, lander.velocity.z);

  // Estimate delta-V budget required for remaining descent
  const estDescentTime =
    alt > config.terminalDescentAlt
      ? (alt - config.terminalDescentAlt) / Math.max(2.0, Math.abs(lander.velocity.y)) +
        config.terminalDescentAlt / Math.abs(config.terminalDescentSpeed)
      : alt / Math.abs(config.terminalDescentSpeed);
  const verticalLandingReserve =
    params.lunarGravity * estDescentTime +
    Math.max(0, -lander.velocity.y - Math.abs(config.terminalDescentSpeed)) +
    config.landingDeltaVBufferMs;
  const divertDeltaVBudget = Math.max(0, dvRemaining - verticalLandingReserve);
  const divertFeasible = dvRemaining >= verticalLandingReserve + horizSpeed;

  // Phase state machine transitions (monotonic forward progression)
  let phase: GncPhase = prevGnc.phase;

  if (phase === 'BRAKING') {
    if (alt <= config.hazardDetectionStartAlt && horizSpeed < 10 && horizDist < 30) {
      phase = 'HAZARD_DETECTION';
    } else if (alt <= config.hazardDetectionStartAlt - 40) {
      // Fallback transition if approaching detection corridor steeply
      phase = 'HAZARD_DETECTION';
    }
  }

  if (phase === 'HAZARD_DETECTION') {
    if (alt <= config.hazardDetectionEndAlt) {
      phase = 'DIVERT_APPROACH';
    }
  }

  if (phase === 'DIVERT_APPROACH') {
    const readyForTerminal =
      horizDist <= config.terminalEntryMaxOffsetM &&
      horizSpeed <= config.terminalEntryMaxSpeedMs;
    if (alt <= config.terminalDescentAlt && (readyForTerminal || alt <= 22)) {
      phase = 'TERMINAL_DESCENT';
    }
  }

  let axCmd = 0;
  let ayCmd = 0;
  let azCmd = 0;
  let maxTiltDeg = params.maxTiltCommandDeg;

  let vyIntegral = prevGnc.vyIntegral;

  if (phase === 'BRAKING') {
    maxTiltDeg = config.brakingMaxTiltDeg;

    // Conservative braking stopping law so horizontal capture occurs smoothly without oscillation
    const { vxDes, vzDes } = computeStoppingVelocity2D(ex, ez, 0.45, 46, 16);
    const dvx = vxDes - lander.velocity.x;
    const dvz = vzDes - lander.velocity.z;
    const horizVelErr = Math.hypot(dvx, dvz);

    axCmd = 0.85 * dvx;
    azCmd = 0.85 * dvz;

    // Base descent rate schedule from 600m down to 250m
    const altAboveScan = Math.max(0, alt - config.hazardDetectionStartAlt);
    let vyDes = -7.0 - 0.015 * altAboveScan;

    // During initial high-speed horizontal braking, allow high thrust while horizontal velocity
    // error is large so vx=-45 m/s bleeds quickly without large downrange overshoot
    if (horizVelErr > 8.0 && alt > 380) {
      const loftCap = alt > 595 ? clamp((612 - alt) * 0.6, -2, 12) : 12.0;
      vyDes = Math.min(loftCap, vyDes + clamp((horizVelErr - 8.0) * 1.4, 0, 26));
    } else if (alt < 290) {
      // Gentle descent rate near Phase 2 entry so attitude settles near vertical before 250m
      vyDes = Math.max(vyDes, -6.5);
    }

    ayCmd = 1.35 * (vyDes - lander.velocity.y);
  } else if (phase === 'HAZARD_DETECTION') {
    // Maintain camera-friendly tilt (< 20 deg) across 250m -> 70m while scanning & retargeting
    maxTiltDeg = config.hazardScanMaxTiltDeg;

    // Smooth critically-damped horizontal capture well within 16.5 deg tilt authority (0.48 m/s^2)
    const { vxDes, vzDes } = computeStoppingVelocity2D(ex, ez, 0.22, 6.0, 8.0);
    axCmd = 0.72 * (vxDes - lander.velocity.x);
    azCmd = 0.72 * (vzDes - lander.velocity.z);

    const span = Math.max(1, config.hazardDetectionStartAlt - config.hazardDetectionEndAlt);
    const frac = clamp((alt - config.hazardDetectionEndAlt) / span, 0, 1);
    let vyDes = -4.0 - 2.5 * frac;

    // If a mid-flight divert updated target during scan, moderate descent rate gently
    // so translation progresses smoothly within the <20 deg camera limit
    if (horizDist > 6) {
      vyDes = Math.max(vyDes, -3.2);
    }

    ayCmd = 1.6 * (vyDes - lander.velocity.y);
  } else if (phase === 'DIVERT_APPROACH') {
    // Taper tilt near terminal entry when close so the lander glides smoothly over the pad without limit cycling
    maxTiltDeg =
      alt < 42 && horizDist < 14
        ? Math.min(config.divertMaxTiltDeg, 12.0)
        : config.divertMaxTiltDeg;

    // Respect remaining delta-V budget when sizing horizontal divert cruise speed
    const budgetSpeedCap = clamp(0.42 * divertDeltaVBudget, 1.5, 9.0);
    const { vxDes, vzDes } = computeStoppingVelocity2D(
      ex,
      ez,
      0.32,
      budgetSpeedCap,
      6.0,
    );
    axCmd = 0.85 * (vxDes - lander.velocity.x);
    azCmd = 0.85 * (vzDes - lander.velocity.z);

    const span = Math.max(1, config.hazardDetectionEndAlt - config.terminalDescentAlt);
    const frac = clamp((alt - config.terminalDescentAlt) / span, 0, 1);
    let vyDes = -1.4 - 2.6 * frac;

    // Gently hold above 30m until lateral capture completes without bouncing upward violently
    if (alt < 40 && (horizDist > config.terminalEntryMaxOffsetM || horizSpeed > config.terminalEntryMaxSpeedMs)) {
      const holdAltTarget = config.terminalDescentAlt + 2.0;
      const holdErr = holdAltTarget - alt;
      const safeSink = alt <= holdAltTarget ? clamp(holdErr * 0.25, -0.25, 0.25) : -0.6;
      vyDes = Math.max(vyDes, safeSink);
    }

    ayCmd = 1.65 * (vyDes - lander.velocity.y);
  } else {
    // TERMINAL_DESCENT (< 30 m): level attitude (< 2 deg), kill horizontal velocity, descend at -1.2 m/s
    maxTiltDeg = config.terminalMaxTiltDeg;

    const { vxDes, vzDes } = computeStoppingVelocity2D(ex, ez, 0.025, 0.5, 2.0);
    axCmd = 0.9 * (vxDes - lander.velocity.x);
    azCmd = 0.9 * (vzDes - lander.velocity.z);

    const vyDes = config.terminalDescentSpeed;
    const vyErr = vyDes - lander.velocity.y;
    // Adaptive integral trim compensates smoothly for 20% engine thrust loss faults
    vyIntegral = clamp(vyIntegral + vyErr * 0.018, -0.6, 1.2);
    ayCmd = 2.2 * vyErr + 1.4 * vyIntegral;
  }

  const resolved = resolveDesiredControlFromAccel(
    axCmd,
    ayCmd,
    azCmd,
    lander.mass,
    maxTiltDeg,
    params,
  );

  const targetLocked =
    prevGnc.vision.targetLocked || alt <= prevGnc.vision.lockAltitudeM;

  return {
    control: resolved.control,
    gncState: {
      ...prevGnc,
      phase,
      deltaVRemaining: dvRemaining,
      estimatedDeltaVRequired: verticalLandingReserve + horizSpeed,
      divertDeltaVBudget,
      divertFeasible,
      commandedTiltDeg: resolved.tiltDeg,
      commandedThrottle: resolved.throttle,
      vyIntegral,
      vision: {
        ...prevGnc.vision,
        targetLocked,
      },
    },
  };
}
