export const mu_Earth = 3.986004e14; // m^3 / s^2
export const R_Earth = 6371000; // m
export const mu_Moon = 4.9048695e12; // m^3 / s^2
export const R_Moon = 1737400; // m
export const D_EarthMoon = 384400000; // m
export const g0 = 9.80665; // m / s^2

export const ORBITAL_CONSTANTS = {
  mu_Earth,
  R_Earth,
  mu_Moon,
  R_Moon,
  D_EarthMoon,
  g0,
} as const;

export const LEO_TARGET_ALTITUDE_M = 200_000;
export const LLO_TARGET_ALTITUDE_M = 100_000;
export const GRAVITY_TURN_HORIZONTAL_ALT_M = 140_000;
export const FAIRING_JETTISON_ALT_M = 110_000;
export const SCALE_HEIGHT_EARTH_M = 8500;
export const SEA_LEVEL_AIR_DENSITY_KG_M3 = 1.225;

export interface HohmannTliResult {
  rLeo: number;
  rMoon: number;
  vLeo: number;
  vTransferPerigee: number;
  vTransferApogee: number;
  vMoonOrbit: number;
  deltaV_TLI: number;
  semiMajorAxis: number;
  eccentricity: number;
  timeOfFlightSec: number;
  timeOfFlightHours: number;
}

export interface LoiDetailsResult {
  vInf: number;
  rOrbit: number;
  altitudeM: number;
  vCircular: number;
  vHyperbolic: number;
  deltaV_LOI: number;
  orbitalPeriodSec: number;
  orbitalPeriodMin: number;
}

export type AscentPhase =
  | 'PRELAUNCH'
  | 'STAGE_1_ASCENT'
  | 'STAGE_SEPARATION'
  | 'STAGE_2_BURN'
  | 'LEO_INSERTION';

export interface LaunchVehicleSpec {
  stage1DryMassKg: number;
  stage1PropMassKg: number;
  stage1ThrustSlN: number;
  stage1ThrustVacN: number;
  stage1IspSl: number;
  stage1IspVac: number;
  stage2DryMassKg: number;
  stage2PropMassKg: number;
  stage2ThrustVacN: number;
  stage2IspVac: number;
  fairingMassKg: number;
  payloadMassKg: number;
  dragCoefficient: number;
  referenceAreaStage1M2: number;
  referenceAreaStage2M2: number;
  interstageCoastSec: number;
  maxAxialG: number;
}

export const DEFAULT_LAUNCH_VEHICLE: LaunchVehicleSpec = {
  stage1DryMassKg: 26_000,
  stage1PropMassKg: 410_000,
  stage1ThrustSlN: 8_100_000,
  stage1ThrustVacN: 8_900_000,
  stage1IspSl: 292,
  stage1IspVac: 325,
  stage2DryMassKg: 4_500,
  stage2PropMassKg: 112_000,
  stage2ThrustVacN: 1_450_000,
  stage2IspVac: 382,
  fairingMassKg: 1_800,
  payloadMassKg: 26_000,
  dragCoefficient: 0.3,
  referenceAreaStage1M2: 14.5,
  referenceAreaStage2M2: 10.75,
  interstageCoastSec: 2.2,
  maxAxialG: 4.2,
};

export interface EarthAscentState {
  time: number;
  phase: AscentPhase;
  activeStage: 1 | 2;
  /** Radial distance from Earth center (m). */
  radiusM: number;
  /** Downrange polar angle from launch pad (rad). */
  downrangeAngleRad: number;
  /** Radial velocity positive upward (m/s). */
  vRadial: number;
  /** Tangential velocity positive downrange (m/s). */
  vTangential: number;
  altitudeM: number;
  altitudeKm: number;
  downrangeM: number;
  downrangeKm: number;
  velocityMs: number;
  pitchDeg: number;
  airDensityKgM3: number;
  dynamicPressurePa: number;
  dynamicPressureKpa: number;
  maxQPa: number;
  maxQKpa: number;
  maxQPassed: boolean;
  isMaxQWindow: boolean;
  thrustN: number;
  dragN: number;
  throttle: number;
  accelerationG: number;
  stage1PropKg: number;
  stage2PropKg: number;
  stage1PropPct: number;
  stage2PropPct: number;
  totalMassKg: number;
  deltaVExpendedMs: number;
  stage1Separated: boolean;
  stageSeparationElapsedSec: number;
  fairingJettisoned: boolean;
  fairingJettisonElapsedSec: number;
  leoAchieved: boolean;
  targetOrbitalVelocityMs: number;
}

/**
 * Tsiolkovsky rocket equation: Δv = Isp * g0 * ln(m0 / mf).
 */
export function calcDeltaV(isp: number, m0: number, mf: number): number {
  if (isp <= 0 || m0 <= 0 || mf <= 0 || m0 <= mf) {
    return 0;
  }
  return isp * g0 * Math.log(m0 / mf);
}

/**
 * Inverse Tsiolkovsky equation: propellant consumed (kg) for a given Δv burn.
 */
export function calcPropellantRequired(
  isp: number,
  initialMassKg: number,
  deltaV: number,
): number {
  if (isp <= 0 || initialMassKg <= 0 || deltaV <= 0) return 0;
  const finalMass = initialMassKg / Math.exp(deltaV / (isp * g0));
  return Math.max(0, initialMassKg - finalMass);
}

/**
 * Vis-viva equation: v = sqrt(mu * (2/r - 1/a)).
 * Supports circular (a = r), elliptical (a > 0), parabolic (a = Infinity), and hyperbolic (a < 0).
 */
export function calcVisViva(mu: number, r: number, a: number): number {
  if (mu <= 0 || r <= 0) return 0;
  const invA = Number.isFinite(a) && a !== 0 ? 1 / a : 0;
  const specificTerm = 2 / r - invA;
  if (specificTerm <= 0) return 0;
  return Math.sqrt(mu * specificTerm);
}

/**
 * Computes exact patched-conic Hohmann Trans-Lunar Injection (TLI) parameters
 * from circular Low Earth Orbit (rLeo) to lunar orbital radius (rMoon).
 */
export function calcHohmannTLI(
  rLeo: number = R_Earth + LEO_TARGET_ALTITUDE_M,
  rMoon: number = D_EarthMoon,
): HohmannTliResult {
  const safeRLeo = Math.max(R_Earth + 100_000, rLeo);
  const safeRMoon = Math.max(safeRLeo + 1_000_000, rMoon);

  const semiMajorAxis = 0.5 * (safeRLeo + safeRMoon);
  const eccentricity = (safeRMoon - safeRLeo) / (safeRMoon + safeRLeo);

  const vLeo = calcVisViva(mu_Earth, safeRLeo, safeRLeo);
  const vTransferPerigee = calcVisViva(mu_Earth, safeRLeo, semiMajorAxis);
  const vTransferApogee = calcVisViva(mu_Earth, safeRMoon, semiMajorAxis);
  const vMoonOrbit = calcVisViva(mu_Earth, safeRMoon, safeRMoon);

  const deltaV_TLI = Math.max(0, vTransferPerigee - vLeo);
  const timeOfFlightSec =
    Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / mu_Earth);
  const timeOfFlightHours = timeOfFlightSec / 3600;

  return {
    rLeo: safeRLeo,
    rMoon: safeRMoon,
    vLeo,
    vTransferPerigee,
    vTransferApogee,
    vMoonOrbit,
    deltaV_TLI,
    semiMajorAxis,
    eccentricity,
    timeOfFlightSec,
    timeOfFlightHours,
  };
}

/**
 * Computes Lunar Orbit Insertion (LOI) capture Δv (m/s) from hyperbolic excess speed vInf
 * into a circular lunar orbit of radius rOrbit (e.g. R_Moon + 100 km -> ~850 m/s).
 */
export function calcLOI(
  vInf: number = 910,
  rOrbit: number = R_Moon + LLO_TARGET_ALTITUDE_M,
): number {
  const safeROrbit = Math.max(R_Moon + 10_000, rOrbit);
  const safeVInf = Math.max(0, vInf);

  const vCircular = calcVisViva(mu_Moon, safeROrbit, safeROrbit);
  const vHyperbolic =
    safeVInf > 0
      ? calcVisViva(mu_Moon, safeROrbit, -mu_Moon / (safeVInf * safeVInf))
      : Math.sqrt((2 * mu_Moon) / safeROrbit);

  return Math.max(0, vHyperbolic - vCircular);
}

/**
 * Companion LOI telemetry bundle built directly from calcLOI & calcVisViva.
 */
export function calcLoiDetails(
  vInf: number = 910,
  rOrbit: number = R_Moon + LLO_TARGET_ALTITUDE_M,
): LoiDetailsResult {
  const safeROrbit = Math.max(R_Moon + 10_000, rOrbit);
  const safeVInf = Math.max(0, vInf);
  const vCircular = calcVisViva(mu_Moon, safeROrbit, safeROrbit);
  const deltaV_LOI = calcLOI(safeVInf, safeROrbit);
  const vHyperbolic = vCircular + deltaV_LOI;
  const orbitalPeriodSec =
    2 * Math.PI * Math.sqrt(Math.pow(safeROrbit, 3) / mu_Moon);

  return {
    vInf: safeVInf,
    rOrbit: safeROrbit,
    altitudeM: safeROrbit - R_Moon,
    vCircular,
    vHyperbolic,
    deltaV_LOI,
    orbitalPeriodSec,
    orbitalPeriodMin: orbitalPeriodSec / 60,
  };
}

export function calcAtmosphericDensity(altitudeM: number): number {
  return (
    SEA_LEVEL_AIR_DENSITY_KG_M3 *
    Math.exp(-Math.max(0, altitudeM) / SCALE_HEIGHT_EARTH_M)
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function computePitchProgramDeg(
  altitudeM: number,
  vRadial: number,
  vTangential: number,
  targetOrbitalV: number,
  accelMag: number,
  radiusM: number,
): number {
  if (altitudeM < 250) {
    return 90;
  }
  if (altitudeM < GRAVITY_TURN_HORIZONTAL_ALT_M) {
    const progress = clamp(
      (altitudeM - 250) / (GRAVITY_TURN_HORIZONTAL_ALT_M - 250),
      0,
      1,
    );
    return 90 * Math.pow(1 - progress, 1.95);
  }

  // Above 140 km: nominal 0 deg horizontal attitude with subtle closed-loop orbital circularization trim
  // so radial velocity nulls smoothly as altitude reaches 200 km circular LEO.
  if (accelMag <= 0.1) {
    return 0;
  }

  const altError = LEO_TARGET_ALTITUDE_M - altitudeM;
  const desiredVr = clamp(altError * 0.018, -35, 220);
  const gNet = mu_Earth / (radiusM * radiusM) - (vTangential * vTangential) / radiusM;
  const desiredAr = (desiredVr - vRadial) * 0.32 + gNet;
  const sinTrim = clamp(desiredAr / accelMag, -0.22, 0.26);
  const maxTrimMultiplier = clamp(Math.abs(altError) / 1500 + Math.abs(vRadial) / 25, 0, 1);
  return ((Math.asin(sinTrim) * 180) / Math.PI) * (vTangential >= targetOrbitalV - 10 ? maxTrimMultiplier : 1);
}

function computeVehicleMass(
  spec: LaunchVehicleSpec,
  stage1PropKg: number,
  stage2PropKg: number,
  stage1Separated: boolean,
  fairingJettisoned: boolean,
): number {
  const s1Mass = stage1Separated
    ? 0
    : spec.stage1DryMassKg + Math.max(0, stage1PropKg);
  const fairing = fairingJettisoned ? 0 : spec.fairingMassKg;
  return (
    s1Mass +
    spec.stage2DryMassKg +
    Math.max(0, stage2PropKg) +
    fairing +
    spec.payloadMassKg
  );
}

export function createInitialEarthAscentState(
  spec: LaunchVehicleSpec = DEFAULT_LAUNCH_VEHICLE,
): EarthAscentState {
  const initialMass = computeVehicleMass(
    spec,
    spec.stage1PropMassKg,
    spec.stage2PropMassKg,
    false,
    false,
  );
  const rLeo = R_Earth + LEO_TARGET_ALTITUDE_M;
  return {
    time: 0,
    phase: 'PRELAUNCH',
    activeStage: 1,
    radiusM: R_Earth,
    downrangeAngleRad: 0,
    vRadial: 0,
    vTangential: 0,
    altitudeM: 0,
    altitudeKm: 0,
    downrangeM: 0,
    downrangeKm: 0,
    velocityMs: 0,
    pitchDeg: 90,
    airDensityKgM3: SEA_LEVEL_AIR_DENSITY_KG_M3,
    dynamicPressurePa: 0,
    dynamicPressureKpa: 0,
    maxQPa: 0,
    maxQKpa: 0,
    maxQPassed: false,
    isMaxQWindow: false,
    thrustN: 0,
    dragN: 0,
    throttle: 0,
    accelerationG: 1.0,
    stage1PropKg: spec.stage1PropMassKg,
    stage2PropKg: spec.stage2PropMassKg,
    stage1PropPct: 100,
    stage2PropPct: 100,
    totalMassKg: initialMass,
    deltaVExpendedMs: 0,
    stage1Separated: false,
    stageSeparationElapsedSec: 0,
    fairingJettisoned: false,
    fairingJettisonElapsedSec: 0,
    leoAchieved: false,
    targetOrbitalVelocityMs: calcVisViva(mu_Earth, rLeo, rLeo),
  };
}

/**
 * Integrates one Earth ascent step (dt seconds) across Stage 1 atmospheric ascent,
 * Max-Q throttle bucket, MECO/stage separation, fairing jettison, gravity turn to 140 km,
 * and 200 km circular LEO insertion. Sub-steps internally for time-warp invariance.
 */
export function calcEarthAscentStep(
  state: EarthAscentState,
  dt: number,
  spec: LaunchVehicleSpec = DEFAULT_LAUNCH_VEHICLE,
): EarthAscentState {
  if (dt <= 0) return state;

  const rTargetLeo = R_Earth + LEO_TARGET_ALTITUDE_M;
  const vTargetOrbital = calcVisViva(mu_Earth, rTargetLeo, rTargetLeo);
  const subStepLimit = 0.05;
  const steps = Math.max(1, Math.ceil(dt / subStepLimit));
  const hDt = dt / steps;

  let cur: EarthAscentState = { ...state };
  if (cur.phase === 'PRELAUNCH') {
    cur.phase = 'STAGE_1_ASCENT';
  }

  for (let i = 0; i < steps; i++) {
    if (cur.leoAchieved) {
      // Free-fall circular LEO coast at zero drag / zero thrust
      cur.time += hDt;
      cur.downrangeAngleRad += (cur.vTangential / cur.radiusM) * hDt;
      cur.downrangeM = R_Earth * cur.downrangeAngleRad;
      cur.downrangeKm = cur.downrangeM / 1000;
      cur.thrustN = 0;
      cur.dragN = 0;
      cur.throttle = 0;
      cur.accelerationG = 0;
      cur.pitchDeg = 0;
      if (cur.fairingJettisoned) {
        cur.fairingJettisonElapsedSec += hDt;
      }
      if (cur.stage1Separated) {
        cur.stageSeparationElapsedSec += hDt;
      }
      continue;
    }

    const prevStage1Separated = cur.stage1Separated;

    // 1. Fairing jettison above 110 km
    if (!cur.fairingJettisoned && cur.altitudeM >= FAIRING_JETTISON_ALT_M) {
      cur.fairingJettisoned = true;
    }
    if (cur.fairingJettisoned) {
      cur.fairingJettisonElapsedSec += hDt;
    }

    // 2. Determine staging / coast state
    if (!cur.stage1Separated && cur.stage1PropKg <= 0.01) {
      cur.stage1PropKg = 0;
      cur.stage1Separated = true;
      cur.activeStage = 2;
      cur.phase = 'STAGE_SEPARATION';
      cur.stageSeparationElapsedSec = 0;
    }

    if (cur.stage1Separated) {
      if (!prevStage1Separated) {
        // Just separated on this step; timer begins at 0
      } else {
        cur.stageSeparationElapsedSec += hDt;
      }
      if (
        cur.phase === 'STAGE_SEPARATION' &&
        cur.stageSeparationElapsedSec >= spec.interstageCoastSec
      ) {
        cur.phase = 'STAGE_2_BURN';
      }
    }

    const totalMassKg = computeVehicleMass(
      spec,
      cur.stage1PropKg,
      cur.stage2PropKg,
      cur.stage1Separated,
      cur.fairingJettisoned,
    );

    // 3. Atmospheric density, dynamic pressure q, and aerodynamic drag
    const airDensityKgM3 = calcAtmosphericDensity(cur.altitudeM);
    const atmRatio = airDensityKgM3 / SEA_LEVEL_AIR_DENSITY_KG_M3;
    const velocityMs = Math.hypot(cur.vRadial, cur.vTangential);
    const dynamicPressurePa = 0.5 * airDensityKgM3 * velocityMs * velocityMs;
    const dynamicPressureKpa = dynamicPressurePa / 1000;

    let maxQPa = cur.maxQPa;
    let maxQPassed = cur.maxQPassed;
    if (dynamicPressurePa >= maxQPa) {
      maxQPa = dynamicPressurePa;
    } else if (maxQPa > 12_000 && dynamicPressurePa < maxQPa * 0.92) {
      maxQPassed = true;
    }
    const isMaxQWindow =
      !maxQPassed && dynamicPressurePa > 16_000 && cur.altitudeM < 30_000;

    const refArea = cur.stage1Separated
      ? spec.referenceAreaStage2M2
      : spec.referenceAreaStage1M2;
    const dragN = dynamicPressurePa * spec.dragCoefficient * refArea;

    // 4. Propulsion & Max-Q / Max-G throttling
    let fullThrustN = 0;
    let isp = spec.stage2IspVac;
    let throttle = 0;

    if (!cur.stage1Separated && cur.stage1PropKg > 0) {
      fullThrustN =
        spec.stage1ThrustVacN * (1 - atmRatio) + spec.stage1ThrustSlN * atmRatio;
      isp = spec.stage1IspVac * (1 - atmRatio) + spec.stage1IspSl * atmRatio;

      // Authentic Max-Q bucket (throttle back around peak q) + axial G-limiter
      throttle = 1.0;
      if (cur.altitudeM > 5500 && cur.altitudeM < 22000 && dynamicPressurePa > 18_000) {
        throttle = 0.74;
      }
      const gCapThrust = spec.maxAxialG * g0 * totalMassKg;
      throttle = Math.min(throttle, clamp(gCapThrust / fullThrustN, 0.45, 1.0));
    } else if (
      cur.stage1Separated &&
      cur.phase === 'STAGE_2_BURN' &&
      cur.stage2PropKg > 0
    ) {
      fullThrustN = spec.stage2ThrustVacN;
      isp = spec.stage2IspVac;

      const gCapThrust = spec.maxAxialG * g0 * totalMassKg;
      throttle = Math.min(1.0, clamp(gCapThrust / fullThrustN, 0.35, 1.0));

      // Terminal SECO fine throttle inside 80 m/s of target LEO orbital speed
      const dvToGo = vTargetOrbital - cur.vTangential;
      if (cur.altitudeM > 197_000 && dvToGo < 80) {
        throttle = Math.min(throttle, clamp(dvToGo / 80, 0.22, 1.0));
      }
    }

    const thrustN = fullThrustN * throttle;
    const rawThrustAccel = thrustN / totalMassKg;

    // 5. Pitch program (90 deg vertical at liftoff -> 0 deg horizontal by 140 km)
    const pitchDeg = computePitchProgramDeg(
      cur.altitudeM,
      cur.vRadial,
      cur.vTangential,
      vTargetOrbital,
      rawThrustAccel,
      cur.radiusM,
    );
    const pitchRad = (pitchDeg * Math.PI) / 180;

    // 6. Propellant depletion
    const mDot = thrustN > 0 ? thrustN / (isp * g0) : 0;
    const propUsed = mDot * hDt;
    if (!cur.stage1Separated) {
      cur.stage1PropKg = Math.max(0, cur.stage1PropKg - propUsed);
    } else if (cur.phase === 'STAGE_2_BURN') {
      cur.stage2PropKg = Math.max(0, cur.stage2PropKg - propUsed);
    }

    // 7. Spherical-Earth equations of motion
    const gravAccel = mu_Earth / (cur.radiusM * cur.radiusM);
    const dragAccelR = velocityMs > 0.01 ? -(dragN / totalMassKg) * (cur.vRadial / velocityMs) : 0;
    const dragAccelT =
      velocityMs > 0.01 ? -(dragN / totalMassKg) * (cur.vTangential / velocityMs) : 0;

    const thrustAccelR = rawThrustAccel * Math.sin(pitchRad);
    const thrustAccelT = rawThrustAccel * Math.cos(pitchRad);

    const centripetal = (cur.vTangential * cur.vTangential) / cur.radiusM;
    const coriolis = (cur.vRadial * cur.vTangential) / cur.radiusM;

    const accelR = thrustAccelR + dragAccelR - gravAccel + centripetal;
    const accelT = thrustAccelT + dragAccelT - coriolis;

    const nextVRadial = cur.vRadial + accelR * hDt;
    const nextVTangential = Math.max(0, cur.vTangential + accelT * hDt);

    const avgVr = 0.5 * (cur.vRadial + nextVRadial);
    const avgVt = 0.5 * (cur.vTangential + nextVTangential);

    let nextRadiusM = Math.max(R_Earth, cur.radiusM + avgVr * hDt);
    let nextAltitudeM = nextRadiusM - R_Earth;
    if (nextAltitudeM <= 0 && nextVRadial < 0) {
      nextRadiusM = R_Earth;
      nextAltitudeM = 0;
    }

    cur.time += hDt;
    cur.radiusM = nextRadiusM;
    cur.altitudeM = nextAltitudeM;
    cur.altitudeKm = nextAltitudeM / 1000;
    cur.downrangeAngleRad += (avgVt / cur.radiusM) * hDt;
    cur.downrangeM = R_Earth * cur.downrangeAngleRad;
    cur.downrangeKm = cur.downrangeM / 1000;
    cur.vRadial = nextVRadial;
    cur.vTangential = nextVTangential;
    cur.velocityMs = Math.hypot(nextVRadial, nextVTangential);
    cur.pitchDeg = pitchDeg;
    cur.airDensityKgM3 = airDensityKgM3;
    cur.dynamicPressurePa = dynamicPressurePa;
    cur.dynamicPressureKpa = dynamicPressureKpa;
    cur.maxQPa = maxQPa;
    cur.maxQKpa = maxQPa / 1000;
    cur.maxQPassed = maxQPassed;
    cur.isMaxQWindow = isMaxQWindow;
    cur.thrustN = thrustN;
    cur.dragN = dragN;
    cur.throttle = throttle;
    cur.accelerationG = Math.hypot(thrustAccelR + dragAccelR, thrustAccelT + dragAccelT) / g0;
    cur.totalMassKg = totalMassKg;
    cur.stage1PropPct = (cur.stage1PropKg / spec.stage1PropMassKg) * 100;
    cur.stage2PropPct = (cur.stage2PropKg / spec.stage2PropMassKg) * 100;
    cur.deltaVExpendedMs += rawThrustAccel * hDt;
    cur.targetOrbitalVelocityMs = calcVisViva(mu_Earth, cur.radiusM, cur.radiusM);

    // 8. Check 200 km circular LEO SECO insertion criteria
    const localOrbV = cur.targetOrbitalVelocityMs;
    const leoReached =
      cur.altitudeM >= LEO_TARGET_ALTITUDE_M - 1000 &&
      cur.vTangential >= localOrbV - 3.0 &&
      Math.abs(cur.vRadial) <= 50;

    if (leoReached || (cur.stage1Separated && cur.stage2PropKg <= 0.01 && cur.altitudeM >= 180_000)) {
      cur.leoAchieved = true;
      cur.phase = 'LEO_INSERTION';
      cur.radiusM = Math.max(cur.radiusM, rTargetLeo);
      cur.altitudeM = cur.radiusM - R_Earth;
      cur.altitudeKm = cur.altitudeM / 1000;
      cur.vRadial = 0;
      cur.vTangential = calcVisViva(mu_Earth, cur.radiusM, cur.radiusM);
      cur.velocityMs = cur.vTangential;
      cur.targetOrbitalVelocityMs = cur.vTangential;
      cur.pitchDeg = 0;
      cur.thrustN = 0;
      cur.dragN = 0;
      cur.throttle = 0;
      cur.accelerationG = 0;
    }
  }

  return cur;
}
