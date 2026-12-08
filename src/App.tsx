import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Pause, Play, RotateCcw } from 'lucide-react';
import { CameraViewMode, useSimStore } from './state/simStore';
import { formatLatLon } from './sim/lunarSites';
import { DEFAULT_LANDER_PARAMS } from './sim/physics';
import { LunarScene } from './components/LunarScene';
import { EarthLaunchPhase } from './components/EarthLaunchPhase';
import { LunarOrbitSitePhase, TliTransferPhase } from './components/OrbitalTransferPhases';
import { NadirSensorPreview } from './components/NadirSensorPreview';
import { TelemetrySparklines } from './components/TelemetrySparklines';
import { FlightReadinessModal } from './components/FlightReadinessModal';
import { GncPhase, TerminalHoverStatus } from './sim/gnc';

type MissionPhaseId = 'launch' | 'tli' | 'llo' | 'landing';

const MISSION_PHASES: { id: MissionPhaseId; label: string }[] = [
  { id: 'launch', label: '1. Earth Launch' },
  { id: 'tli', label: '2. TLI Transfer' },
  { id: 'llo', label: '3. Lunar Orbit & Pick Site' },
  { id: 'landing', label: '4. TRN Lunar Landing' },
];

const PHASE_LABELS: Record<GncPhase, string> = {
  BRAKING: 'Braking',
  HAZARD_DETECTION: 'Hazard Scan',
  DIVERT_APPROACH: 'Divert',
  TERMINAL_DESCENT: 'Terminal',
  MANUAL: 'Manual',
  ATO: 'ATO Escape',
  LANDED: 'Touchdown',
  ABORT: 'Abort',
};

const PHASE_DOT_COLOR: Record<GncPhase, string> = {
  BRAKING: 'bg-amber-400',
  HAZARD_DETECTION: 'bg-sky-400',
  DIVERT_APPROACH: 'bg-indigo-400',
  TERMINAL_DESCENT: 'bg-emerald-400',
  MANUAL: 'bg-white',
  ATO: 'bg-rose-500',
  LANDED: 'bg-emerald-400',
  ABORT: 'bg-rose-500',
};

const HOVER_LABELS: Record<TerminalHoverStatus, string> = {
  PENDING: '15m Check Queued',
  HOVER_CHECKING: '15m Hover Check...',
  RETARGETING: '15m Hover Hop',
  VERIFIED: '15m Verified',
  INERTIAL_HOLD: 'Inertial Hold',
};

const CAMERA_MODES: { id: CameraViewMode; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'overview', label: 'Orbital' },
  { id: 'globe', label: 'Full Moon' },
  { id: 'pad', label: 'Pad' },
  { id: 'onboard', label: 'Onboard' },
];

export function App() {
  const running = useSimStore((s) => s.running);
  const ecoMode = useSimStore((s) => s.ecoMode);
  const simSpeed = useSimStore((s) => s.simSpeed);
  const autonomyEnabled = useSimStore((s) => s.autonomyEnabled);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const lightingMode = useSimStore((s) => s.lightingMode);
  const lunarPhaseDeg = useSimStore((s) => s.lunarPhaseDeg);
  const phaseOrbiting = useSimStore((s) => s.phaseOrbiting);
  const landingSite = useSimStore((s) => s.landingSite);
  const demError = useSimStore((s) => s.demError);
  const faults = useSimStore((s) => s.faults);
  const telemetry = useSimStore((s) => s.telemetry);
  const mcRunning = useSimStore((s) => s.mcRunning);
  const mcProgress = useSimStore((s) => s.mcProgress);
  const mcReport = useSimStore((s) => s.mcReport);
  const mcModalOpen = useSimStore((s) => s.mcModalOpen);

  const toggleRunning = useSimStore((s) => s.toggleRunning);
  const toggleEcoMode = useSimStore((s) => s.toggleEcoMode);
  const toggleSimSpeed = useSimStore((s) => s.toggleSimSpeed);
  const toggleAutonomy = useSimStore((s) => s.toggleAutonomy);
  const toggleControlMode = useSimStore((s) => s.toggleControlMode);
  const setManualCommand = useSimStore((s) => s.setManualCommand);
  const triggerAtoEscape = useSimStore((s) => s.triggerAtoEscape);
  const toggleAutoAto = useSimStore((s) => s.toggleAutoAto);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const toggleLightingMode = useSimStore((s) => s.toggleLightingMode);
  const setLunarPhaseDeg = useSimStore((s) => s.setLunarPhaseDeg);
  const togglePhaseOrbiting = useSimStore((s) => s.togglePhaseOrbiting);
  const resetSimulation = useSimStore((s) => s.resetSimulation);
  const randomizeTerrainSeed = useSimStore((s) => s.randomizeTerrainSeed);
  const resetProceduralTerrain = useSimStore((s) => s.resetProceduralTerrain);
  const loadCustomDemFile = useSimStore((s) => s.loadCustomDemFile);
  const spawnSurpriseBoulderAtTarget = useSimStore(
    (s) => s.spawnSurpriseBoulderAtTarget,
  );
  const toggleThrustLoss20 = useSimStore((s) => s.toggleThrustLoss20);
  const toggleHighSensorNoise = useSimStore((s) => s.toggleHighSensorNoise);
  const togglePlumeDustOcclusion = useSimStore((s) => s.togglePlumeDustOcclusion);
  const toggleImuDrift = useSimStore((s) => s.toggleImuDrift);
  const runMonteCarloVerification = useSimStore(
    (s) => s.runMonteCarloVerification,
  );
  const closeMcModal = useSimStore((s) => s.closeMcModal);
  const openMcModal = useSimStore((s) => s.openMcModal);
  const advanceSimulationFrame = useSimStore((s) => s.advanceSimulationFrame);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [missionPhase, setMissionPhase] = useState<MissionPhaseId>('launch');
  const [completedPhases, setCompletedPhases] = useState<Record<MissionPhaseId, boolean>>({
    launch: false,
    tli: false,
    llo: false,
    landing: false,
  });

  const setSimRunning = useSimStore((s) => s.setRunning);

  const switchMissionPhase = useCallback(
    (next: MissionPhaseId) => {
      if (next !== 'landing') {
        setSimRunning(false);
      }
      setMissionPhase(next);
    },
    [setSimRunning],
  );

  const markLeoAchieved = useCallback(() => {
    setCompletedPhases((p) => (p.launch ? p : { ...p, launch: true }));
  }, []);

  const proceedLaunchToTli = useCallback(() => {
    setCompletedPhases((p) => ({ ...p, launch: true }));
    switchMissionPhase('tli');
  }, [switchMissionPhase]);

  const proceedTliToLlo = useCallback(() => {
    setCompletedPhases((p) => ({ ...p, tli: true }));
    switchMissionPhase('llo');
  }, [switchMissionPhase]);

  const proceedLloToLanding = useCallback(() => {
    setCompletedPhases((p) => ({ ...p, llo: true }));
    switchMissionPhase('landing');
  }, [switchMissionPhase]);

  useEffect(() => {
    if (!running || missionPhase !== 'landing') return;

    let rafId = 0;
    let lastMs = performance.now();
    const minFrameIntervalMs = ecoMode ? 1000 / 30 : 1000 / 60;

    const tick = (nowMs: number) => {
      const elapsedMs = nowMs - lastMs;
      if (elapsedMs >= minFrameIntervalMs) {
        lastMs = nowMs;
        advanceSimulationFrame(elapsedMs / 1000, nowMs);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [running, ecoMode, missionPhase, advanceSimulationFrame]);

  useEffect(() => {
    if (missionPhase !== 'landing' || telemetry.controlMode !== 'manual' || telemetry.landed) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const cmd = useSimStore.getState().telemetry.manualCommand;
      const key = ev.key.toLowerCase();
      if (key === 'w' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        setManualCommand({ pitchDeg: cmd.pitchDeg + 3 });
      } else if (key === 's' || ev.key === 'ArrowDown') {
        ev.preventDefault();
        setManualCommand({ pitchDeg: cmd.pitchDeg - 3 });
      } else if (key === 'a' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        setManualCommand({ rollDeg: cmd.rollDeg - 3 });
      } else if (key === 'd' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        setManualCommand({ rollDeg: cmd.rollDeg + 3 });
      } else if (key === 'e' || key === ']') {
        setManualCommand({ throttle: cmd.throttle + 0.05 });
      } else if (key === 'q' || key === '[') {
        setManualCommand({ throttle: cmd.throttle - 0.05 });
      } else if (key === 'r') {
        setManualCommand({ pitchDeg: 0, rollDeg: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [missionPhase, telemetry.controlMode, telemetry.landed, setManualCommand]);

  const handleDemUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await loadCustomDemFile(file);
    }
    e.target.value = '';
  };

  const activeFaultCount = [
    faults.surpriseBoulderSpawned,
    faults.thrustLoss20,
    faults.highSensorNoise,
    faults.plumeDustOcclusion,
    faults.imuDrift,
  ].filter(Boolean).length;

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#050608] text-white/90 flex flex-col">
      {/* Top Mission Stepper Navigation Bar */}
      <header className="shrink-0 h-11 border-b border-white/[0.06] bg-[#06070a] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-[13px] font-semibold tracking-tight text-white shrink-0">
            Lunar-TRN
          </span>
          <span className="text-white/15 hidden sm:inline">|</span>

          <nav
            aria-label="Mission Phases"
            className="flex items-center gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden"
          >
            {MISSION_PHASES.map((phase, idx) => {
              const active = missionPhase === phase.id;
              const done = completedPhases[phase.id] || (phase.id === 'landing' && Boolean(telemetry.safeTouchdown));
              return (
                <div key={phase.id} className="flex items-center gap-1 shrink-0">
                  {idx > 0 ? (
                    <ChevronRight className="w-3 h-3 text-white/25 shrink-0" />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => switchMissionPhase(phase.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition whitespace-nowrap ${
                      active
                        ? 'bg-white/[0.15] text-white ring-1 ring-white/[0.16]'
                        : done
                          ? 'text-emerald-300/85 hover:bg-white/[0.06] hover:text-emerald-200'
                          : 'text-white/50 hover:bg-white/[0.06] hover:text-white/85'
                    }`}
                  >
                    {done && !active ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    ) : null}
                    {phase.label}
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {missionPhase === 'landing' ? (
            <>
              <button
                type="button"
                onClick={runMonteCarloVerification}
                disabled={mcRunning}
                className="rounded-full bg-white/[0.07] px-3 py-1 text-[11px] font-medium text-white/85 ring-1 ring-white/[0.1] hover:bg-white/[0.13] hover:text-white disabled:opacity-40 transition whitespace-nowrap"
              >
                {mcRunning
                  ? `Monte Carlo ${mcProgress?.completed ?? 0}/50`
                  : 'Monte Carlo (50)'}
              </button>

              {mcReport && !mcModalOpen ? (
                <button
                  type="button"
                  onClick={openMcModal}
                  className="rounded-full bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 ring-1 ring-emerald-500/25 hover:bg-emerald-500/20 transition whitespace-nowrap"
                >
                  Report {mcReport.successRatePct.toFixed(0)}%
                </button>
              ) : null}
            </>
          ) : (
            <span className="hidden md:inline font-mono text-[11px] text-white/45">
              Earth → Moon Mission Profile
            </span>
          )}
        </div>
      </header>

      {demError && missionPhase === 'landing' ? (
        <div className="bg-rose-950/80 border-b border-rose-500/30 px-4 py-1 text-[11px] text-rose-200">
          DEM error: {demError}
        </div>
      ) : null}

      {missionPhase === 'launch' ? (
        <EarthLaunchPhase
          onProceedToTli={proceedLaunchToTli}
          onLeoAchieved={markLeoAchieved}
        />
      ) : null}

      {missionPhase === 'tli' ? (
        <TliTransferPhase onProceedToLlo={proceedTliToLlo} />
      ) : null}

      {missionPhase === 'llo' ? (
        <LunarOrbitSitePhase onProceedToLanding={proceedLloToLanding} />
      ) : null}

      {/* Main Split Workspace: Phase 4 TRN Lunar Landing */}
      {missionPhase === 'landing' ? (
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06]">
          <LunarScene />

          {/* Floating Camera & Flight Mode Pills */}
          <div className="pointer-events-none absolute top-3.5 left-4 right-4 flex flex-wrap items-start justify-between gap-2">
            <div className="pointer-events-auto flex flex-col items-start gap-2">
              <div className="inline-flex items-center rounded-full bg-black/55 p-0.5 backdrop-blur-md ring-1 ring-white/[0.09]">
                {CAMERA_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCameraMode(m.id)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition whitespace-nowrap ${
                      cameraMode === m.id
                        ? 'bg-white/[0.16] text-white'
                        : 'text-white/55 hover:text-white/90'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {cameraMode === 'globe' ? (
                <div className="inline-flex items-center gap-2.5 rounded-full bg-black/55 px-3 py-1 backdrop-blur-md ring-1 ring-white/[0.09] text-[11px]">
                  <button
                    type="button"
                    onClick={togglePhaseOrbiting}
                    className={`font-medium transition ${
                      phaseOrbiting ? 'text-amber-300' : 'text-white/60 hover:text-white'
                    }`}
                  >
                    {phaseOrbiting ? 'Orbiting Sun' : 'Hold Phase'}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={1}
                    value={Math.round(lunarPhaseDeg)}
                    onChange={(e) => setLunarPhaseDeg(Number(e.target.value))}
                    className="minimal-slider w-20"
                    aria-label="Lunar Phase"
                  />
                  <span className="font-mono text-white/80 w-7 text-right">
                    {Math.round(lunarPhaseDeg)}°
                  </span>
                </div>
              ) : null}
            </div>

            <div className="pointer-events-auto inline-flex items-center rounded-full bg-black/55 p-0.5 backdrop-blur-md ring-1 ring-white/[0.09]">
              <button
                type="button"
                onClick={toggleAutonomy}
                disabled={telemetry.controlMode !== 'auto' || telemetry.landed}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-45 whitespace-nowrap ${
                  autonomyEnabled ? 'text-white' : 'text-rose-300'
                }`}
                title="Toggle autonomous Vision-TRN hazard avoidance vs Blind Landing"
              >
                {autonomyEnabled ? 'TRN On' : 'TRN Off'}
              </button>

              <button
                type="button"
                onClick={toggleControlMode}
                disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato'}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-40 whitespace-nowrap ${
                  telemetry.controlMode === 'manual'
                    ? 'bg-white/[0.16] text-white'
                    : 'text-white/60 hover:text-white'
                }`}
                title="Toggle Manual Flight Stick override"
              >
                Manual
              </button>

              <button
                type="button"
                onClick={() => triggerAtoEscape('MANUAL FLIGHT DIRECTOR ATO')}
                disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato' || telemetry.fuel <= 1}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-40 whitespace-nowrap ${
                  telemetry.controlMode === 'ato'
                    ? 'bg-rose-500/85 text-white'
                    : telemetry.atoRecommendedReason
                      ? 'animate-pulse text-rose-300'
                      : 'text-rose-300/90 hover:text-rose-200 hover:bg-rose-500/15'
                }`}
                title="Trigger automated Abort-to-Orbit (ATO) ascent escape burn"
              >
                {telemetry.controlMode === 'ato' ? 'ATO Active' : 'ATO'}
              </button>
            </div>
          </div>

          {/* Manual Flight Stick Overlay */}
          {telemetry.controlMode === 'manual' && !telemetry.landed ? (
            <div className="absolute bottom-16 right-4 w-56 rounded-lg bg-black/75 p-3 backdrop-blur-md ring-1 ring-white/[0.12] flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-white">Manual Control</span>
                <button
                  type="button"
                  onClick={toggleControlMode}
                  className="text-white/60 hover:text-white transition"
                >
                  Resume Auto
                </button>
              </div>

              <label className="flex flex-col gap-1 text-[10px] text-white/55">
                <div className="flex justify-between font-mono">
                  <span>Pitch (W/S)</span>
                  <span className="text-white/95">{telemetry.manualCommand.pitchDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.pitchDeg)}
                  onChange={(e) => setManualCommand({ pitchDeg: Number(e.target.value) })}
                  className="minimal-slider"
                />
              </label>

              <label className="flex flex-col gap-1 text-[10px] text-white/55">
                <div className="flex justify-between font-mono">
                  <span>Roll (A/D)</span>
                  <span className="text-white/95">{telemetry.manualCommand.rollDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.rollDeg)}
                  onChange={(e) => setManualCommand({ rollDeg: Number(e.target.value) })}
                  className="minimal-slider"
                />
              </label>

              <label className="flex flex-col gap-1 text-[10px] text-white/55">
                <div className="flex justify-between font-mono">
                  <span>Throttle (Q/E)</span>
                  <span className="text-white/95">{Math.round(telemetry.manualCommand.throttle * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  step={1}
                  value={Math.round(telemetry.manualCommand.throttle * 100)}
                  onChange={(e) => setManualCommand({ throttle: Number(e.target.value) / 100 })}
                  className="minimal-slider"
                />
              </label>

              <div className="flex items-center justify-between pt-1.5 border-t border-white/[0.08] text-[10px]">
                <button
                  type="button"
                  onClick={() => setManualCommand({ pitchDeg: 0, rollDeg: 0 })}
                  className="text-white/65 hover:text-white"
                >
                  Level (R)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setManualCommand({
                      throttle:
                        (telemetry.mass * DEFAULT_LANDER_PARAMS.lunarGravity) /
                        (DEFAULT_LANDER_PARAMS.maxThrust * (faults.thrustLoss20 ? 0.8 : 1.0)),
                    })
                  }
                  className="text-amber-300/90 hover:text-amber-200"
                >
                  Hover Trim
                </button>
              </div>
            </div>
          ) : null}

          {/* Floating Playback Transport Capsule with Clean Group Separation */}
          <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex items-center justify-between">
            <div className="pointer-events-auto inline-flex flex-wrap items-center gap-0.5 rounded-full bg-black/60 p-1 backdrop-blur-md ring-1 ring-white/[0.09]">
              <button
                type="button"
                onClick={toggleRunning}
                disabled={telemetry.landed}
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-[11px] font-semibold text-black hover:bg-white/90 disabled:bg-white/15 disabled:text-white/40 transition whitespace-nowrap"
              >
                {running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {running ? 'Pause' : telemetry.landed ? 'Landed' : 'Start Descent'}
              </button>

              <button
                type="button"
                onClick={resetSimulation}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-white/70 hover:text-white transition whitespace-nowrap"
                title="Reset flight"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>

              <button
                type="button"
                onClick={randomizeTerrainSeed}
                className="rounded-full px-2.5 py-1 text-[11px] text-white/70 hover:text-white transition whitespace-nowrap"
              >
                New Seed
              </button>

              <span className="h-3 w-px bg-white/15 mx-1" />

              <button
                type="button"
                onClick={toggleSimSpeed}
                className={`rounded-full px-2 py-1 font-mono text-[11px] transition whitespace-nowrap ${
                  simSpeed === 2 ? 'bg-white/[0.15] text-white' : 'text-white/60 hover:text-white'
                }`}
              >
                {simSpeed}x
              </button>

              <button
                type="button"
                onClick={toggleEcoMode}
                className="rounded-full px-2 py-1 font-mono text-[11px] text-white/60 hover:text-white transition whitespace-nowrap"
              >
                {ecoMode ? '30fps' : '60fps'}
              </button>

              <span className="h-3 w-px bg-white/15 mx-1" />

              <button
                type="button"
                onClick={toggleLightingMode}
                className="rounded-full px-2 py-1 text-[11px] text-white/60 hover:text-white transition whitespace-nowrap"
              >
                {lightingMode === 'full_moon'
                  ? 'Full Sun'
                  : `${Math.round(landingSite.solarElevDeg)}° Sun`}
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/*"
                onChange={handleDemUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-full px-2 py-1 text-[11px] text-white/60 hover:text-white transition whitespace-nowrap"
                title="Load custom grayscale DEM PNG"
              >
                DEM
              </button>

              {telemetry.isCustomDem ? (
                <button
                  type="button"
                  onClick={resetProceduralTerrain}
                  className="rounded-full px-2 py-1 text-[11px] text-amber-300 hover:text-amber-200 whitespace-nowrap"
                >
                  Restore
                </button>
              ) : null}
            </div>

            <div className="pointer-events-auto hidden md:inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-1 backdrop-blur-md ring-1 ring-white/[0.09] text-[10.5px]">
              <span className="font-mono text-white/75">
                {landingSite.name} · {formatLatLon(landingSite.latDeg, landingSite.lonDeg)}
              </span>
              <span className="text-white/25">·</span>
              <button
                type="button"
                onClick={() => switchMissionPhase('llo')}
                className="text-emerald-300 hover:text-emerald-200 transition whitespace-nowrap"
              >
                Pick Moon Site
              </button>
            </div>
          </div>
        </section>

        {/* Right 30%: Tactile Minimal Telemetry Column */}
        <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-5">
          <div className="flex items-center justify-between text-[11px] pb-1 border-b border-white/[0.06] gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-white/85 shrink-0">
              <span className={`h-1.5 w-1.5 rounded-full ${PHASE_DOT_COLOR[telemetry.phase]}`} />
              {PHASE_LABELS[telemetry.phase]}
            </span>
            <span className="font-mono text-white/50 truncate">
              T+{telemetry.time.toFixed(1)}s · {formatLatLon(landingSite.latDeg, landingSite.lonDeg)}
            </span>
          </div>

          <NadirSensorPreview />

          <div className="h-px bg-white/[0.07]" />

          {/* Guidance Readout */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
                Guidance
              </h2>
              <span className="text-[11px] font-mono text-white/65">
                {telemetry.targetLocked
                  ? HOVER_LABELS[telemetry.terminalHoverStatus]
                  : telemetry.divertTriggered
                    ? 'Divert Locked'
                    : autonomyEnabled
                      ? `Confirm ${telemetry.visionConfirmCount}/${telemetry.visionRequiredConfirmations}`
                      : 'Blind Mode'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-x-4 gap-y-2.5">
              <Readout label="Target" value={`${telemetry.targetX.toFixed(1)}, ${telemetry.targetZ.toFixed(1)}`} />
              <Readout label="Error" value={`${telemetry.distanceToTarget.toFixed(1)} m`} />
              <Readout
                label="Slope"
                value={`${telemetry.targetSlopeDeg.toFixed(1)}°`}
                tone={telemetry.targetSlopeDeg < 8 ? 'neutral' : 'warn'}
              />
              <Readout
                label="Clearance"
                value={
                  Number.isFinite(telemetry.targetBoulderClearanceM)
                    ? `${telemetry.targetBoulderClearanceM.toFixed(1)} m`
                    : 'Clear'
                }
                tone={telemetry.targetBoulderClearanceM >= 8 ? 'neutral' : 'warn'}
              />
              <Readout label="Reach" value={`${Math.round(telemetry.reachabilityRadiusM)} m`} />
              <div className="flex flex-col gap-1">
                <span className="text-[10.5px] text-white/50">Auto-ATO</span>
                <button
                  type="button"
                  onClick={toggleAutoAto}
                  role="switch"
                  aria-checked={telemetry.autoAtoEnabled}
                  className="inline-flex items-center gap-2 text-left"
                >
                  <TogglePill on={telemetry.autoAtoEnabled} tone="white" />
                  <span className="font-mono text-[11px] text-white/75">
                    {telemetry.autoAtoEnabled ? 'On' : 'Off'}
                  </span>
                </button>
              </div>
            </div>

            {telemetry.imuDriftErrorDeg > 0.05 ? (
              <p className="text-[11px] font-mono text-amber-300/90">
                IMU Gyro Bias · {telemetry.imuDriftErrorDeg.toFixed(1)}°
              </p>
            ) : null}

            {telemetry.phase === 'ATO' ? (
              <p
                className={`text-[11px] font-mono ${
                  telemetry.atoOrbitAchieved ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {telemetry.atoOrbitAchieved
                  ? 'ATO Safe Ascent Orbit Achieved'
                  : `ATO Escape · ${telemetry.atoReason ?? 'Ascent'}`}
              </p>
            ) : null}

            {telemetry.landed ? (
              <p
                className={`text-[11px] font-mono ${
                  telemetry.safeTouchdown ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {telemetry.safeTouchdown
                  ? 'Safe Touchdown Confirmed'
                  : 'Hazard Impact at Landing Site'}{' '}
                · {telemetry.touchdownSlopeDeg?.toFixed(1)}° ·{' '}
                {telemetry.touchdownClearanceM?.toFixed(1)} m clear
              </p>
            ) : null}
          </section>

          <div className="h-px bg-white/[0.07]" />

          <TelemetrySparklines telemetry={telemetry} />

          <div className="h-px bg-white/[0.07]" />

          {/* Tactile Hardware Switches for Fault Injection */}
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
                Fault Injection
              </h2>
              <span className="font-mono text-[10.5px] text-white/45">
                {activeFaultCount > 0 ? `${activeFaultCount} active` : 'Nominal'}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-white/75">
                Surprise Boulder at Target
              </span>
              <button
                type="button"
                onClick={spawnSurpriseBoulderAtTarget}
                disabled={telemetry.landed}
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] ring-1 transition disabled:opacity-35 ${
                  faults.surpriseBoulderSpawned
                    ? 'bg-amber-400/15 text-amber-300 ring-amber-400/40'
                    : 'bg-white/[0.05] text-white/75 ring-white/[0.12] hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                {faults.surpriseBoulderSpawned ? 'Active' : 'Inject'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <FaultSwitch
                label="Thrust Loss 20%"
                active={faults.thrustLoss20}
                onClick={toggleThrustLoss20}
              />
              <FaultSwitch
                label="Noise 4.5×"
                active={faults.highSensorNoise}
                onClick={toggleHighSensorNoise}
              />
              <FaultSwitch
                label="Plume Dust <30m"
                active={faults.plumeDustOcclusion}
                onClick={togglePlumeDustOcclusion}
              />
              <FaultSwitch
                label="IMU Bias Drift"
                active={faults.imuDrift}
                onClick={toggleImuDrift}
              />
            </div>
          </section>
        </aside>
      </main>
      ) : null}

      <FlightReadinessModal
        open={mcModalOpen}
        running={mcRunning}
        progress={mcProgress}
        report={mcReport}
        onClose={closeMcModal}
      />
    </div>
  );
}

function Readout({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'neutral' | 'warn';
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10.5px] text-white/50">{label}</span>
      <span
        className={`font-mono text-[13px] font-medium ${
          tone === 'warn' ? 'text-rose-300' : 'text-white/95'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function TogglePill({ on, tone = 'amber' }: { on: boolean; tone?: 'amber' | 'white' }) {
  const track = on
    ? tone === 'amber'
      ? 'bg-amber-400/35 ring-amber-400/60'
      : 'bg-white/30 ring-white/50'
    : 'bg-white/[0.08] ring-white/[0.12]';
  const thumb = on
    ? tone === 'amber'
      ? 'translate-x-3 bg-amber-300'
      : 'translate-x-3 bg-white'
    : 'translate-x-0.5 bg-white/45';

  return (
    <span className={`inline-flex h-3.5 w-6 items-center rounded-full ring-1 transition ${track}`}>
      <span className={`h-2.5 w-2.5 rounded-full transition-transform ${thumb}`} />
    </span>
  );
}

function FaultSwitch({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      role="switch"
      aria-checked={active}
      className={`flex items-center justify-between gap-2 py-0.5 text-left text-[11px] transition ${
        active ? 'text-amber-300 font-medium' : 'text-white/65 hover:text-white'
      }`}
    >
      <span className="truncate">{label}</span>
      <TogglePill on={active} tone="amber" />
    </button>
  );
}

export default App;
