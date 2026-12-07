import {
  DEFAULT_LANDER_PARAMS,
  DEG_TO_RAD,
  LanderParams,
  LanderState,
  PhysicsControl,
  RAD_TO_DEG,
  Vec3,
  clamp,
  clampUpVectorToTilt,
  computeRemainingDeltaV,
  eulerYXZToQuat,
  multiplyQuat,
  normalizeQuat,
} from './physics';

export type GncPhase =
  | 'BRAKING'
  | 'HAZARD_DETECTION'
  | 'DIVERT_APPROACH'
  | 'TERMINAL_DESCENT'
  | 'MANUAL'
  | 'ATO'
  | 'LANDED'
  | 'ABORT';

export type GncControlMode = 'auto' | 'manual' | 'ato';

export type TerminalHoverStatus =
  | 'PENDING'
  | 'HOVER_CHECKING'
  | 'RETARGETING'
  | 'VERIFIED'
  | 'INERTIAL_HOLD';

export interface ManualFlightCommand {
  /** Forward/aft pitch command (-35 to +35 deg along -X/+X axis) */
  pitchDeg: number;
  /** Lateral roll command (-35 to +35 deg along -Z/+Z axis) */
  rollDeg: number;
  /** Normalized throttle command (0.20 to 1.0) */
  throttle: number;
}

export interface ReachabilityEnvelope {
  centerX: number;
  centerZ: number;
  semiMajorM: number;
  semiMinorM: number;
  headingRad: number;
  maxReachM: number;
  availDivertDv: number;
  feasible: boolean;
}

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
  controlMode: GncControlMode;
  manualCommand: ManualFlightCommand;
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
  terminalHoverStatus: TerminalHoverStatus;
  terminalHoverStartTime: number | null;
  terminalHoverHazardStreak: number;
  terminalHoverClearanceOk: boolean;
  noSafeSiteStreak: number;
  atoTriggered: boolean;
  atoReason: string | null;
  atoStartTime: number | null;
  atoOrbitAchieved: boolean;
  autoAtoEnabled: boolean;
  atoRecommendedReason: string | null;
  imuDriftErrorDeg: number;
  dustOccluded: boolean;
  reachability: ReachabilityEnvelope;
  vision: GncVisionState;
}

export interface VisionTargetDecision {
  safeX: number;
  safeZ: number;
  confidence: number;
  divertTriggered: boolean;
  currentTargetSafe: boolean;
  currentTargetHazard?: boolean;
  currentTargetInView?: boolean;
  safePixelCount?: number;
  opticalOccluded?: boolean;
}

export interface GncStepOptions {
  imuDriftErrorDeg?: number;
  dustOccluded?: boolean;
}

export interface GncStepResult {
  control: PhysicsControl;
  gncState: GncState;
}

/**
 * Estimates nominal remaining powered-descent duration (seconds) using phase-realistic sink rates
 * so transient horizontal-braking upward lofts (vy ~ 0) never inflate gravity-loss ΔV reserve.
 */
function estimateRemainingDescentSeconds(
  altitudeM: number,
  verticalVelMs: number,
  terminalDescentAlt: number,
  terminalDescentSpeed: number,
): number {
  const alt = Math.max(0, altitudeM);
  const termSpeed = Math.max(0.8, Math.abs(terminalDescentSpeed));
  if (alt <= terminalDescentAlt) {
    return alt / termSpeed;
  }
  const cruiseRate = Math.max(5.5, Math.abs(verticalVelMs));
  return (alt - terminalDescentAlt) / cruiseRate + terminalDescentAlt / termSpeed;
}

/**
 * Computes the physical elliptical divert reachability envelope from remaining propellant,
 * vertical descent ΔV reserve, altitude, and horizontal momentum.
 */
export function computeReachabilityEnvelope(
  landerPos: { x: number; z: number },
  landerVel: Vec3,
  altitude: number,
  deltaVRemaining: number,
  currentTarget: { x: number; z: number },
  params: LanderParams = DEFAULT_LANDER_PARAMS,
): ReachabilityEnvelope {
  const altAgl = Math.max(5, altitude);
  const estTimeRemaining = estimateRemainingDescentSeconds(altAgl, landerVel.y, 30, -1.2);
  const verticalDvReserve =
    params.lunarGravity * estTimeRemaining + Math.max(0, -landerVel.y) + 10;
  const availDivertDv = Math.max(0, deltaVRemaining - verticalDvReserve);
  const baseReachM = Math.max(12, Math.min(140, availDivertDv * 1.8));
  const altReachM =
    altAgl > 250 ? Math.max(baseReachM, altAgl * 1.25) : Math.max(20, altAgl * 0.72);
  const maxReachM = Math.min(baseReachM, altReachM);

  const horizSpeed = Math.hypot(landerVel.x, landerVel.z);
  const headingRad = horizSpeed > 0.4 ? Math.atan2(landerVel.z, landerVel.x) : 0;
  const velStretch = clamp(horizSpeed / 36, 0, 0.35);
  const semiMajorM = maxReachM * (1 + velStretch * 0.55);
  const semiMinorM = maxReachM * (1 - velStretch * 0.25);

  const leadTime = clamp(estTimeRemaining * 0.14, 0, 6);
  const projectedX = landerPos.x + landerVel.x * leadTime;
  const projectedZ = landerPos.z + landerVel.z * leadTime;
  const targetWeight = clamp(1 - horizSpeed / 22, 0.45, 1.0);
  const centerX = currentTarget.x * targetWeight + projectedX * (1 - targetWeight);
  const centerZ = currentTarget.z * targetWeight + projectedZ * (1 - targetWeight);

  return {
    centerX,
    centerZ,
    semiMajorM,
    semiMinorM,
    headingRad,
    maxReachM,
    availDivertDv,
    feasible: deltaVRemaining >= verticalDvReserve + horizSpeed * 0.8,
  };
}

/**
 * Returns normalized squared ellipse distance (<= 1.0 means inside reachable divert footprint).
 */
export function evaluateReachabilityNormalizedSq(
  wx: number,
  wz: number,
  env: ReachabilityEnvelope,
): number {
  const dx = wx - env.centerX;
  const dz = wz - env.centerZ;
  const cos = Math.cos(env.headingRad);
  const sin = Math.sin(env.headingRad);
  const localX = dx * cos + dz * sin;
  const localZ = -dx * sin + dz * cos;
  const rx = Math.max(1, env.semiMajorM);
  const rz = Math.max(1, env.semiMinorM);
  return (localX * localX) / (rx * rx) + (localZ * localZ) / (rz * rz);
}

/**
 * Generates an IMU-drifted state estimate for closed-loop GNC stress testing while leaving
 * ground-truth physics state unmodified. Optical TRN constrains unbounded bias when visible.
 */
export function applyImuDriftMeasurement(
  lander: LanderState,
  faultElapsedSec: number,
  visionAided: boolean,
): { measuredLander: LanderState; biasDeg: number } {
  const ramp = clamp(faultElapsedSec / 8.0, 0, 1);
  const maxBiasDeg = visionAided ? 1.5 : 3.1;
  const oscPitch = 0.85 + 0.15 * Math.sin(faultElapsedSec * 0.75);
  const oscRoll = 0.82 + 0.18 * Math.cos(faultElapsedSec * 0.55);
  const pitchBiasDeg = maxBiasDeg * ramp * oscPitch;
  const rollBiasDeg = maxBiasDeg * 0.65 * ramp * oscRoll;

  const driftQuat = eulerYXZToQuat({
    pitch: pitchBiasDeg * DEG_TO_RAD,
    roll: rollBiasDeg * DEG_TO_RAD,
    yaw: 0,
  });
  const measuredQuat = normalizeQuat(multiplyQuat(lander.quaternion, driftQuat));

  const velDriftMag = (visionAided ? 0.16 : 0.42) * ramp;
  const measuredLander: LanderState = {
    ...lander,
    quaternion: measuredQuat,
    velocity: {
      x: lander.velocity.x + velDriftMag * Math.cos(faultElapsedSec * 0.4),
      y: lander.velocity.y,
      z: lander.velocity.z + velDriftMag * 0.75 * Math.sin(faultElapsedSec * 0.5),
    },
  };

  return {
    measuredLander,
    biasDeg: Math.hypot(pitchBiasDeg, rollBiasDeg),
  };
}

export function createInitialGncState(
  initialTarget: GncTarget = { x: 0, z: 0, groundY: 0 },
  fuel: number = DEFAULT_LANDER_PARAMS.initialFuel,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
  autonomyEnabled = true,
): GncState {
  const groundY = initialTarget.groundY ?? 0;
  const dvRem = computeRemainingDeltaV(fuel, params);
  const reachability = computeReachabilityEnvelope(
    { x: 280, z: 0 },
    { x: -45, y: -15, z: 0 },
    600,
    dvRem,
    initialTarget,
    params,
  );

  return {
    phase: 'BRAKING',
    controlMode: 'auto',
    manualCommand: {
      pitchDeg: 0,
      rollDeg: 0,
      throttle: 0.32,
    },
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
    terminalHoverStatus: 'PENDING',
    terminalHoverStartTime: null,
    terminalHoverHazardStreak: 0,
    terminalHoverClearanceOk: true,
    noSafeSiteStreak: 0,
    atoTriggered: false,
    atoReason: null,
    atoStartTime: null,
    atoOrbitAchieved: false,
    autoAtoEnabled: true,
    atoRecommendedReason: null,
    imuDriftErrorDeg: 0,
    dustOccluded: false,
    reachability,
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
 * Transitions the lander immediately into an automated Abort-to-Orbit (ATO) ascent escape burn.
 */
export function triggerAbortToOrbit(
  gncState: GncState,
  landerTime: number,
  reason = 'MANUAL FLIGHT DIRECTOR ATO',
): GncState {
  if (gncState.phase === 'LANDED' || gncState.phase === 'ABORT') {
    return gncState;
  }
  return {
    ...gncState,
    phase: 'ATO',
    controlMode: 'ato',
    atoTriggered: true,
    atoReason: reason,
    atoStartTime: gncState.atoStartTime ?? landerTime,
    atoRecommendedReason: null,
    terminalHoverStatus: 'INERTIAL_HOLD',
    vision: {
      ...gncState.vision,
      targetLocked: true,
    },
  };
}

/**
 * Switches between closed-loop AUTO guidance and MANUAL attitude/throttle override.
 */
export function setGncControlMode(
  gncState: GncState,
  mode: 'auto' | 'manual',
  lander: LanderState,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
  getGroundHeight?: (x: number, z: number) => number,
): GncState {
  if (gncState.phase === 'LANDED' || gncState.phase === 'ABORT') {
    return gncState;
  }

  if (mode === 'manual') {
    const hoverThrottle = clamp(
      (lander.mass * params.lunarGravity) / params.maxThrust,
      params.minThrottle,
      1,
    );
    return {
      ...gncState,
      phase: 'MANUAL',
      controlMode: 'manual',
      manualCommand: {
        pitchDeg: 0,
        rollDeg: 0,
        throttle: hoverThrottle,
      },
    };
  }

  const agl = getGroundHeight
    ? Math.max(0, lander.position.y - getGroundHeight(lander.position.x, lander.position.z))
    : Math.max(0, lander.position.y - gncState.target.groundY);
  const resumedPhase: GncPhase =
    agl > 250
      ? 'BRAKING'
      : agl > 70
        ? 'HAZARD_DETECTION'
        : agl > 30
          ? 'DIVERT_APPROACH'
          : 'TERMINAL_DESCENT';

  return {
    ...gncState,
    phase: resumedPhase,
    controlMode: 'auto',
    atoTriggered: false,
    atoOrbitAchieved: false,
    atoStartTime: null,
    atoReason: null,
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
  const occluded = Boolean(decision.opticalOccluded);

  if (gncState.controlMode !== 'auto' || lander.landed) {
    return {
      ...gncState,
      dustOccluded: occluded,
      vision: {
        ...gncState.vision,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Plume blowback below 30m degrades optical contrast: hold pre-verified inertial target
  if (occluded) {
    return {
      ...gncState,
      dustOccluded: true,
      terminalHoverStatus:
        gncState.terminalHoverStatus === 'HOVER_CHECKING'
          ? 'INERTIAL_HOLD'
          : gncState.terminalHoverStatus,
      vision: {
        ...gncState.vision,
        targetLocked: true,
        candidateTarget: null,
        confirmCount: 0,
        lastConfidence: decision.confidence,
      },
    };
  }

  // 15 m Terminal Hover Footpad Re-Verification Check (temporary close-range unlock inside <= 20 m)
  // Only triggers hover lateral hop on genuine boulders/steep hazards (>10 deg), avoiding false jitter on safe slopes
  if (
    gncState.vision.autonomyEnabled &&
    gncState.phase === 'TERMINAL_DESCENT' &&
    gncState.terminalHoverStatus === 'HOVER_CHECKING' &&
    agl <= 20
  ) {
    const footpadSafe = !(decision.currentTargetHazard ?? !decision.currentTargetSafe);
    if (footpadSafe) {
      return {
        ...gncState,
        dustOccluded: false,
        terminalHoverHazardStreak: 0,
        terminalHoverClearanceOk: true,
        vision: {
          ...gncState.vision,
          lastConfidence: decision.confidence,
        },
      };
    }

    const nextHazardStreak = gncState.terminalHoverHazardStreak + 1;
    const shiftFromCurrent = Math.hypot(
      decision.safeX - gncState.target.x,
      decision.safeZ - gncState.target.z,
    );

    if (
      nextHazardStreak >= 2 &&
      decision.divertTriggered &&
      decision.confidence >= 40 &&
      shiftFromCurrent <= 24
    ) {
      const retargeted = retargetLandingZone(gncState, {
        x: decision.safeX,
        z: decision.safeZ,
        groundY: getGroundHeight(decision.safeX, decision.safeZ),
      });
      return {
        ...retargeted,
        dustOccluded: false,
        terminalHoverStatus: 'RETARGETING',
        terminalHoverStartTime: lander.time,
        terminalHoverHazardStreak: 0,
        terminalHoverClearanceOk: false,
        vision: {
          ...retargeted.vision,
          targetLocked: true,
          lastConfidence: decision.confidence,
        },
      };
    }

    if (nextHazardStreak >= 4 && (decision.safePixelCount ?? 0) === 0) {
      const reason = '15M HOVER FOOTPAD TRAP — UNRECOVERABLE';
      if (gncState.autoAtoEnabled && agl > 8 && lander.fuel > 15) {
        return triggerAbortToOrbit(
          { ...gncState, dustOccluded: false },
          lander.time,
          reason,
        );
      }
      return {
        ...gncState,
        dustOccluded: false,
        atoRecommendedReason: reason,
        terminalHoverHazardStreak: nextHazardStreak,
        terminalHoverClearanceOk: false,
        vision: { ...gncState.vision, lastConfidence: decision.confidence },
      };
    }

    return {
      ...gncState,
      dustOccluded: false,
      terminalHoverHazardStreak: nextHazardStreak,
      terminalHoverClearanceOk: false,
      vision: { ...gncState.vision, lastConfidence: decision.confidence },
    };
  }

  if (shouldLock) {
    return {
      ...gncState,
      dustOccluded: false,
      vision: {
        ...gncState.vision,
        targetLocked: true,
        lastConfidence: decision.confidence,
      },
    };
  }

  if (!gncState.vision.autonomyEnabled) {
    return {
      ...gncState,
      dustOccluded: false,
      vision: {
        ...gncState.vision,
        lastConfidence: decision.confidence,
      },
    };
  }

  // Track sustained unrecoverable hazard state (0 safe landing pixels across active scan)
  const inScanBand =
    (gncState.phase === 'HAZARD_DETECTION' || gncState.phase === 'DIVERT_APPROACH') &&
    agl <= 130 &&
    agl >= 45;
  const zeroSafePixels = decision.safePixelCount === 0 || decision.confidence === 0;
  const nextNoSafeStreak = inScanBand && zeroSafePixels ? gncState.noSafeSiteStreak + 1 : 0;
  if (nextNoSafeStreak >= 5) {
    const reason = 'UNRECOVERABLE TERRAIN HAZARD — NO SAFE SITE';
    if (gncState.autoAtoEnabled && lander.fuel > 15) {
      return triggerAbortToOrbit({ ...gncState, dustOccluded: false }, lander.time, reason);
    }
    return {
      ...gncState,
      dustOccluded: false,
      noSafeSiteStreak: nextNoSafeStreak,
      atoRecommendedReason: reason,
      vision: { ...gncState.vision, lastConfidence: decision.confidence },
    };
  }

  // Only allow autonomous retargeting during HAZARD_DETECTION and upper DIVERT_APPROACH
  const activeVisionPhase =
    gncState.phase === 'HAZARD_DETECTION' || gncState.phase === 'DIVERT_APPROACH';
  if (!activeVisionPhase || !decision.divertTriggered || decision.confidence < 30) {
    return {
      ...gncState,
      dustOccluded: false,
      noSafeSiteStreak: nextNoSafeStreak,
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
      dustOccluded: false,
      noSafeSiteStreak: 0,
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
      dustOccluded: false,
      noSafeSiteStreak: 0,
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
    dustOccluded: false,
    noSafeSiteStreak: 0,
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
  options?: GncStepOptions,
): GncStepResult {
  const dvRemaining = computeRemainingDeltaV(lander.fuel, params);
  const alt = lander.position.y - prevGnc.target.groundY;
  const reachability = computeReachabilityEnvelope(
    lander.position,
    lander.velocity,
    Math.max(0, alt),
    dvRemaining,
    prevGnc.target,
    params,
  );
  const imuDriftErrorDeg = options?.imuDriftErrorDeg ?? prevGnc.imuDriftErrorDeg;
  const dustOccluded = options?.dustOccluded ?? prevGnc.dustOccluded;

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
        imuDriftErrorDeg,
        dustOccluded,
        reachability,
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
        imuDriftErrorDeg,
        dustOccluded,
        reachability,
      },
    };
  }

  const ex = prevGnc.target.x - lander.position.x;
  const ez = prevGnc.target.z - lander.position.z;
  const horizDist = Math.hypot(ex, ez);
  const horizSpeed = Math.hypot(lander.velocity.x, lander.velocity.z);

  // Estimate delta-V budget required for remaining descent
  const estDescentTime = estimateRemainingDescentSeconds(
    alt,
    lander.velocity.y,
    config.terminalDescentAlt,
    config.terminalDescentSpeed,
  );
  const verticalLandingReserve =
    params.lunarGravity * estDescentTime +
    Math.max(0, -lander.velocity.y - Math.abs(config.terminalDescentSpeed)) +
    config.landingDeltaVBufferMs;
  const divertDeltaVBudget = Math.max(0, dvRemaining - verticalLandingReserve);
  const divertFeasible = dvRemaining >= verticalLandingReserve + horizSpeed;

  // Check Automated Abort-to-Orbit (ATO) ascent escape mode
  if (prevGnc.controlMode === 'ato') {
    const atoStart = prevGnc.atoStartTime ?? lander.time;
    const elapsed = Math.max(0, lander.time - atoStart);
    const escDirX = horizSpeed > 1.5 ? lander.velocity.x / horizSpeed : lander.position.x >= 0 ? -1 : 1;
    const escDirZ = horizSpeed > 1.5 ? lander.velocity.z / horizSpeed : 0;

    let tiltDegCmd = 0;
    if (elapsed >= 4.0 && lander.velocity.y >= 12 && alt >= 85) {
      tiltDegCmd = clamp((lander.velocity.y - 10) * 2.2, 6, params.maxTiltCommandDeg);
    } else if (lander.velocity.y > 4) {
      tiltDegCmd = clamp((lander.velocity.y - 4) * 1.1, 0, 12);
    }
    const tiltRad = tiltDegCmd * DEG_TO_RAD;
    const desiredUp = clampUpVectorToTilt(
      {
        x: Math.sin(tiltRad) * escDirX,
        y: Math.cos(tiltRad),
        z: Math.sin(tiltRad) * escDirZ,
      },
      params.maxTiltCommandDeg,
    );
    const orbitAchieved =
      prevGnc.atoOrbitAchieved || (alt >= 420 && lander.velocity.y >= 15 && horizSpeed >= 32);

    return {
      control: {
        throttle: 1.0,
        desiredUp,
        desiredYaw: 0,
        engineCutoff: false,
      },
      gncState: {
        ...prevGnc,
        phase: 'ATO',
        atoStartTime: atoStart,
        atoOrbitAchieved: orbitAchieved,
        deltaVRemaining: dvRemaining,
        estimatedDeltaVRequired: verticalLandingReserve,
        divertDeltaVBudget,
        divertFeasible: false,
        commandedTiltDeg: tiltDegCmd,
        commandedThrottle: 1.0,
        imuDriftErrorDeg,
        dustOccluded,
        reachability,
      },
    };
  }

  // Manual Override Mode: pilot commands attitude tilt + main engine throttle directly
  if (prevGnc.controlMode === 'manual') {
    const pitchRad = clamp(prevGnc.manualCommand.pitchDeg, -35, 35) * DEG_TO_RAD;
    const rollRad = clamp(prevGnc.manualCommand.rollDeg, -35, 35) * DEG_TO_RAD;
    const desiredUp = clampUpVectorToTilt(
      {
        x: -Math.sin(pitchRad),
        y: Math.max(0.2, Math.cos(pitchRad) * Math.cos(rollRad)),
        z: Math.sin(rollRad),
      },
      params.maxTiltCommandDeg,
    );
    const manualThrottle = clamp(prevGnc.manualCommand.throttle, params.minThrottle, 1);
    const cmdTilt =
      Math.atan2(Math.hypot(desiredUp.x, desiredUp.z), Math.max(1e-4, desiredUp.y)) * RAD_TO_DEG;

    return {
      control: {
        throttle: manualThrottle,
        desiredUp,
        desiredYaw: 0,
        engineCutoff: false,
      },
      gncState: {
        ...prevGnc,
        phase: 'MANUAL',
        deltaVRemaining: dvRemaining,
        estimatedDeltaVRequired: verticalLandingReserve + horizSpeed,
        divertDeltaVBudget,
        divertFeasible,
        commandedTiltDeg: cmdTilt,
        commandedThrottle: manualThrottle,
        imuDriftErrorDeg,
        dustOccluded,
        reachability,
      },
    };
  }

  // Fuel-critical Abort-to-Orbit protection only when genuinely depleted below safe stopping ΔV
  const minStoppingDv =
    horizSpeed * 0.9 +
    Math.max(0, -lander.velocity.y) +
    params.lunarGravity * (Math.max(0, alt) / 7.0 + 10);
  const fuelCritical =
    alt > 24 && lander.fuel > 5 && lander.fuel < 75 && dvRemaining < minStoppingDv;
  if (fuelCritical) {
    const reason = 'FUEL CRITICAL — AUTO ATO ESCAPE BURN';
    if (prevGnc.autoAtoEnabled) {
      return stepGnc(
        lander,
        triggerAbortToOrbit(prevGnc, lander.time, reason),
        params,
        config,
        options,
      );
    }
  }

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
  let terminalHoverStatus = prevGnc.terminalHoverStatus;
  let terminalHoverStartTime = prevGnc.terminalHoverStartTime;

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
    // TERMINAL_DESCENT (< 30 m) with 15 m Hover Footpad Re-Verification Check
    if (alt <= 15.8 && terminalHoverStatus === 'PENDING') {
      terminalHoverStatus = dustOccluded ? 'INERTIAL_HOLD' : 'HOVER_CHECKING';
      terminalHoverStartTime = lander.time;
    }

    if (terminalHoverStatus === 'HOVER_CHECKING') {
      maxTiltDeg = config.terminalMaxTiltDeg;
      const { vxDes, vzDes } = computeStoppingVelocity2D(ex, ez, 0.04, 0.8, 2.0);
      axCmd = 0.9 * (vxDes - lander.velocity.x);
      azCmd = 0.9 * (vzDes - lander.velocity.z);

      const hoverElapsed = lander.time - (terminalHoverStartTime ?? lander.time);
      const vyDes = clamp((15.0 - alt) * 0.55, -0.45, 0.45);
      const vyErr = vyDes - lander.velocity.y;
      vyIntegral = clamp(vyIntegral + vyErr * 0.018, -0.6, 1.2);
      ayCmd = 2.2 * vyErr + 1.4 * vyIntegral;

      if (hoverElapsed >= 1.0 && prevGnc.terminalHoverClearanceOk) {
        terminalHoverStatus = dustOccluded ? 'INERTIAL_HOLD' : 'VERIFIED';
      }
    } else if (terminalHoverStatus === 'RETARGETING') {
      // Hover sideways gently at ~15.5 m AGL to clear localized footpad boulder
      maxTiltDeg = 7.5;
      const { vxDes, vzDes } = computeStoppingVelocity2D(ex, ez, 0.2, 3.2, 3.5);
      axCmd = 0.85 * (vxDes - lander.velocity.x);
      azCmd = 0.85 * (vzDes - lander.velocity.z);

      const hoverElapsed = lander.time - (terminalHoverStartTime ?? lander.time);
      const vyDes = clamp((16.0 - alt) * 0.55, -0.35, 0.55);
      const vyErr = vyDes - lander.velocity.y;
      vyIntegral = clamp(vyIntegral + vyErr * 0.018, -0.6, 1.2);
      ayCmd = 2.2 * vyErr + 1.4 * vyIntegral;

      if ((horizDist <= 0.65 && horizSpeed <= 0.25) || (hoverElapsed >= 11.0 && horizSpeed <= 0.45)) {
        terminalHoverStatus = 'VERIFIED';
      }
    } else {
      // Standard final vertical terminal descent (< 2 deg tilt, -1.2 m/s sink)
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
      terminalHoverStatus,
      terminalHoverStartTime,
      atoRecommendedReason: fuelCritical
        ? 'FUEL CRITICAL — TRIGGER ATO'
        : prevGnc.atoRecommendedReason,
      imuDriftErrorDeg,
      dustOccluded,
      reachability,
      vision: {
        ...prevGnc.vision,
        targetLocked,
      },
    },
  };
}
