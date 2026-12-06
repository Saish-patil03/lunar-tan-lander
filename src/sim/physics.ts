export const PHYSICS_DT = 0.01; // Fixed RK4 timestep (s)
export const LUNAR_GRAVITY = 1.62; // Lunar surface gravity (m/s^2)
export const STANDARD_GRAVITY = 9.80665; // Standard Earth gravity g0 (m/s^2)
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface EulerAngles {
  /** Rotation around body X axis (rad), YXZ order */
  pitch: number;
  /** Rotation around body Z axis (rad), YXZ order */
  roll: number;
  /** Rotation around vertical Y axis (rad), YXZ order */
  yaw: number;
}

export interface GimbalAngles {
  /** Nozzle gimbal deflection around body X axis (rad) */
  x: number;
  /** Nozzle gimbal deflection around body Z axis (rad) */
  z: number;
}

export interface LanderParams {
  dryMass: number;
  initialFuel: number;
  isp: number;
  g0: number;
  lunarGravity: number;
  maxThrust: number;
  minThrottle: number;
  maxGimbalRateDeg: number;
  maxGimbalAngleDeg: number;
  maxTiltCommandDeg: number;
  legSpan: number;
  momentOfInertia: Vec3;
  nozzleMomentArm: number;
  rcsMaxTorque: number;
  attitudeKp: number;
  attitudeKd: number;
  gimbalServoTau: number;
}

export const DEFAULT_LANDER_PARAMS: LanderParams = {
  dryMass: 1500,
  initialFuel: 300,
  isp: 310,
  g0: STANDARD_GRAVITY,
  lunarGravity: LUNAR_GRAVITY,
  maxThrust: 9000,
  minThrottle: 0.2,
  maxGimbalRateDeg: 25,
  maxGimbalAngleDeg: 12,
  maxTiltCommandDeg: 35,
  legSpan: 4.2,
  momentOfInertia: { x: 1100, y: 900, z: 1100 },
  nozzleMomentArm: 1.35,
  rcsMaxTorque: 180,
  attitudeKp: 5.8, // Rate-loop gain (1/s) -> damping ratio zeta = 0.5 * sqrt(5.8 / 1.4) = 1.02
  attitudeKd: 22, // Max body angular slew rate (deg/s)
  gimbalServoTau: 0.04,
};

export interface TerrainSurfaceSampler {
  maxElevation?: number;
  getElevation(x: number, z: number): number;
  getSlopeDeg(x: number, z: number): number;
  getNearestBoulderDistance(x: number, z: number): number;
}

export interface TouchdownSummary {
  time: number;
  position: Vec3;
  velocity: Vec3;
  horizontalSpeed: number;
  tiltDeg: number;
  fuel: number;
  groundHeight: number;
  terrainSlopeDeg: number;
  boulderClearanceM: number;
  safe: boolean;
}

export interface LanderState {
  time: number;
  position: Vec3;
  velocity: Vec3;
  quaternion: Quat;
  euler: EulerAngles;
  angularVelocity: Vec3;
  gimbal: GimbalAngles;
  fuel: number;
  mass: number;
  throttle: number;
  thrust: number;
  tiltDeg: number;
  engineOn: boolean;
  landed: boolean;
  aborted: boolean;
  touchdown: TouchdownSummary | null;
}

export interface PhysicsControl {
  /** Desired normalized throttle [0..1]; clamped to [minThrottle, 1] unless engineCutoff is true */
  throttle: number;
  /** Desired world-frame body +Y thrust direction (will be normalized and clamped to maxTiltCommandDeg) */
  desiredUp: Vec3;
  /** Desired heading around world +Y axis in radians (default 0) */
  desiredYaw?: number;
  /** True only on touchdown or abort */
  engineCutoff?: boolean;
}

export interface StepPhysicsOptions {
  /** Fallback flat terrain elevation in meters when terrain sampler is omitted (default 0) */
  groundHeight?: number;
  /** Optional 3D terrain query for true multi-leg contact, slope, and boulder clearance */
  terrain?: TerrainSurfaceSampler;
  /** Thrust scaling factor [0..1] for fault injection (default 1.0; e.g. 0.80 = 20% thrust loss) */
  thrustMultiplier?: number;
}

export interface InitialStateOptions {
  position?: Vec3;
  velocity?: Vec3;
  euler?: Partial<EulerAngles>;
  fuel?: number;
}

interface IntegratorCore {
  position: Vec3;
  velocity: Vec3;
  quaternion: Quat;
  angularVelocity: Vec3;
  gimbal: GimbalAngles;
  fuel: number;
}

interface StateDerivative {
  dPos: Vec3;
  dVel: Vec3;
  dQuat: Quat;
  dAngVel: Vec3;
  dGimbal: GimbalAngles;
  dFuel: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) {
    return { x: 0, y: 1, z: 0 };
  }
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < 1e-12) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}

export function multiplyQuat(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function conjugateQuat(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;

  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;

  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

/**
 * Extracts Three.js-compatible YXZ intrinsic Euler angles (yaw -> pitch -> roll)
 * from a unit quaternion.
 */
export function quatToEulerYXZ(q: Quat): EulerAngles {
  const n = normalizeQuat(q);
  const { x, y, z, w } = n;

  const r12 = 2 * (y * z - w * x);
  const pitch = Math.asin(clamp(-r12, -1, 1));

  const cosPitch = Math.cos(pitch);
  if (Math.abs(cosPitch) > 1e-5) {
    const r02 = 2 * (x * z + w * y);
    const r22 = 1 - 2 * (x * x + y * y);
    const r10 = 2 * (x * y + w * z);
    const r11 = 1 - 2 * (x * x + z * z);
    return {
      pitch,
      roll: Math.atan2(r10, r11),
      yaw: Math.atan2(r02, r22),
    };
  }

  const r20 = 2 * (x * z - w * y);
  const r00 = 1 - 2 * (y * y + z * z);
  return {
    pitch,
    roll: 0,
    yaw: Math.atan2(-r20, r00),
  };
}

/**
 * Builds a unit quaternion from YXZ Euler angles (yaw around Y, pitch around X, roll around Z).
 */
export function eulerYXZToQuat(euler: EulerAngles): Quat {
  const c1 = Math.cos(euler.pitch * 0.5);
  const c2 = Math.cos(euler.yaw * 0.5);
  const c3 = Math.cos(euler.roll * 0.5);
  const s1 = Math.sin(euler.pitch * 0.5);
  const s2 = Math.sin(euler.yaw * 0.5);
  const s3 = Math.sin(euler.roll * 0.5);

  return normalizeQuat({
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  });
}

/**
 * Computes total tilt angle (deg) between body +Y axis and world +Y axis.
 */
export function tiltDegFromQuat(q: Quat): number {
  const n = normalizeQuat(q);
  const upY = 1 - 2 * (n.x * n.x + n.z * n.z);
  return Math.acos(clamp(upY, -1, 1)) * RAD_TO_DEG;
}

/**
 * Clamps a desired world up direction to stay within maxTiltDeg of vertical +Y.
 */
export function clampUpVectorToTilt(up: Vec3, maxTiltDeg: number): Vec3 {
  const dir = normalizeVec3(up);
  const maxTiltRad = clamp(maxTiltDeg, 0, 89.9) * DEG_TO_RAD;
  const horiz = Math.hypot(dir.x, dir.z);

  if (dir.y <= 0) {
    if (horiz < 1e-9) {
      return { x: Math.sin(maxTiltRad), y: Math.cos(maxTiltRad), z: 0 };
    }
    const scale = Math.sin(maxTiltRad) / horiz;
    return { x: dir.x * scale, y: Math.cos(maxTiltRad), z: dir.z * scale };
  }

  const currentTilt = Math.atan2(horiz, dir.y);
  if (currentTilt <= maxTiltRad || horiz < 1e-12) {
    return dir;
  }

  const scale = Math.sin(maxTiltRad) / horiz;
  return {
    x: dir.x * scale,
    y: Math.cos(maxTiltRad),
    z: dir.z * scale,
  };
}

/**
 * Builds a desired body-to-world quaternion aligning body +Y with desiredUp
 * and preserving desiredYaw around world +Y.
 */
export function quatFromUpAndYaw(desiredUp: Vec3, desiredYaw = 0): Quat {
  const u = normalizeVec3(desiredUp);
  const halfYaw = desiredYaw * 0.5;
  const qYaw: Quat = { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) };

  const dot = clamp(u.y, -1, 1);
  if (dot < -0.999999) {
    const qFlip: Quat = { x: 1, y: 0, z: 0, w: 0 };
    return normalizeQuat(multiplyQuat(qFlip, qYaw));
  }

  // Shortest-arc quaternion mapping (0, 1, 0) -> u
  const qTilt = normalizeQuat({
    x: u.z,
    y: 0,
    z: -u.x,
    w: 1 + dot,
  });

  return normalizeQuat(multiplyQuat(qTilt, qYaw));
}

export function computeRemainingDeltaV(
  fuel: number,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
): number {
  const safeFuel = Math.max(0, fuel);
  const totalMass = params.dryMass + safeFuel;
  if (totalMass <= params.dryMass) {
    return 0;
  }
  return params.isp * params.g0 * Math.log(totalMass / params.dryMass);
}

export function createInitialLanderState(
  options: InitialStateOptions = {},
  params: LanderParams = DEFAULT_LANDER_PARAMS,
): LanderState {
  const position: Vec3 = options.position
    ? { ...options.position }
    : { x: 280, y: 600, z: 0 };
  const velocity: Vec3 = options.velocity
    ? { ...options.velocity }
    : { x: -45, y: -15, z: 0 };
  const euler: EulerAngles = {
    pitch: options.euler?.pitch ?? 0,
    roll: options.euler?.roll ?? 0,
    yaw: options.euler?.yaw ?? 0,
  };
  const quaternion = eulerYXZToQuat(euler);
  const fuel = clamp(options.fuel ?? params.initialFuel, 0, params.initialFuel);
  const mass = params.dryMass + fuel;

  return {
    time: 0,
    position,
    velocity,
    quaternion,
    euler: quatToEulerYXZ(quaternion),
    angularVelocity: { x: 0, y: 0, z: 0 },
    gimbal: { x: 0, z: 0 },
    fuel,
    mass,
    throttle: 0,
    thrust: 0,
    tiltDeg: tiltDegFromQuat(quaternion),
    engineOn: fuel > 0,
    landed: false,
    aborted: false,
    touchdown: null,
  };
}

function resolveEffectiveThrust(
  fuel: number,
  control: PhysicsControl,
  params: LanderParams,
  thrustMultiplier = 1.0,
): { throttle: number; thrust: number; engineOn: boolean } {
  if (control.engineCutoff || fuel <= 0) {
    return { throttle: 0, thrust: 0, engineOn: false };
  }
  const throttle = clamp(control.throttle, params.minThrottle, 1);
  return {
    throttle,
    thrust: throttle * params.maxThrust * clamp(thrustMultiplier, 0.1, 1.0),
    engineOn: true,
  };
}

function computeDerivatives(
  core: IntegratorCore,
  control: PhysicsControl,
  desiredQuat: Quat,
  params: LanderParams,
  thrustMultiplier: number,
): StateDerivative {
  const q = normalizeQuat(core.quaternion);
  const fuel = Math.max(0, core.fuel);
  const mass = params.dryMass + fuel;

  const { thrust } = resolveEffectiveThrust(fuel, control, params, thrustMultiplier);

  // Attitude error in body frame: q_err = conj(q) * desiredQuat
  let qErr = multiplyQuat(conjugateQuat(q), desiredQuat);
  if (qErr.w < 0) {
    qErr = { x: -qErr.x, y: -qErr.y, z: -qErr.z, w: -qErr.w };
  }

  const sinHalf = Math.hypot(qErr.x, qErr.y, qErr.z);
  let rotErr: Vec3;
  if (sinHalf > 1e-6) {
    const angle = 2 * Math.atan2(sinHalf, qErr.w);
    const scale = angle / sinHalf;
    rotErr = { x: qErr.x * scale, y: qErr.y * scale, z: qErr.z * scale };
  } else {
    rotErr = { x: 2 * qErr.x, y: 2 * qErr.y, z: 2 * qErr.z };
  }

  const w = core.angularVelocity;
  const I = params.momentOfInertia;
  const maxGimbalRad = params.maxGimbalAngleDeg * DEG_TO_RAD;
  const maxGimbalRateRad = params.maxGimbalRateDeg * DEG_TO_RAD;
  const maxSinGimbal = Math.sin(maxGimbalRad);

  // Conservative available angular acceleration (accounts for 25 deg/s gimbal slew lag)
  const maxTvcTorque = thrust * params.nozzleMomentArm * maxSinGimbal;
  const availAlphaPitchRoll =
    thrust > 1e-3
      ? Math.max(params.rcsMaxTorque / I.x, (0.45 * maxTvcTorque) / I.x)
      : params.rcsMaxTorque / I.x;
  const availAlphaYaw = params.rcsMaxTorque / I.y;

  // Saturation-aware square-root stopping curve for body angular velocity command
  // Linear gain k_o <= attitudeKp / 4 ensures critical damping (zeta >= 1.0) without hunting
  const errPitchRoll = Math.hypot(rotErr.x, rotErr.z);
  const maxOmegaRad = params.attitudeKd * DEG_TO_RAD;
  const maxLinearSlope = params.attitudeKp / 4.2;
  const linearAnglePR = Math.max(0.08, (2 * availAlphaPitchRoll) / (maxLinearSlope * maxLinearSlope));
  let omegaMagDes = 0;
  if (errPitchRoll > 1e-7) {
    if (errPitchRoll <= linearAnglePR) {
      omegaMagDes = Math.min(maxOmegaRad, maxLinearSlope * errPitchRoll);
    } else {
      omegaMagDes = Math.min(maxOmegaRad, Math.sqrt(2 * availAlphaPitchRoll * errPitchRoll));
    }
  }
  const scalePR = errPitchRoll > 1e-7 ? omegaMagDes / errPitchRoll : 0;

  const absYawErr = Math.abs(rotErr.y);
  const linearAngleYaw = Math.max(0.08, (2 * availAlphaYaw) / (maxLinearSlope * maxLinearSlope));
  const yawMagDes =
    absYawErr <= linearAngleYaw
      ? Math.min(maxOmegaRad, maxLinearSlope * absYawErr)
      : Math.min(maxOmegaRad, Math.sqrt(2 * availAlphaYaw * absYawErr));
  const wDes: Vec3 = {
    x: rotErr.x * scalePR,
    y: absYawErr > 1e-7 ? (rotErr.y / absYawErr) * yawMagDes : 0,
    z: rotErr.z * scalePR,
  };

  // Gyroscopic cross term: w x (I * w)
  const Iw: Vec3 = { x: I.x * w.x, y: I.y * w.y, z: I.z * w.z };
  const gyro: Vec3 = {
    x: w.y * Iw.z - w.z * Iw.y,
    y: w.z * Iw.x - w.x * Iw.z,
    z: w.x * Iw.y - w.y * Iw.x,
  };

  // Desired body torque to track rate command wDes
  const rateGain = params.attitudeKp;
  const tauDes: Vec3 = {
    x: I.x * rateGain * (wDes.x - w.x) + gyro.x,
    y: I.y * rateGain * (wDes.y - w.y) + gyro.y,
    z: I.z * rateGain * (wDes.z - w.z) + gyro.z,
  };

  let cmdGimbalX = 0;
  let cmdGimbalZ = 0;
  let torqueBody: Vec3;

  if (thrust > 1e-3) {
    // Nozzle at r = (0, -L, 0); F_body = T * (-sin(gz), fy, sin(gx))
    // tau = r x F_body = (-L * T * sin(gx), 0, L * T * (-sin(gz)))
    const denom = thrust * params.nozzleMomentArm;
    const desiredSinGx = clamp(-tauDes.x / denom, -maxSinGimbal, maxSinGimbal);
    const desiredSinGz = clamp(-tauDes.z / denom, -maxSinGimbal, maxSinGimbal);
    cmdGimbalX = Math.asin(desiredSinGx);
    cmdGimbalZ = Math.asin(desiredSinGz);

    const gx = clamp(core.gimbal.x, -maxGimbalRad, maxGimbalRad);
    const gz = clamp(core.gimbal.z, -maxGimbalRad, maxGimbalRad);

    const fx = -Math.sin(gz);
    const fz = Math.sin(gx);
    const fy = Math.sqrt(Math.max(0, 1 - fx * fx - fz * fz));

    const thrustBody: Vec3 = { x: thrust * fx, y: thrust * fy, z: thrust * fz };
    const thrustWorld = rotateVecByQuat(thrustBody, q);

    torqueBody = {
      x: -params.nozzleMomentArm * thrustBody.z,
      y: clamp(tauDes.y, -params.rcsMaxTorque, params.rcsMaxTorque),
      z: params.nozzleMomentArm * thrustBody.x,
    };

    const dGimbal: GimbalAngles = {
      x: clamp((cmdGimbalX - gx) / params.gimbalServoTau, -maxGimbalRateRad, maxGimbalRateRad),
      z: clamp((cmdGimbalZ - gz) / params.gimbalServoTau, -maxGimbalRateRad, maxGimbalRateRad),
    };

    const dVel: Vec3 = {
      x: thrustWorld.x / mass,
      y: thrustWorld.y / mass - params.lunarGravity,
      z: thrustWorld.z / mass,
    };

    // q_dot = 0.5 * q * (wx, wy, wz, 0)
    const dQuatRaw = multiplyQuat(q, { x: w.x, y: w.y, z: w.z, w: 0 });
    const dQuat: Quat = {
      x: 0.5 * dQuatRaw.x,
      y: 0.5 * dQuatRaw.y,
      z: 0.5 * dQuatRaw.z,
      w: 0.5 * dQuatRaw.w,
    };

    const dAngVel: Vec3 = {
      x: (torqueBody.x - gyro.x) / I.x,
      y: (torqueBody.y - gyro.y) / I.y,
      z: (torqueBody.z - gyro.z) / I.z,
    };

    const dFuel = -thrust / (params.isp * params.g0);

    return {
      dPos: { ...core.velocity },
      dVel,
      dQuat,
      dAngVel,
      dGimbal,
      dFuel,
    };
  }

  // Unpowered flight: center gimbal and apply RCS damping/attitude hold
  const gx = clamp(core.gimbal.x, -maxGimbalRad, maxGimbalRad);
  const gz = clamp(core.gimbal.z, -maxGimbalRad, maxGimbalRad);
  const dGimbal: GimbalAngles = {
    x: clamp(-gx / params.gimbalServoTau, -maxGimbalRateRad, maxGimbalRateRad),
    z: clamp(-gz / params.gimbalServoTau, -maxGimbalRateRad, maxGimbalRateRad),
  };

  torqueBody = {
    x: clamp(tauDes.x, -params.rcsMaxTorque, params.rcsMaxTorque),
    y: clamp(tauDes.y, -params.rcsMaxTorque, params.rcsMaxTorque),
    z: clamp(tauDes.z, -params.rcsMaxTorque, params.rcsMaxTorque),
  };

  const dQuatRaw = multiplyQuat(q, { x: w.x, y: w.y, z: w.z, w: 0 });

  return {
    dPos: { ...core.velocity },
    dVel: { x: 0, y: -params.lunarGravity, z: 0 },
    dQuat: {
      x: 0.5 * dQuatRaw.x,
      y: 0.5 * dQuatRaw.y,
      z: 0.5 * dQuatRaw.z,
      w: 0.5 * dQuatRaw.w,
    },
    dAngVel: {
      x: (torqueBody.x - gyro.x) / I.x,
      y: (torqueBody.y - gyro.y) / I.y,
      z: (torqueBody.z - gyro.z) / I.z,
    },
    dGimbal,
    dFuel: 0,
  };
}

function advanceCore(core: IntegratorCore, k: StateDerivative, h: number): IntegratorCore {
  return {
    position: {
      x: core.position.x + k.dPos.x * h,
      y: core.position.y + k.dPos.y * h,
      z: core.position.z + k.dPos.z * h,
    },
    velocity: {
      x: core.velocity.x + k.dVel.x * h,
      y: core.velocity.y + k.dVel.y * h,
      z: core.velocity.z + k.dVel.z * h,
    },
    quaternion: normalizeQuat({
      x: core.quaternion.x + k.dQuat.x * h,
      y: core.quaternion.y + k.dQuat.y * h,
      z: core.quaternion.z + k.dQuat.z * h,
      w: core.quaternion.w + k.dQuat.w * h,
    }),
    angularVelocity: {
      x: core.angularVelocity.x + k.dAngVel.x * h,
      y: core.angularVelocity.y + k.dAngVel.y * h,
      z: core.angularVelocity.z + k.dAngVel.z * h,
    },
    gimbal: {
      x: core.gimbal.x + k.dGimbal.x * h,
      z: core.gimbal.z + k.dGimbal.z * h,
    },
    fuel: Math.max(0, core.fuel + k.dFuel * h),
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

function evaluateContactGroundHeight(
  x: number,
  z: number,
  yaw: number,
  params: LanderParams,
  options: StepPhysicsOptions,
): number {
  const terrain = options.terrain;
  if (!terrain) {
    return options.groundHeight ?? 0;
  }

  let maxGroundY = terrain.getElevation(x, z);
  const footRadius = params.legSpan * 0.5;

  // Check 4 footpads placed at 45 deg diagonals around lander body
  for (let i = 0; i < 4; i++) {
    const angle = yaw + Math.PI * 0.25 + i * (Math.PI * 0.5);
    const fx = x + Math.cos(angle) * footRadius;
    const fz = z + Math.sin(angle) * footRadius;
    const fy = terrain.getElevation(fx, fz);
    if (fy > maxGroundY) {
      maxGroundY = fy;
    }
  }

  return maxGroundY;
}

/**
 * Advances the lander rigid-body & propellant state by one fixed RK4 step (default dt = 0.01s).
 */
export function stepPhysics(
  state: LanderState,
  control: PhysicsControl,
  dt: number = PHYSICS_DT,
  params: LanderParams = DEFAULT_LANDER_PARAMS,
  options: StepPhysicsOptions = {},
): LanderState {
  if (state.landed) {
    return state;
  }

  const clampedUp = clampUpVectorToTilt(control.desiredUp, params.maxTiltCommandDeg);
  const desiredQuat = quatFromUpAndYaw(clampedUp, control.desiredYaw ?? 0);

  const y0: IntegratorCore = {
    position: { ...state.position },
    velocity: { ...state.velocity },
    quaternion: normalizeQuat(state.quaternion),
    angularVelocity: { ...state.angularVelocity },
    gimbal: { ...state.gimbal },
    fuel: state.fuel,
  };

  const thrustMultiplier = options.thrustMultiplier ?? 1.0;
  const k1 = computeDerivatives(y0, control, desiredQuat, params, thrustMultiplier);
  const k2 = computeDerivatives(advanceCore(y0, k1, dt * 0.5), control, desiredQuat, params, thrustMultiplier);
  const k3 = computeDerivatives(advanceCore(y0, k2, dt * 0.5), control, desiredQuat, params, thrustMultiplier);
  const k4 = computeDerivatives(advanceCore(y0, k3, dt), control, desiredQuat, params, thrustMultiplier);

  const w6 = dt / 6;
  const maxGimbalRad = params.maxGimbalAngleDeg * DEG_TO_RAD;

  const nextPos: Vec3 = {
    x: y0.position.x + w6 * (k1.dPos.x + 2 * k2.dPos.x + 2 * k3.dPos.x + k4.dPos.x),
    y: y0.position.y + w6 * (k1.dPos.y + 2 * k2.dPos.y + 2 * k3.dPos.y + k4.dPos.y),
    z: y0.position.z + w6 * (k1.dPos.z + 2 * k2.dPos.z + 2 * k3.dPos.z + k4.dPos.z),
  };

  const nextVel: Vec3 = {
    x: y0.velocity.x + w6 * (k1.dVel.x + 2 * k2.dVel.x + 2 * k3.dVel.x + k4.dVel.x),
    y: y0.velocity.y + w6 * (k1.dVel.y + 2 * k2.dVel.y + 2 * k3.dVel.y + k4.dVel.y),
    z: y0.velocity.z + w6 * (k1.dVel.z + 2 * k2.dVel.z + 2 * k3.dVel.z + k4.dVel.z),
  };

  const nextQuat = normalizeQuat({
    x: y0.quaternion.x + w6 * (k1.dQuat.x + 2 * k2.dQuat.x + 2 * k3.dQuat.x + k4.dQuat.x),
    y: y0.quaternion.y + w6 * (k1.dQuat.y + 2 * k2.dQuat.y + 2 * k3.dQuat.y + k4.dQuat.y),
    z: y0.quaternion.z + w6 * (k1.dQuat.z + 2 * k2.dQuat.z + 2 * k3.dQuat.z + k4.dQuat.z),
    w: y0.quaternion.w + w6 * (k1.dQuat.w + 2 * k2.dQuat.w + 2 * k3.dQuat.w + k4.dQuat.w),
  });

  const nextAngVel: Vec3 = {
    x: y0.angularVelocity.x + w6 * (k1.dAngVel.x + 2 * k2.dAngVel.x + 2 * k3.dAngVel.x + k4.dAngVel.x),
    y: y0.angularVelocity.y + w6 * (k1.dAngVel.y + 2 * k2.dAngVel.y + 2 * k3.dAngVel.y + k4.dAngVel.y),
    z: y0.angularVelocity.z + w6 * (k1.dAngVel.z + 2 * k2.dAngVel.z + 2 * k3.dAngVel.z + k4.dAngVel.z),
  };

  const nextGimbal: GimbalAngles = {
    x: clamp(
      y0.gimbal.x + w6 * (k1.dGimbal.x + 2 * k2.dGimbal.x + 2 * k3.dGimbal.x + k4.dGimbal.x),
      -maxGimbalRad,
      maxGimbalRad,
    ),
    z: clamp(
      y0.gimbal.z + w6 * (k1.dGimbal.z + 2 * k2.dGimbal.z + 2 * k3.dGimbal.z + k4.dGimbal.z),
      -maxGimbalRad,
      maxGimbalRad,
    ),
  };

  const nextFuel = Math.max(
    0,
    y0.fuel + w6 * (k1.dFuel + 2 * k2.dFuel + 2 * k3.dFuel + k4.dFuel),
  );

  const nextEuler = quatToEulerYXZ(nextQuat);
  const terrainMax = options.terrain?.maxElevation;
  const checkSurface =
    !options.terrain || terrainMax === undefined || nextPos.y <= terrainMax + 1.5;

  const groundHeight = checkSurface
    ? evaluateContactGroundHeight(nextPos.x, nextPos.z, nextEuler.yaw, params, options)
    : -1e9;

  // Check landing leg plane contact with lunar surface
  if (checkSurface && nextPos.y <= groundHeight) {
    const denom = y0.position.y - nextPos.y;
    const alpha = denom > 1e-9 ? clamp((y0.position.y - groundHeight) / denom, 0, 1) : 1;

    const contactPos = lerpVec3(y0.position, nextPos, alpha);
    contactPos.y = groundHeight;
    const contactVel = lerpVec3(y0.velocity, nextVel, alpha);
    const contactFuel = lerp(y0.fuel, nextFuel, alpha);
    const contactTime = state.time + dt * alpha;
    const contactQuat = normalizeQuat({
      x: lerp(y0.quaternion.x, nextQuat.x, alpha),
      y: lerp(y0.quaternion.y, nextQuat.y, alpha),
      z: lerp(y0.quaternion.z, nextQuat.z, alpha),
      w: lerp(y0.quaternion.w, nextQuat.w, alpha),
    });
    const contactTilt = tiltDegFromQuat(contactQuat);
    const horizontalSpeed = Math.hypot(contactVel.x, contactVel.z);
    const terrainSlopeDeg = options.terrain
      ? options.terrain.getSlopeDeg(contactPos.x, contactPos.z)
      : 0;
    const boulderClearanceM = options.terrain
      ? options.terrain.getNearestBoulderDistance(contactPos.x, contactPos.z)
      : Infinity;
    const safe =
      Math.abs(contactVel.y) <= 2.0 &&
      horizontalSpeed <= 0.5 &&
      contactTilt <= 5.0 &&
      terrainSlopeDeg <= 10.0 &&
      boulderClearanceM >= params.legSpan * 0.5;

    return {
      time: contactTime,
      position: contactPos,
      velocity: contactVel,
      quaternion: contactQuat,
      euler: quatToEulerYXZ(contactQuat),
      angularVelocity: { x: 0, y: 0, z: 0 },
      gimbal: { x: 0, z: 0 },
      fuel: contactFuel,
      mass: params.dryMass + contactFuel,
      throttle: 0,
      thrust: 0,
      tiltDeg: contactTilt,
      engineOn: false,
      landed: true,
      aborted: Boolean(control.engineCutoff && !safe),
      touchdown: {
        time: contactTime,
        position: { ...contactPos },
        velocity: { ...contactVel },
        horizontalSpeed,
        tiltDeg: contactTilt,
        fuel: contactFuel,
        groundHeight,
        terrainSlopeDeg,
        boulderClearanceM,
        safe,
      },
    };
  }

  const { throttle, thrust, engineOn } = resolveEffectiveThrust(
    nextFuel,
    control,
    params,
    thrustMultiplier,
  );

  return {
    time: state.time + dt,
    position: nextPos,
    velocity: nextVel,
    quaternion: nextQuat,
    euler: nextEuler,
    angularVelocity: nextAngVel,
    gimbal: nextGimbal,
    fuel: nextFuel,
    mass: params.dryMass + nextFuel,
    throttle,
    thrust,
    tiltDeg: tiltDegFromQuat(nextQuat),
    engineOn,
    landed: false,
    aborted: Boolean(control.engineCutoff),
    touchdown: null,
  };
}
