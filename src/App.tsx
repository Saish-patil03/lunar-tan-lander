import { ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Activity,
  FastForward,
  Gamepad2,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  Sun,
  Upload,
  Zap,
} from 'lucide-react';
import {
  CameraViewMode,
  getCappedPixelRatio,
  useSimStore,
} from './state/simStore';
import { DEFAULT_LANDER_PARAMS } from './sim/physics';
import { LunarScene } from './components/LunarScene';
import { NadirSensorPreview } from './components/NadirSensorPreview';
import { TelemetrySparklines } from './components/TelemetrySparklines';
import { FlightReadinessModal } from './components/FlightReadinessModal';
import { GncPhase, TerminalHoverStatus } from './sim/gnc';

const PHASE_LABELS: Record<GncPhase, string> = {
  BRAKING: 'BRAKING',
  HAZARD_DETECTION: 'HAZARD DETECTION',
  DIVERT_APPROACH: 'DIVERT',
  TERMINAL_DESCENT: 'TERMINAL',
  MANUAL: 'MANUAL',
  ATO: 'ATO ESCAPE',
  LANDED: 'TOUCHDOWN',
  ABORT: 'ABORT',
};

const PHASE_BADGE_STYLES: Record<GncPhase, string> = {
  BRAKING: 'border-amber-500/45 bg-amber-950/50 text-amber-300',
  HAZARD_DETECTION: 'border-sky-500/45 bg-sky-950/50 text-sky-300',
  DIVERT_APPROACH: 'border-indigo-400/50 bg-indigo-950/50 text-indigo-200',
  TERMINAL_DESCENT: 'border-emerald-500/45 bg-emerald-950/50 text-emerald-300',
  MANUAL: 'border-sky-400/60 bg-sky-950/70 text-sky-200',
  ATO: 'border-rose-500/70 bg-rose-950/70 text-rose-200',
  LANDED: 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200',
  ABORT: 'border-rose-500/70 bg-rose-950/70 text-rose-200',
};

const HOVER_STATUS_LABELS: Record<TerminalHoverStatus, string> = {
  PENDING: '15m CHECK QUEUED',
  HOVER_CHECKING: '15m HOVER VERIFYING',
  RETARGETING: '15m HOVER RETARGET',
  VERIFIED: '15m FOOTPAD VERIFIED',
  INERTIAL_HOLD: 'INERTIAL HOLD (<30m)',
};

const HOVER_STATUS_STYLES: Record<TerminalHoverStatus, string> = {
  PENDING: 'border-[#253142] bg-[#0a0f16] text-slate-400',
  HOVER_CHECKING: 'border-amber-500/50 bg-amber-950/50 text-amber-200',
  RETARGETING: 'border-indigo-400/60 bg-indigo-950/50 text-indigo-200',
  VERIFIED: 'border-emerald-500/50 bg-emerald-950/50 text-emerald-300',
  INERTIAL_HOLD: 'border-amber-500/55 bg-amber-950/60 text-amber-200',
};

const CAMERA_MODES: { id: CameraViewMode; label: string }[] = [
  { id: 'chase', label: 'Chase Cam' },
  { id: 'overview', label: 'Orbital Overview' },
  { id: 'globe', label: 'Full Moon' },
  { id: 'pad', label: 'Landing Pad Cam' },
  { id: 'onboard', label: 'Lander Onboard Cam' },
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

  const [pixelRatioCap] = useState(() => getCappedPixelRatio());
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!running) return;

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
  }, [running, ecoMode, advanceSimulationFrame]);

  // Keyboard flight controls when Manual Override mode is active
  useEffect(() => {
    if (telemetry.controlMode !== 'manual' || telemetry.landed) return;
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
  }, [telemetry.controlMode, telemetry.landed, setManualCommand]);

  const handleDemUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await loadCustomDemFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#05070b] text-slate-100 flex flex-col">
      {/* Slim Aerospace Telemetry Header Strip (Single-Row Desktop) */}
      <header className="shrink-0 h-11 border-b border-[#1b2432] bg-[#070a10] px-3.5 flex items-center justify-between gap-2 overflow-hidden">
        <div className="flex items-center gap-3 min-w-0">
          {/* Precision Optical Reticle Emblem */}
          <svg width="20" height="20" viewBox="0 0 20 20" className="shrink-0 text-slate-200">
            <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeOpacity="0.65" />
            <line x1="10" y1="0.5" x2="10" y2="4.5" stroke="#38bdf8" strokeWidth="1.2" />
            <line x1="10" y1="15.5" x2="10" y2="19.5" stroke="#38bdf8" strokeWidth="1.2" />
            <line x1="0.5" y1="10" x2="4.5" y2="10" stroke="#38bdf8" strokeWidth="1.2" />
            <line x1="15.5" y1="10" x2="19.5" y2="10" stroke="#38bdf8" strokeWidth="1.2" />
            <circle cx="10" cy="10" r="1.5" fill="#e2e8f0" />
          </svg>

          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[13px] font-semibold tracking-[0.14em] uppercase text-slate-50 whitespace-nowrap">
              Lunar-TRN
            </h1>
            <span className="text-slate-700 font-mono hidden sm:inline">/</span>
            <span className="hidden lg:inline font-mono text-[10px] tracking-wider text-slate-500 whitespace-nowrap">
              SEED {telemetry.terrainSeed}
            </span>
            <span
              className={`inline-flex items-center rounded-[2px] border px-2 py-0.5 text-[10px] font-mono font-semibold tracking-wider whitespace-nowrap ${
                PHASE_BADGE_STYLES[telemetry.phase]
              }`}
            >
              {PHASE_LABELS[telemetry.phase]}
            </span>
            <span className="text-[11px] font-mono font-medium text-slate-300 whitespace-nowrap">
              T+{telemetry.time.toFixed(1)}s
            </span>
          </div>
        </div>

        {/* Right Telemetry Actions & Lock Readout */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden xl:inline-flex items-center gap-1.5 rounded-[2px] border border-amber-500/25 bg-[#120e07] px-2 py-1 text-[10px] font-mono tracking-wider text-amber-300/90 whitespace-nowrap">
            <span className="h-1.5 w-1.5 bg-amber-400" />
            EARTH SIGNAL DELAY: 1.28s — AUTONOMOUS MODE LOCKED
          </div>

          <button
            type="button"
            onClick={runMonteCarloVerification}
            disabled={mcRunning}
            className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#2a384c] bg-[#0e1520] px-2.5 py-1 text-[11px] font-mono font-medium text-slate-100 hover:border-sky-400/60 hover:bg-[#131d2c] disabled:opacity-50 transition whitespace-nowrap"
          >
            <Activity className="w-3.5 h-3.5 text-sky-400" />
            {mcRunning
              ? `Verifying ${mcProgress?.completed ?? 0}/50...`
              : 'Run 50-Mission Monte Carlo Verification'}
          </button>

          {mcReport && !mcModalOpen ? (
            <button
              type="button"
              onClick={openMcModal}
              className="rounded-[2px] border border-emerald-500/45 bg-emerald-950/60 px-2 py-1 text-[10px] font-mono font-semibold text-emerald-300 hover:border-emerald-400 whitespace-nowrap"
            >
              Report ({mcReport.successRatePct.toFixed(0)}%)
            </button>
          ) : null}

          <span className="hidden 2xl:inline-flex items-center text-[10px] font-mono text-slate-500 pl-1 whitespace-nowrap">
            DPR {pixelRatioCap.toFixed(2)}x · UI 10 Hz
          </span>
        </div>
      </header>

      {demError ? (
        <div className="bg-rose-950/90 border-b border-rose-500/40 px-4 py-1 text-[11px] font-mono text-rose-200">
          DEM LOAD ERROR: {demError}
        </div>
      ) : null}

      {/* Main Workspace: Left 68% 3D Optical Viewport + Right 32% Integrated Avionics Rack */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left 68%: 3D Lunar Descent Viewport */}
        <section className="relative flex-1 lg:w-[68%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-[#1b2432]">
          <LunarScene />

          {/* Corner Viewfinder Fiducials */}
          <div className="pointer-events-none absolute top-1.5 left-1.5 h-2.5 w-2.5 border-t border-l border-slate-400/30" />
          <div className="pointer-events-none absolute top-1.5 right-1.5 h-2.5 w-2.5 border-t border-r border-slate-400/30" />
          <div className="pointer-events-none absolute bottom-1.5 left-1.5 h-2.5 w-2.5 border-b border-l border-slate-400/30" />
          <div className="pointer-events-none absolute bottom-1.5 right-1.5 h-2.5 w-2.5 border-b border-r border-slate-400/30" />

          {/* Top Viewport Flight Bar: Non-overlapping Left Camera Rail + Right Autonomy/ATO Rail */}
          <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-start justify-between gap-2">
            <div className="pointer-events-auto flex flex-col items-start gap-1.5">
              <div className="hud-surface rounded-[2px] flex flex-wrap items-center divide-x divide-[#1b2432] overflow-hidden">
                {CAMERA_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCameraMode(m.id)}
                    className={`px-2 py-1 text-[10.5px] font-mono tracking-wide transition whitespace-nowrap ${
                      cameraMode === m.id
                        ? 'bg-[#152030] text-white border-b-2 border-b-sky-400'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#0e1520]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {cameraMode === 'globe' ? (
                <div className="hud-surface rounded-[2px] flex items-center gap-2.5 px-2.5 py-1 text-[10.5px] font-mono">
                  <button
                    type="button"
                    onClick={togglePhaseOrbiting}
                    className={`rounded-[2px] border px-2 py-0.5 font-semibold transition ${
                      phaseOrbiting
                        ? 'border-amber-400/50 bg-amber-950/60 text-amber-200'
                        : 'border-[#253142] bg-[#0c121b] text-slate-300'
                    }`}
                  >
                    {phaseOrbiting ? 'Sun Orbit ON' : 'Hold Phase'}
                  </button>
                  <label className="flex items-center gap-2 text-slate-400">
                    <span className="text-[9px] tracking-wider">PHASE</span>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      step={1}
                      value={Math.round(lunarPhaseDeg)}
                      onChange={(e) => setLunarPhaseDeg(Number(e.target.value))}
                      className="avionics-slider w-24"
                    />
                    <span className="w-8 text-right text-slate-100">
                      {Math.round(lunarPhaseDeg)}°
                    </span>
                  </label>
                </div>
              ) : null}
            </div>

            <div className="pointer-events-auto flex flex-col items-end gap-1">
              <div className="flex flex-wrap items-center justify-end gap-1">
                <button
                  type="button"
                  onClick={toggleAutonomy}
                  disabled={telemetry.controlMode !== 'auto' || telemetry.landed}
                  className={`hud-surface rounded-[2px] inline-flex items-center gap-1.5 px-2 py-1 text-[10.5px] font-mono font-medium transition disabled:opacity-50 whitespace-nowrap ${
                    autonomyEnabled
                      ? 'text-slate-100 hover:border-slate-500'
                      : 'border-rose-500/60 bg-rose-950/80 text-rose-200'
                  }`}
                  title="Toggle autonomous Vision-TRN hazard avoidance vs Blind Landing"
                >
                  <span
                    className={`h-1.5 w-1.5 ${
                      autonomyEnabled ? 'bg-emerald-400' : 'bg-rose-500'
                    }`}
                  />
                  {autonomyEnabled ? 'Autonomy ON (TRN)' : 'Autonomy OFF'}
                </button>

                <button
                  type="button"
                  onClick={toggleControlMode}
                  disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato'}
                  className={`hud-surface rounded-[2px] inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-mono font-medium transition disabled:opacity-45 whitespace-nowrap ${
                    telemetry.controlMode === 'manual'
                      ? 'border-sky-400 bg-sky-950/80 text-sky-200'
                      : 'text-slate-300 hover:border-slate-500'
                  }`}
                  title="Switch between closed-loop AUTO guidance and Manual Pilot attitude/throttle override"
                >
                  <Gamepad2 className="w-3 h-3 text-sky-400" />
                  {telemetry.controlMode === 'manual' ? 'MANUAL ON' : 'Manual Override'}
                </button>

                <button
                  type="button"
                  onClick={() => triggerAtoEscape('MANUAL FLIGHT DIRECTOR ATO')}
                  disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato' || telemetry.fuel <= 1}
                  className={`rounded-[2px] border px-2 py-1 text-[10.5px] font-mono font-semibold transition disabled:opacity-45 whitespace-nowrap ${
                    telemetry.controlMode === 'ato'
                      ? 'border-rose-400 bg-rose-900/90 text-white'
                      : telemetry.atoRecommendedReason
                        ? 'animate-pulse border-rose-400 bg-rose-900/90 ato-hatch text-rose-100'
                        : 'border-rose-500/55 bg-[#19080c]/90 ato-hatch text-rose-200 hover:border-rose-400'
                  }`}
                  title="Trigger automated Abort-to-Orbit (ATO) full-thrust escape ascent burn"
                >
                  {telemetry.controlMode === 'ato' ? 'ATO BURNING' : 'Abort-to-Orbit (ATO)'}
                </button>
              </div>

              <div className="pointer-events-none hud-surface rounded-[2px] px-2 py-0.5 text-[10px] font-mono flex items-center gap-2 text-slate-300">
                <span className="flex items-center gap-1 text-rose-300">
                  <span className="inline-block h-1.5 w-1.5 bg-rose-500" />
                  Hazard ({telemetry.originalTargetX}, {telemetry.originalTargetZ})
                </span>
                <span className="text-slate-700">|</span>
                <span className="flex items-center gap-1 text-emerald-300">
                  <span className="inline-block h-1.5 w-1.5 bg-emerald-400" />
                  Safe ({telemetry.targetX.toFixed(1)}, {telemetry.targetZ.toFixed(1)})
                </span>
                <span className="text-slate-700">|</span>
                <span className="text-sky-300">
                  Reach {Math.round(telemetry.reachabilityRadiusM)}m
                </span>
              </div>
            </div>
          </div>

          {/* Manual Attitude & Throttle Control Pad (shown cleanly when Manual Override active) */}
          {telemetry.controlMode === 'manual' && !telemetry.landed ? (
            <div className="hud-surface absolute bottom-16 right-3 w-60 rounded-[2px] border-sky-400/45 p-2.5 text-xs flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-[#1b2432] pb-1.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-sky-300">
                  <Gamepad2 className="w-3.5 h-3.5" />
                  MANUAL FLIGHT STICK
                </span>
                <button
                  type="button"
                  onClick={toggleControlMode}
                  className="rounded-[2px] border border-sky-500/45 bg-sky-950/60 px-1.5 py-0.5 text-[9.5px] font-mono text-sky-200 hover:border-sky-400"
                >
                  Resume AUTO
                </button>
              </div>

              <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>PITCH (-X/+X · W/S)</span>
                  <span className="text-slate-100">{telemetry.manualCommand.pitchDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.pitchDeg)}
                  onChange={(e) => setManualCommand({ pitchDeg: Number(e.target.value) })}
                  className="avionics-slider"
                />
              </label>

              <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>ROLL (-Z/+Z · A/D)</span>
                  <span className="text-slate-100">{telemetry.manualCommand.rollDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.rollDeg)}
                  onChange={(e) => setManualCommand({ rollDeg: Number(e.target.value) })}
                  className="avionics-slider"
                />
              </label>

              <label className="flex flex-col gap-1 text-[10px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>THROTTLE (Q/E)</span>
                  <span className="text-amber-300">{Math.round(telemetry.manualCommand.throttle * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={100}
                  step={1}
                  value={Math.round(telemetry.manualCommand.throttle * 100)}
                  onChange={(e) => setManualCommand({ throttle: Number(e.target.value) / 100 })}
                  className="avionics-slider"
                />
              </label>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setManualCommand({ pitchDeg: 0, rollDeg: 0 })}
                  className="rounded-[2px] border border-[#253142] bg-[#0c121b] py-1 text-[10px] font-mono text-slate-200 hover:border-slate-500"
                >
                  Level 0° (R)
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
                  className="rounded-[2px] border border-amber-500/40 bg-amber-950/50 py-1 text-[10px] font-mono text-amber-200 hover:border-amber-400"
                >
                  Hover Trim
                </button>
              </div>
            </div>
          ) : null}

          {/* Bottom Flight Transport Console Bar */}
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
            <div className="pointer-events-auto hud-surface rounded-[2px] flex flex-wrap items-center divide-x divide-[#1b2432] overflow-hidden">
              <button
                type="button"
                onClick={toggleRunning}
                disabled={telemetry.landed}
                className="inline-flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 text-[11px] font-mono font-semibold text-[#05070b] hover:bg-white disabled:bg-[#1a2230] disabled:text-slate-400 transition whitespace-nowrap"
              >
                {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {running ? 'Pause' : telemetry.landed ? 'Touchdown' : 'Start Descent'}
              </button>

              <button
                type="button"
                onClick={resetSimulation}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:bg-[#101722] hover:text-white transition whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3 text-slate-400" />
                Reset
              </button>

              <button
                type="button"
                onClick={randomizeTerrainSeed}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:bg-[#101722] hover:text-white transition whitespace-nowrap"
              >
                <Shuffle className="w-3 h-3 text-sky-400" />
                New Terrain Seed
              </button>

              <button
                type="button"
                onClick={toggleSimSpeed}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono font-semibold transition whitespace-nowrap ${
                  simSpeed === 2
                    ? 'bg-amber-950/60 text-amber-200'
                    : 'text-slate-300 hover:bg-[#101722]'
                }`}
              >
                <FastForward className="w-3 h-3" />
                {simSpeed}x Speed
              </button>

              <button
                type="button"
                onClick={toggleEcoMode}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono transition whitespace-nowrap ${
                  ecoMode
                    ? 'bg-[#0a1a13] text-emerald-300'
                    : 'text-slate-300 hover:bg-[#101722]'
                }`}
              >
                <Zap className="w-3 h-3" />
                {ecoMode ? 'Eco 30 FPS' : 'Perf 60 FPS'}
              </button>

              <button
                type="button"
                onClick={toggleLightingMode}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono transition whitespace-nowrap ${
                  lightingMode === 'full_moon'
                    ? 'bg-amber-950/50 text-amber-200'
                    : 'text-slate-300 hover:bg-[#101722]'
                }`}
                title="Switch between 12 deg South Pole shadows and Full Moon sunlight"
              >
                <Sun className="w-3 h-3 text-amber-400" />
                {lightingMode === 'full_moon' ? 'Full Moon Sun' : 'South Pole 12°'}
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:bg-[#101722] hover:text-white transition whitespace-nowrap"
                title="Load custom grayscale LOLA DEM PNG"
              >
                <Upload className="w-3 h-3 text-slate-400" />
                DEM PNG
              </button>

              {telemetry.isCustomDem ? (
                <button
                  type="button"
                  onClick={resetProceduralTerrain}
                  className="bg-amber-950/60 px-2.5 py-1.5 text-[10.5px] font-mono text-amber-200 hover:bg-amber-900/60 whitespace-nowrap"
                >
                  Restore South Pole
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Right 32%: Integrated Spacecraft Avionics Rack */}
        <aside className="flex-1 lg:w-[32%] lg:flex-none bg-[#05070b] p-2.5 overflow-y-auto flex flex-col gap-2">
          {/* Bay 1: 128x128 Raw Grayscale Nadir Cam + Live Hazard Costmap */}
          <NadirSensorPreview />

          {/* Bay 2: Guidance, Target Lock & Hover Check Bay */}
          <div className="avionics-panel rounded-[2px] p-2.5 flex flex-col gap-1.5 text-xs">
            <div className="flex items-center justify-between border-b border-[#182130] pb-1.5">
              <span
                className={`inline-flex items-center rounded-[2px] border px-2 py-0.5 text-[10px] font-mono font-semibold tracking-wider ${
                  PHASE_BADGE_STYLES[telemetry.phase]
                }`}
              >
                PHASE: {PHASE_LABELS[telemetry.phase]}
              </span>
              {telemetry.targetLocked ? (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/40 bg-amber-950/50 px-1.5 py-0.5 text-[9.5px] font-mono text-amber-200">
                  <Lock className="w-2.5 h-2.5" />
                  TARGET LOCKED &lt;45m
                </span>
              ) : (
                <span className="text-[10px] font-mono tracking-wider text-sky-300">
                  {telemetry.divertTriggered
                    ? 'DIVERT COMMITTED'
                    : autonomyEnabled
                      ? `CONFIRM ${telemetry.visionConfirmCount}/${telemetry.visionRequiredConfirmations}`
                      : 'TRN DISABLED'}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
              <span>
                Target ({telemetry.targetX.toFixed(1)}, {telemetry.targetZ.toFixed(1)}) m
              </span>
              <span>
                Err{' '}
                <strong className="text-slate-50">
                  {telemetry.distanceToTarget.toFixed(2)} m
                </strong>
              </span>
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span>
                Slope{' '}
                <span
                  className={
                    telemetry.targetSlopeDeg < 8 ? 'text-emerald-400' : 'text-rose-400'
                  }
                >
                  {telemetry.targetSlopeDeg.toFixed(1)}°
                </span>
              </span>
              <span>
                Boulder Clear{' '}
                <span
                  className={
                    telemetry.targetBoulderClearanceM >= 8
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {Number.isFinite(telemetry.targetBoulderClearanceM)
                    ? `${telemetry.targetBoulderClearanceM.toFixed(1)} m`
                    : 'Clear'}
                </span>
              </span>
              <span>
                ΔV <span className="text-slate-100">{telemetry.deltaVRemaining.toFixed(0)} m/s</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-[#182130] text-[10px] font-mono">
              <span
                className={`rounded-[2px] border px-1.5 py-0.5 ${
                  HOVER_STATUS_STYLES[telemetry.terminalHoverStatus]
                }`}
              >
                {HOVER_STATUS_LABELS[telemetry.terminalHoverStatus]}
              </span>

              <div className="flex items-center gap-1.5">
                {telemetry.imuDriftErrorDeg > 0.05 ? (
                  <span className="rounded-[2px] border border-amber-500/45 bg-amber-950/60 px-1.5 py-0.5 text-amber-200">
                    IMU BIAS {telemetry.imuDriftErrorDeg.toFixed(1)}°
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={toggleAutoAto}
                  className={`rounded-[2px] border px-1.5 py-0.5 transition ${
                    telemetry.autoAtoEnabled
                      ? 'border-[#29384e] bg-[#0e1622] text-slate-200 hover:border-sky-400/50'
                      : 'border-[#1f2938] bg-[#080c12] text-slate-500'
                  }`}
                  title="Auto-trigger Abort-to-Orbit if all sites unrecoverable or fuel critical"
                >
                  Auto-ATO: {telemetry.autoAtoEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {telemetry.phase === 'ATO' ? (
              <div
                className={`mt-0.5 rounded-[2px] border-l-2 border px-2.5 py-1.5 font-mono text-[10.5px] ${
                  telemetry.atoOrbitAchieved
                    ? 'border-emerald-500/45 border-l-emerald-400 bg-emerald-950/50 text-emerald-200'
                    : 'border-rose-500/55 border-l-rose-400 bg-rose-950/60 text-rose-200'
                }`}
              >
                {telemetry.atoOrbitAchieved
                  ? 'ATO SAFE ASCENT TRAJECTORY ESTABLISHED'
                  : `ATO ASCENT BURN ACTIVE · ${telemetry.atoReason ?? 'ESCAPE'}`}
              </div>
            ) : null}

            <div className="xl:hidden text-[9.5px] font-mono text-amber-300 pt-1 border-t border-[#182130]">
              EARTH SIGNAL DELAY: 1.28s — AUTONOMOUS MODE LOCKED
            </div>

            {telemetry.landed ? (
              <div
                className={`mt-0.5 rounded-[2px] border border-l-2 px-2.5 py-1.5 font-mono text-[10.5px] ${
                  telemetry.safeTouchdown
                    ? 'border-emerald-500/45 border-l-emerald-400 bg-emerald-950/45 text-emerald-200'
                    : 'border-rose-500/60 border-l-rose-400 bg-rose-950/60 text-rose-200'
                }`}
              >
                {telemetry.safeTouchdown
                  ? 'SAFE TOUCHDOWN CONFIRMED'
                  : 'CRASH / HAZARD IMPACT AT SITE'}{' '}
                · Slope {telemetry.touchdownSlopeDeg?.toFixed(1)}° · Clear{' '}
                {telemetry.touchdownClearanceM?.toFixed(1)} m
              </div>
            ) : null}
          </div>

          {/* Bay 3: 6-Channel Avionics Telemetry Matrix */}
          <TelemetrySparklines telemetry={telemetry} />

          {/* Bay 4: Contingency & Off-Nominal Fault Console */}
          <div className="avionics-panel rounded-[2px] p-2.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between border-b border-[#182130] pb-1">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                OFF-NOMINAL FAULT INJECTION
              </span>
              <span className="text-[9px] font-mono tracking-widest text-slate-600">
                CONTINGENCY
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 font-mono">
              <button
                type="button"
                onClick={spawnSurpriseBoulderAtTarget}
                disabled={telemetry.landed}
                className={`col-span-2 flex items-center justify-between rounded-[2px] border px-2.5 py-1.5 text-[10.5px] transition disabled:opacity-40 ${
                  faults.surpriseBoulderSpawned
                    ? 'border-amber-500/60 bg-amber-950/50 text-amber-200'
                    : 'border-[#212c3c] bg-[#0a0f16] text-slate-300 hover:border-slate-500'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 ${
                      faults.surpriseBoulderSpawned ? 'bg-amber-400' : 'bg-slate-600'
                    }`}
                  />
                  Spawn Surprise Boulder at Target
                </span>
                <span className="text-[9.5px] text-slate-400">
                  {faults.surpriseBoulderSpawned ? 'ACTIVE' : 'INJECT'}
                </span>
              </button>

              <FaultSwitch
                label="20% Thrust Loss"
                active={faults.thrustLoss20}
                activeText="80%"
                onClick={toggleThrustLoss20}
              />
              <FaultSwitch
                label="High Sensor Noise"
                active={faults.highSensorNoise}
                activeText="4.5×σ"
                onClick={toggleHighSensorNoise}
              />
              <FaultSwitch
                label="Plume Dust <30m"
                active={faults.plumeDustOcclusion}
                activeText="HOLD"
                title="Below-30 m regolith dust blowback (degrades optical contrast so GNC holds inertial target)"
                onClick={togglePlumeDustOcclusion}
              />
              <FaultSwitch
                label="Gyro / IMU Drift"
                active={faults.imuDrift}
                activeText="+BIAS"
                title="Inject gyroscope attitude bias & velocity drift into GNC IMU estimator"
                onClick={toggleImuDrift}
              />
            </div>
          </div>
        </aside>
      </main>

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

function FaultSwitch({
  label,
  active,
  activeText,
  title,
  onClick,
}: {
  label: string;
  active: boolean;
  activeText: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex items-center justify-between rounded-[2px] border px-2 py-1.5 text-[10.5px] transition ${
        active
          ? 'border-amber-500/60 bg-amber-950/45 text-amber-200'
          : 'border-[#212c3c] bg-[#0a0f16] text-slate-300 hover:border-slate-500'
      }`}
    >
      <span className="inline-flex items-center gap-1.5 truncate">
        <span className={`h-1.5 w-1.5 shrink-0 ${active ? 'bg-amber-400' : 'bg-slate-600'}`} />
        <span className="truncate">{label}</span>
      </span>
      <span className={`text-[9.5px] shrink-0 ml-1 ${active ? 'text-amber-300' : 'text-slate-500'}`}>
        {active ? activeText : 'OFF'}
      </span>
    </button>
  );
}

export default App;
