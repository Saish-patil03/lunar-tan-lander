import { create } from 'zustand';
import {
  DEFAULT_LANDER_PARAMS,
  LanderState,
  PHYSICS_DT,
  createInitialLanderState,
  stepPhysics,
} from '../sim/physics';
import {
  GncControlMode,
  GncPhase,
  GncState,
  ManualFlightCommand,
  TerminalHoverStatus,
  applyImuDriftMeasurement,
  createInitialGncState,
  integrateVisionDecision,
  retargetLandingZone,
  setGncControlMode,
  stepGnc,
  triggerAbortToOrbit,
} from '../sim/gnc';
import {
  DEFAULT_LUNAR_SITE,
  LunarLandingSite,
} from '../sim/lunarSites';
import {
  LunarTerrainData,
  TerrainSiteProfile,
  generateLunarTerrain,
  injectBoulderAt,
  loadTerrainFromPngFile,
} from '../sim/terrain';

function profileFromSite(site: LunarLandingSite): TerrainSiteProfile {
  return {
    biome: site.biome,
    roughnessScale: site.roughnessScale,
    craterCount: site.craterCount,
    boulderCount: site.boulderCount,
    regolithRgb: site.regolithRgb,
  };
}
import { NadirSensorFrame } from '../sim/nadirCamera';
import { VisionOutput } from '../vision/hazardPipeline';
import { VisionWorkerClient } from '../vision/visionWorkerClient';
import { MonteCarloReport } from '../sim/monteCarlo';
import type {
  MonteCarloWorkerRequest,
  MonteCarloWorkerResponse,
} from '../workers/monteCarloWorker';

export type CameraViewMode = 'chase' | 'overview' | 'globe' | 'pad' | 'onboard';
export type LightingMode = 'south_pole' | 'full_moon';

export interface TelemetrySample {
  time: number;
  altitude: number;
  vy: number;
  horizontalSpeed: number;
  tiltDeg: number;
  throttlePct: number;
  fuelKg: number;
}

export interface FaultInjectionState {
  thrustLoss20: boolean;
  highSensorNoise: boolean;
  surpriseBoulderSpawned: boolean;
  plumeDustOcclusion: boolean;
  imuDrift: boolean;
}

export interface TelemetrySnapshot {
  time: number;
  phase: GncPhase;
  controlMode: GncControlMode;
  manualCommand: ManualFlightCommand;
  terminalHoverStatus: TerminalHoverStatus;
  atoTriggered: boolean;
  atoReason: string | null;
  atoOrbitAchieved: boolean;
  autoAtoEnabled: boolean;
  atoRecommendedReason: string | null;
  imuDriftErrorDeg: number;
  dustOccluded: boolean;
  reachabilityRadiusM: number;
  altitude: number;
  agl: number;
  x: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  horizontalSpeed: number;
  tiltDeg: number;
  throttle: number;
  thrust: number;
  fuel: number;
  mass: number;
  deltaVRemaining: number;
  targetX: number;
  targetZ: number;
  originalTargetX: number;
  originalTargetZ: number;
  distanceToTarget: number;
  targetSlopeDeg: number;
  targetBoulderClearanceM: number;
  divertFeasible: boolean;
  divertTriggered: boolean;
  autonomyEnabled: boolean;
  targetLocked: boolean;
  visionConfidence: number;
  visionConfirmCount: number;
  visionRequiredConfirmations: number;
  visionDivertTriggered: boolean;
  safePixelCount: number;
  hazardPixelCount: number;
  landed: boolean;
  safeTouchdown: boolean | null;
  touchdownSlopeDeg: number | null;
  touchdownClearanceM: number | null;
  isCustomDem: boolean;
  nadirRangeM: number | null;
  terrainSeed: number;
  history: TelemetrySample[];
}

export interface SimTransientBuffer {
  terrain: LunarTerrainData;
  lander: LanderState;
  gnc: GncState;
  accumulator: number;
  lastTelemetryPublishMs: number;
  autonomyEnabled: boolean;
  simSpeed: 1 | 2;
  lunarPhaseDeg: number;
  phaseOrbiting: boolean;
  faults: FaultInjectionState;
  imuDriftStartTime: number | null;
  forceSensorRefresh: boolean;
  history: TelemetrySample[];
  latestNadirFrame: NadirSensorFrame | null;
  latestVisionResult: VisionOutput | null;
  nadirFrameListeners: Set<(frame: NadirSensorFrame) => void>;
  visionListeners: Set<(result: VisionOutput) => void>;
  invalidateScene: (() => void) | null;
}

const MAX_HISTORY_SAMPLES = 90;

function makeTelemetrySample(
  lander: LanderState,
  agl: number,
): TelemetrySample {
  return {
    time: lander.time,
    altitude: agl,
    vy: lander.velocity.y,
    horizontalSpeed: Math.hypot(lander.velocity.x, lander.velocity.z),
    tiltDeg: lander.tiltDeg,
    throttlePct: lander.throttle * 100,
    fuelKg: lander.fuel,
  };
}

function buildTelemetrySnapshot(
  lander: LanderState,
  gnc: GncState,
  terrain: LunarTerrainData,
  latestNadir: NadirSensorFrame | null,
  latestVision: VisionOutput | null,
  history: TelemetrySample[],
): TelemetrySnapshot {
  const horizontalSpeed = Math.hypot(lander.velocity.x, lander.velocity.z);
  const distanceToTarget = Math.hypot(
    lander.position.x - gnc.target.x,
    lander.position.z - gnc.target.z,
  );
  const localGroundY = terrain.getElevation(lander.position.x, lander.position.z);
  const agl = Math.max(0, lander.position.y - localGroundY);

  return {
    time: lander.time,
    phase: gnc.phase,
    controlMode: gnc.controlMode,
    manualCommand: { ...gnc.manualCommand },
    terminalHoverStatus: gnc.terminalHoverStatus,
    atoTriggered: gnc.atoTriggered,
    atoReason: gnc.atoReason,
    atoOrbitAchieved: gnc.atoOrbitAchieved,
    autoAtoEnabled: gnc.autoAtoEnabled,
    atoRecommendedReason: gnc.atoRecommendedReason,
    imuDriftErrorDeg: gnc.imuDriftErrorDeg,
    dustOccluded: gnc.dustOccluded,
    reachabilityRadiusM: gnc.reachability.maxReachM,
    altitude: Math.max(0, lander.position.y - gnc.target.groundY),
    agl,
    x: lander.position.x,
    z: lander.position.z,
    vx: lander.velocity.x,
    vy: lander.velocity.y,
    vz: lander.velocity.z,
    horizontalSpeed,
    tiltDeg: lander.tiltDeg,
    throttle: lander.throttle,
    thrust: lander.thrust,
    fuel: lander.fuel,
    mass: lander.mass,
    deltaVRemaining: gnc.deltaVRemaining,
    targetX: gnc.target.x,
    targetZ: gnc.target.z,
    originalTargetX: gnc.originalTarget.x,
    originalTargetZ: gnc.originalTarget.z,
    distanceToTarget,
    targetSlopeDeg: terrain.getSlopeDeg(gnc.target.x, gnc.target.z),
    targetBoulderClearanceM: terrain.getNearestBoulderDistance(gnc.target.x, gnc.target.z),
    divertFeasible: gnc.divertFeasible,
    divertTriggered: gnc.divertCount > 0,
    autonomyEnabled: gnc.vision.autonomyEnabled,
    targetLocked: gnc.vision.targetLocked,
    visionConfidence: latestVision ? latestVision.confidence : gnc.vision.lastConfidence,
    visionConfirmCount: gnc.vision.confirmCount,
    visionRequiredConfirmations: gnc.vision.requiredConfirmations,
    visionDivertTriggered: latestVision ? latestVision.divertTriggered : false,
    safePixelCount: latestVision ? latestVision.safePixelCount : 0,
    hazardPixelCount: latestVision ? latestVision.hazardPixelCount : 0,
    landed: lander.landed,
    safeTouchdown: lander.touchdown ? lander.touchdown.safe : null,
    touchdownSlopeDeg: lander.touchdown ? lander.touchdown.terrainSlopeDeg : null,
    touchdownClearanceM: lander.touchdown ? lander.touchdown.boulderClearanceM : null,
    isCustomDem: terrain.isCustomDem,
    nadirRangeM: latestNadir ? latestNadir.centerRangeM : null,
    terrainSeed: terrain.seed,
    history: [...history],
  };
}

function snapshotFromBuf(buf: SimTransientBuffer): TelemetrySnapshot {
  return buildTelemetrySnapshot(
    buf.lander,
    buf.gnc,
    buf.terrain,
    buf.latestNadirFrame,
    buf.latestVisionResult,
    buf.history,
  );
}

function createFreshTransient(
  terrain?: LunarTerrainData,
  prev?: SimTransientBuffer,
): SimTransientBuffer {
  const activeTerrain = terrain ?? generateLunarTerrain();
  const initialGroundY = activeTerrain.getElevation(0, 0);
  const autonomyEnabled = prev ? prev.autonomyEnabled : true;
  const simSpeed = prev ? prev.simSpeed : 1;
  const lander = createInitialLanderState({
    position: { x: 280, y: 600, z: 0 },
    velocity: { x: -45, y: -15, z: 0 },
  });
  const gnc = createInitialGncState(
    { x: 0, z: 0, groundY: initialGroundY },
    lander.fuel,
    DEFAULT_LANDER_PARAMS,
    autonomyEnabled,
  );
  const agl = Math.max(0, lander.position.y - activeTerrain.getElevation(lander.position.x, lander.position.z));

  return {
    terrain: activeTerrain,
    lander,
    gnc,
    accumulator: 0,
    lastTelemetryPublishMs: 0,
    autonomyEnabled,
    simSpeed,
    lunarPhaseDeg: prev ? prev.lunarPhaseDeg : 22,
    phaseOrbiting: prev ? prev.phaseOrbiting : true,
    faults: {
      thrustLoss20: false,
      highSensorNoise: false,
      surpriseBoulderSpawned: false,
      plumeDustOcclusion: false,
      imuDrift: false,
    },
    imuDriftStartTime: null,
    forceSensorRefresh: true,
    history: [makeTelemetrySample(lander, agl)],
    latestNadirFrame: null,
    latestVisionResult: null,
    nadirFrameListeners: prev ? prev.nadirFrameListeners : new Set(),
    visionListeners: prev ? prev.visionListeners : new Set(),
    invalidateScene: prev ? prev.invalidateScene : null,
  };
}

export const simTransientRef: { current: SimTransientBuffer } = {
  current: createFreshTransient(
    generateLunarTerrain(DEFAULT_LUNAR_SITE.seed, undefined, profileFromSite(DEFAULT_LUNAR_SITE)),
  ),
};

let visionClientSingleton: VisionWorkerClient | null = null;
let mcWorkerSingleton: Worker | null = null;

function getVisionClient(): VisionWorkerClient {
  if (!visionClientSingleton) {
    visionClientSingleton = new VisionWorkerClient((result) => {
      const buf = simTransientRef.current;
      buf.latestVisionResult = result;
      buf.visionListeners.forEach((cb) => cb(result));

      const prevDivertCount = buf.gnc.divertCount;
      buf.gnc = integrateVisionDecision(
        buf.gnc,
        buf.lander,
        result,
        (x, z) => buf.terrain.getElevation(x, z),
      );

      if (buf.gnc.divertCount > prevDivertCount) {
        buf.invalidateScene?.();
        useSimStore.setState({
          telemetry: buildTelemetrySnapshot(
            buf.lander,
            buf.gnc,
            buf.terrain,
            buf.latestNadirFrame,
            buf.latestVisionResult,
            buf.history,
          ),
        });
      }
    });
  }
  return visionClientSingleton;
}

export function publishNadirFrame(frame: NadirSensorFrame): void {
  const buf = simTransientRef.current;
  buf.latestNadirFrame = frame;
  buf.nadirFrameListeners.forEach((cb) => cb(frame));

  const agl = Math.max(
    0,
    buf.lander.position.y - buf.terrain.getElevation(buf.lander.position.x, buf.lander.position.z),
  );
  getVisionClient().submitFrame(
    frame,
    buf.lander,
    buf.gnc.target,
    buf.gnc.originalTarget,
    buf.gnc.deltaVRemaining,
    agl,
  );
}

export interface SimStore {
  running: boolean;
  ecoMode: boolean;
  autonomyEnabled: boolean;
  simSpeed: 1 | 2;
  cameraMode: CameraViewMode;
  lightingMode: LightingMode;
  lunarPhaseDeg: number;
  phaseOrbiting: boolean;
  moonTextureStatus: 'idle' | 'loading' | 'ready' | 'error';
  landingSite: LunarLandingSite;
  terrainVersion: number;
  demError: string | null;
  faults: FaultInjectionState;
  telemetry: TelemetrySnapshot;
  mcRunning: boolean;
  mcProgress: { completed: number; total: number } | null;
  mcReport: MonteCarloReport | null;
  mcModalOpen: boolean;
  setRunning: (running: boolean) => void;
  toggleRunning: () => void;
  toggleEcoMode: () => void;
  toggleSimSpeed: () => void;
  toggleAutonomy: () => void;
  setAutonomyEnabled: (enabled: boolean) => void;
  toggleControlMode: () => void;
  setManualCommand: (patch: Partial<ManualFlightCommand>) => void;
  triggerAtoEscape: (reason?: string) => void;
  toggleAutoAto: () => void;
  setCameraMode: (mode: CameraViewMode) => void;
  toggleLightingMode: () => void;
  setLunarPhaseDeg: (deg: number) => void;
  togglePhaseOrbiting: () => void;
  setMoonTextureStatus: (status: 'idle' | 'loading' | 'ready' | 'error') => void;
  resetSimulation: () => void;
  selectLandingSite: (site: LunarLandingSite) => void;
  setLocalLandingTarget: (targetX: number, targetZ: number) => void;
  setTerrainSeed: (seed: number) => void;
  randomizeTerrainSeed: () => void;
  resetProceduralTerrain: () => void;
  loadCustomDemFile: (file: File) => Promise<void>;
  triggerDivert: (targetX: number, targetZ: number) => void;
  spawnSurpriseBoulderAtTarget: () => void;
  toggleThrustLoss20: () => void;
  toggleHighSensorNoise: () => void;
  togglePlumeDustOcclusion: () => void;
  toggleImuDrift: () => void;
  runMonteCarloVerification: () => void;
  closeMcModal: () => void;
  openMcModal: () => void;
  advanceSimulationFrame: (frameDeltaSec: number, nowMs: number) => void;
}

export const useSimStore = create<SimStore>((set, get) => ({
  running: false,
  ecoMode: true,
  autonomyEnabled: true,
  simSpeed: 1,
  cameraMode: 'chase',
  lightingMode: 'south_pole',
  lunarPhaseDeg: 22,
  phaseOrbiting: true,
  moonTextureStatus: 'idle',
  landingSite: DEFAULT_LUNAR_SITE,
  terrainVersion: 0,
  demError: null,
  faults: { ...simTransientRef.current.faults },
  telemetry: buildTelemetrySnapshot(
    simTransientRef.current.lander,
    simTransientRef.current.gnc,
    simTransientRef.current.terrain,
    simTransientRef.current.latestNadirFrame,
    simTransientRef.current.latestVisionResult,
    simTransientRef.current.history,
  ),
  mcRunning: false,
  mcProgress: null,
  mcReport: null,
  mcModalOpen: false,

  setRunning: (running) => set({ running }),

  toggleRunning: () =>
    set((state) => {
      if (simTransientRef.current.lander.landed) {
        return { running: false };
      }
      return { running: !state.running };
    }),

  toggleEcoMode: () => set((state) => ({ ecoMode: !state.ecoMode })),

  toggleSimSpeed: () =>
    set((state) => {
      const next: 1 | 2 = state.simSpeed === 1 ? 2 : 1;
      simTransientRef.current.simSpeed = next;
      return { simSpeed: next };
    }),

  toggleAutonomy: () => {
    const next = !get().autonomyEnabled;
    get().setAutonomyEnabled(next);
  },

  setAutonomyEnabled: (enabled) => {
    const buf = simTransientRef.current;
    buf.autonomyEnabled = enabled;
    buf.gnc = {
      ...buf.gnc,
      vision: {
        ...buf.gnc.vision,
        autonomyEnabled: enabled,
      },
    };
    set({
      autonomyEnabled: enabled,
      telemetry: buildTelemetrySnapshot(
        buf.lander,
        buf.gnc,
        buf.terrain,
        buf.latestNadirFrame,
        buf.latestVisionResult,
        buf.history,
      ),
    });
  },

  toggleControlMode: () => {
    const buf = simTransientRef.current;
    if (buf.lander.landed || buf.gnc.phase === 'ABORT') return;
    const nextMode: 'auto' | 'manual' = buf.gnc.controlMode === 'manual' ? 'auto' : 'manual';
    buf.gnc = setGncControlMode(
      buf.gnc,
      nextMode,
      buf.lander,
      DEFAULT_LANDER_PARAMS,
      (x, z) => buf.terrain.getElevation(x, z),
    );
    set({
      telemetry: snapshotFromBuf(buf),
    });
    buf.invalidateScene?.();
  },

  setManualCommand: (patch) => {
    const buf = simTransientRef.current;
    buf.gnc = {
      ...buf.gnc,
      manualCommand: {
        pitchDeg:
          patch.pitchDeg !== undefined
            ? Math.max(-35, Math.min(35, patch.pitchDeg))
            : buf.gnc.manualCommand.pitchDeg,
        rollDeg:
          patch.rollDeg !== undefined
            ? Math.max(-35, Math.min(35, patch.rollDeg))
            : buf.gnc.manualCommand.rollDeg,
        throttle:
          patch.throttle !== undefined
            ? Math.max(DEFAULT_LANDER_PARAMS.minThrottle, Math.min(1, patch.throttle))
            : buf.gnc.manualCommand.throttle,
      },
    };
    set({
      telemetry: snapshotFromBuf(buf),
    });
  },

  triggerAtoEscape: (reason = 'MANUAL FLIGHT DIRECTOR ATO') => {
    const buf = simTransientRef.current;
    if (buf.lander.landed || buf.gnc.phase === 'ABORT') return;
    buf.gnc = triggerAbortToOrbit(buf.gnc, buf.lander.time, reason);
    set({
      running: true,
      telemetry: snapshotFromBuf(buf),
    });
    buf.invalidateScene?.();
  },

  toggleAutoAto: () => {
    const buf = simTransientRef.current;
    buf.gnc = {
      ...buf.gnc,
      autoAtoEnabled: !buf.gnc.autoAtoEnabled,
    };
    set({
      telemetry: snapshotFromBuf(buf),
    });
  },

  setCameraMode: (cameraMode) => {
    set({ cameraMode });
    simTransientRef.current.invalidateScene?.();
  },

  toggleLightingMode: () => {
    set((state) => ({
      lightingMode: state.lightingMode === 'south_pole' ? 'full_moon' : 'south_pole',
    }));
    const buf = simTransientRef.current;
    buf.forceSensorRefresh = true;
    buf.invalidateScene?.();
  },

  setLunarPhaseDeg: (deg) => {
    const wrapped = ((deg % 360) + 360) % 360;
    simTransientRef.current.lunarPhaseDeg = wrapped;
    simTransientRef.current.phaseOrbiting = false;
    set({ lunarPhaseDeg: wrapped, phaseOrbiting: false });
    simTransientRef.current.invalidateScene?.();
  },

  togglePhaseOrbiting: () =>
    set((state) => {
      const next = !state.phaseOrbiting;
      simTransientRef.current.phaseOrbiting = next;
      const syncedDeg = Math.round(simTransientRef.current.lunarPhaseDeg);
      if (next) {
        simTransientRef.current.invalidateScene?.();
      }
      return { phaseOrbiting: next, lunarPhaseDeg: syncedDeg };
    }),

  setMoonTextureStatus: (moonTextureStatus) => set({ moonTextureStatus }),

  resetSimulation: () => {
    visionClientSingleton?.reset();
    const prevBuf = simTransientRef.current;
    const site = get().landingSite;
    // Strip any previously spawned surprise boulders when resetting clean
    const baseTerrain = prevBuf.faults.surpriseBoulderSpawned
      ? generateLunarTerrain(prevBuf.terrain.seed, undefined, profileFromSite(site))
      : prevBuf.terrain;
    const fresh = createFreshTransient(baseTerrain, prevBuf);
    simTransientRef.current = fresh;
    set((state) => ({
      running: false,
      terrainVersion: prevBuf.faults.surpriseBoulderSpawned
        ? state.terrainVersion + 1
        : state.terrainVersion,
      faults: { ...fresh.faults },
      telemetry: buildTelemetrySnapshot(
        fresh.lander,
        fresh.gnc,
        fresh.terrain,
        null,
        null,
        fresh.history,
      ),
    }));
    fresh.invalidateScene?.();
  },

  selectLandingSite: (site) => {
    visionClientSingleton?.reset();
    const prevBuf = simTransientRef.current;
    const terrain = generateLunarTerrain(site.seed, undefined, profileFromSite(site));
    const fresh = createFreshTransient(terrain, prevBuf);
    simTransientRef.current = fresh;
    set((state) => ({
      running: false,
      landingSite: site,
      terrainVersion: state.terrainVersion + 1,
      demError: null,
      faults: { ...fresh.faults },
      telemetry: buildTelemetrySnapshot(
        fresh.lander,
        fresh.gnc,
        fresh.terrain,
        null,
        null,
        fresh.history,
      ),
    }));
    fresh.invalidateScene?.();
  },

  setLocalLandingTarget: (targetX, targetZ) => {
    const buf = simTransientRef.current;
    if (buf.lander.landed) return;
    const clampedX = Math.max(-340, Math.min(340, targetX));
    const clampedZ = Math.max(-340, Math.min(340, targetZ));
    const groundY = buf.terrain.getElevation(clampedX, clampedZ);
    const chosenTarget = { x: clampedX, z: clampedZ, groundY };

    if (buf.lander.time < 0.05) {
      buf.gnc = createInitialGncState(
        chosenTarget,
        buf.lander.fuel,
        DEFAULT_LANDER_PARAMS,
        buf.autonomyEnabled,
      );
      buf.gnc.vision = {
        ...buf.gnc.vision,
        targetLocked: false,
        confirmCount: 0,
      };
    } else {
      buf.gnc = retargetLandingZone(buf.gnc, chosenTarget);
    }
    buf.forceSensorRefresh = true;
    set({
      telemetry: snapshotFromBuf(buf),
    });
    buf.invalidateScene?.();
  },

  setTerrainSeed: (seed: number) => {
    visionClientSingleton?.reset();
    const prevBuf = simTransientRef.current;
    const site = get().landingSite;
    const terrain = generateLunarTerrain(seed >>> 0, undefined, profileFromSite(site));
    const fresh = createFreshTransient(terrain, prevBuf);
    simTransientRef.current = fresh;
    set((state) => ({
      running: false,
      terrainVersion: state.terrainVersion + 1,
      demError: null,
      faults: { ...fresh.faults },
      telemetry: buildTelemetrySnapshot(
        fresh.lander,
        fresh.gnc,
        fresh.terrain,
        null,
        null,
        fresh.history,
      ),
    }));
    fresh.invalidateScene?.();
  },

  randomizeTerrainSeed: () => {
    const prevSeed = simTransientRef.current.terrain.seed;
    const nextSeed = (prevSeed + 7919 + Math.floor(Math.random() * 10000)) >>> 0;
    get().setTerrainSeed(nextSeed);
  },

  resetProceduralTerrain: () => {
    get().setTerrainSeed(get().landingSite.seed);
  },

  loadCustomDemFile: async (file) => {
    try {
      const terrain = await loadTerrainFromPngFile(file);
      visionClientSingleton?.reset();
      const prevBuf = simTransientRef.current;
      const fresh = createFreshTransient(terrain, prevBuf);
      simTransientRef.current = fresh;
      set((state) => ({
        running: false,
        terrainVersion: state.terrainVersion + 1,
        demError: null,
        faults: { ...fresh.faults },
        telemetry: buildTelemetrySnapshot(
          fresh.lander,
          fresh.gnc,
          fresh.terrain,
          null,
          null,
          fresh.history,
        ),
      }));
      fresh.invalidateScene?.();
    } catch (err) {
      set({
        demError: err instanceof Error ? err.message : 'Failed to load custom DEM PNG',
      });
    }
  },

  triggerDivert: (targetX, targetZ) => {
    const buf = simTransientRef.current;
    const groundY = buf.terrain.getElevation(targetX, targetZ);
    buf.gnc = retargetLandingZone(buf.gnc, { x: targetX, z: targetZ, groundY });
    set({
      telemetry: buildTelemetrySnapshot(
        buf.lander,
        buf.gnc,
        buf.terrain,
        buf.latestNadirFrame,
        buf.latestVisionResult,
        buf.history,
      ),
    });
    buf.invalidateScene?.();
  },

  spawnSurpriseBoulderAtTarget: () => {
    const buf = simTransientRef.current;
    const tx = buf.gnc.target.x;
    const tz = buf.gnc.target.z;
    buf.terrain = injectBoulderAt(buf.terrain, tx, tz, 3.6);
    buf.faults.surpriseBoulderSpawned = true;
    buf.forceSensorRefresh = true;
    set((state) => ({
      terrainVersion: state.terrainVersion + 1,
      faults: { ...buf.faults },
      telemetry: buildTelemetrySnapshot(
        buf.lander,
        buf.gnc,
        buf.terrain,
        buf.latestNadirFrame,
        buf.latestVisionResult,
        buf.history,
      ),
    }));
    buf.invalidateScene?.();
  },

  toggleThrustLoss20: () => {
    const buf = simTransientRef.current;
    buf.faults.thrustLoss20 = !buf.faults.thrustLoss20;
    set({ faults: { ...buf.faults } });
  },

  toggleHighSensorNoise: () => {
    const buf = simTransientRef.current;
    buf.faults.highSensorNoise = !buf.faults.highSensorNoise;
    buf.forceSensorRefresh = true;
    set({ faults: { ...buf.faults } });
    buf.invalidateScene?.();
  },

  togglePlumeDustOcclusion: () => {
    const buf = simTransientRef.current;
    buf.faults.plumeDustOcclusion = !buf.faults.plumeDustOcclusion;
    buf.forceSensorRefresh = true;
    set({
      faults: { ...buf.faults },
      telemetry: snapshotFromBuf(buf),
    });
    buf.invalidateScene?.();
  },

  toggleImuDrift: () => {
    const buf = simTransientRef.current;
    const next = !buf.faults.imuDrift;
    buf.faults.imuDrift = next;
    buf.imuDriftStartTime = next ? buf.lander.time : null;
    if (!next) {
      buf.gnc = { ...buf.gnc, imuDriftErrorDeg: 0 };
    }
    set({
      faults: { ...buf.faults },
      telemetry: snapshotFromBuf(buf),
    });
    buf.invalidateScene?.();
  },

  runMonteCarloVerification: () => {
    if (get().mcRunning) return;
    set({
      mcRunning: true,
      mcProgress: { completed: 0, total: 50 },
      mcModalOpen: true,
    });

    if (typeof Worker !== 'undefined') {
      if (!mcWorkerSingleton) {
        mcWorkerSingleton = new Worker(
          new URL('../workers/monteCarloWorker.ts', import.meta.url),
          { type: 'module' },
        );
      }
      mcWorkerSingleton.onmessage = (ev: MessageEvent<MonteCarloWorkerResponse>) => {
        const msg = ev.data;
        if (msg.type === 'PROGRESS') {
          set({ mcProgress: { completed: msg.completed, total: msg.total } });
        } else if (msg.type === 'COMPLETE') {
          set({
            mcRunning: false,
            mcProgress: { completed: msg.report.missionCount, total: msg.report.missionCount },
            mcReport: msg.report,
          });
        }
      };
      mcWorkerSingleton.onerror = () => {
        set({ mcRunning: false });
      };

      const req: MonteCarloWorkerRequest = {
        type: 'RUN_MONTE_CARLO',
        missionCount: 50,
        baseSeed: simTransientRef.current.terrain.seed,
      };
      mcWorkerSingleton.postMessage(req);
    }
  },

  closeMcModal: () => set({ mcModalOpen: false }),
  openMcModal: () => set({ mcModalOpen: true }),

  advanceSimulationFrame: (frameDeltaSec, nowMs) => {
    const state = get();
    if (!state.running) return;

    const buf = simTransientRef.current;
    if (buf.lander.landed) {
      set({
        running: false,
        telemetry: buildTelemetrySnapshot(
          buf.lander,
          buf.gnc,
          buf.terrain,
          buf.latestNadirFrame,
          buf.latestVisionResult,
          buf.history,
        ),
      });
      return;
    }

    const clampedDelta = Math.min(frameDeltaSec, 0.1) * buf.simSpeed;
    buf.accumulator += clampedDelta;

    const thrustMultiplier = buf.faults.thrustLoss20 ? 0.8 : 1.0;

    while (buf.accumulator >= PHYSICS_DT && !buf.lander.landed) {
      const localAgl = Math.max(
        0,
        buf.lander.position.y - buf.terrain.getElevation(buf.lander.position.x, buf.lander.position.z),
      );
      const dustNow =
        buf.faults.plumeDustOcclusion && buf.lander.engineOn && localAgl < 30;

      let gncLanderInput = buf.lander;
      let imuBiasDeg = 0;
      if (buf.faults.imuDrift) {
        const startT = buf.imuDriftStartTime ?? buf.lander.time;
        buf.imuDriftStartTime = startT;
        const elapsed = Math.max(0, buf.lander.time - startT);
        const visionAided = buf.gnc.vision.autonomyEnabled && !dustNow && localAgl > 12;
        const imuResult = applyImuDriftMeasurement(buf.lander, elapsed, visionAided);
        gncLanderInput = imuResult.measuredLander;
        imuBiasDeg = imuResult.biasDeg;
      }

      const stepOut = stepGnc(
        gncLanderInput,
        buf.gnc,
        DEFAULT_LANDER_PARAMS,
        undefined,
        { imuDriftErrorDeg: imuBiasDeg, dustOccluded: dustNow },
      );
      buf.gnc = stepOut.gncState;
      buf.lander = stepPhysics(
        buf.lander,
        stepOut.control,
        PHYSICS_DT,
        DEFAULT_LANDER_PARAMS,
        { terrain: buf.terrain, thrustMultiplier },
      );
      buf.accumulator -= PHYSICS_DT;
    }

    if (buf.lander.landed) {
      buf.gnc = stepGnc(buf.lander, buf.gnc, DEFAULT_LANDER_PARAMS).gncState;
      const agl = Math.max(
        0,
        buf.lander.position.y - buf.terrain.getElevation(buf.lander.position.x, buf.lander.position.z),
      );
      buf.history.push(makeTelemetrySample(buf.lander, agl));
      if (buf.history.length > MAX_HISTORY_SAMPLES) buf.history.shift();
      set({
        running: false,
        telemetry: buildTelemetrySnapshot(
          buf.lander,
          buf.gnc,
          buf.terrain,
          buf.latestNadirFrame,
          buf.latestVisionResult,
          buf.history,
        ),
      });
      buf.invalidateScene?.();
      return;
    }

    buf.invalidateScene?.();

    // Publish React UI telemetry + chart history at 10 Hz (every 100 ms)
    if (nowMs - buf.lastTelemetryPublishMs >= 100) {
      buf.lastTelemetryPublishMs = nowMs;
      const agl = Math.max(
        0,
        buf.lander.position.y - buf.terrain.getElevation(buf.lander.position.x, buf.lander.position.z),
      );
      buf.history.push(makeTelemetrySample(buf.lander, agl));
      if (buf.history.length > MAX_HISTORY_SAMPLES) buf.history.shift();

      set({
        telemetry: buildTelemetrySnapshot(
          buf.lander,
          buf.gnc,
          buf.terrain,
          buf.latestNadirFrame,
          buf.latestVisionResult,
          buf.history,
        ),
      });
    }
  },
}));

export function getCappedPixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return Math.min(window.devicePixelRatio || 1, 1.5);
}
