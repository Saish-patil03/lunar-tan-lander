import { ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Camera,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  FastForward,
  Flame,
  Gamepad2,
  Lock,
  Mountain,
  Pause,
  Play,
  Radio,
  Rocket,
  RotateCcw,
  ShieldAlert,
  Shuffle,
  Sun,
  Upload,
  Waves,
  Wind,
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
  BRAKING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  HAZARD_DETECTION: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  DIVERT_APPROACH: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  TERMINAL_DESCENT: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  MANUAL: 'border-sky-400/50 bg-sky-500/20 text-sky-200',
  ATO: 'border-rose-400/60 bg-rose-500/25 text-rose-200',
  LANDED: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200',
  ABORT: 'border-rose-500/60 bg-rose-500/20 text-rose-200',
};

const HOVER_STATUS_LABELS: Record<TerminalHoverStatus, string> = {
  PENDING: '15m CHECK QUEUED',
  HOVER_CHECKING: '15m HOVER VERIFYING',
  RETARGETING: '15m HOVER RETARGET',
  VERIFIED: '15m FOOTPAD VERIFIED',
  INERTIAL_HOLD: 'INERTIAL HOLD (<30m)',
};

const HOVER_STATUS_STYLES: Record<TerminalHoverStatus, string> = {
  PENDING: 'border-slate-700 bg-slate-800/70 text-slate-300',
  HOVER_CHECKING: 'border-amber-400/50 bg-amber-500/15 text-amber-200',
  RETARGETING: 'border-violet-400/60 bg-violet-500/20 text-violet-200',
  VERIFIED: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200',
  INERTIAL_HOLD: 'border-amber-500/55 bg-amber-950/70 text-amber-200',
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
    <div className="h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 flex flex-col">
      {/* Aerospace Mission Control Top Bar */}
      <header className="shrink-0 border-b border-slate-800/80 bg-slate-900/90 backdrop-blur px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300">
            <Crosshair className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold tracking-tight text-slate-50">
                Lunar-TRN
              </h1>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-semibold ${
                  PHASE_BADGE_STYLES[telemetry.phase]
                }`}
              >
                {PHASE_LABELS[telemetry.phase]}
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                T+{telemetry.time.toFixed(1)}s
              </span>
            </div>
            <p className="text-[11px] text-slate-400 hidden sm:block">
              Autonomous Vision-Based Hazard Avoidance Lunar Lander Simulator · Seed{' '}
              <span className="font-mono text-slate-300">{telemetry.terrainSeed}</span>
            </p>
          </div>
        </div>

        {/* Comms Delay Indicator + Thermal / Monte Carlo Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-mono text-amber-200">
            <Radio className="w-3.5 h-3.5 text-amber-300" />
            EARTH SIGNAL DELAY: 1.28s — AUTONOMOUS MODE LOCKED
          </div>

          <button
            type="button"
            onClick={runMonteCarloVerification}
            disabled={mcRunning}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 transition"
          >
            <Activity className="w-3.5 h-3.5" />
            {mcRunning
              ? `Verifying ${mcProgress?.completed ?? 0}/50...`
              : 'Run 50-Mission Monte Carlo Verification'}
          </button>

          {mcReport && !mcModalOpen ? (
            <button
              type="button"
              onClick={openMcModal}
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-mono text-emerald-200 hover:bg-emerald-500/20"
            >
              Report ({mcReport.successRatePct.toFixed(0)}%)
            </button>
          ) : null}

          <span className="hidden xl:inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1.5 text-[11px] font-mono text-slate-400">
            <Cpu className="w-3 h-3 text-cyan-400" />
            DPR {pixelRatioCap.toFixed(2)}x · UI 10 Hz
          </span>
        </div>
      </header>

      {demError ? (
        <div className="bg-rose-500/15 border-b border-rose-500/40 px-4 py-1.5 text-xs text-rose-200">
          DEM load error: {demError}
        </div>
      ) : null}

      {/* Main Split Workspace: Left 68% 3D Viewport + Right 32% Sensor, Telemetry & Fault Column */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left 68%: 3D Viewport + Overlaid Camera & Playback Controls */}
        <section className="relative flex-1 lg:w-[68%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-slate-800">
          <LunarScene />

          {/* Top Viewport Overlay Row: Unified non-overlapping Left Camera Switcher & Right Control Pill Group */}
          <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-start justify-between gap-2">
            <div className="pointer-events-auto flex flex-col items-start gap-1.5">
              <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-800/90 bg-slate-950/80 p-1 backdrop-blur">
                <Camera className="w-3.5 h-3.5 text-cyan-400 mx-1" />
                {CAMERA_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCameraMode(m.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      cameraMode === m.id
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                        : 'text-slate-300 hover:bg-slate-800/80'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {cameraMode === 'globe' ? (
                <div className="flex items-center gap-2 rounded-lg border border-slate-800/90 bg-slate-950/85 px-2.5 py-1.5 text-[11px] backdrop-blur">
                  <button
                    type="button"
                    onClick={togglePhaseOrbiting}
                    className={`rounded px-2 py-0.5 font-mono font-semibold transition ${
                      phaseOrbiting
                        ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {phaseOrbiting ? 'Sun Orbit ON' : 'Hold Phase'}
                  </button>
                  <label className="flex items-center gap-1.5 text-slate-300 font-mono">
                    <span className="text-[10px] text-slate-400">PHASE</span>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      step={1}
                      value={Math.round(lunarPhaseDeg)}
                      onChange={(e) => setLunarPhaseDeg(Number(e.target.value))}
                      className="w-24 accent-amber-400 cursor-pointer"
                    />
                    <span className="w-8 text-right text-amber-200">
                      {Math.round(lunarPhaseDeg)}°
                    </span>
                  </label>
                </div>
              ) : null}
            </div>

            <div className="pointer-events-auto flex flex-col items-end gap-1.5">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={toggleAutonomy}
                  disabled={telemetry.controlMode !== 'auto' || telemetry.landed}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium backdrop-blur transition disabled:opacity-50 ${
                    autonomyEnabled
                      ? 'border-cyan-500/45 bg-slate-950/80 text-cyan-200 hover:bg-cyan-500/15'
                      : 'border-rose-500/60 bg-rose-950/80 text-rose-200 hover:bg-rose-900/80'
                  }`}
                  title="Toggle autonomous Vision-TRN hazard avoidance vs Blind Landing"
                >
                  {autonomyEnabled ? (
                    <Eye className="w-3.5 h-3.5 text-cyan-300" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5 text-rose-300" />
                  )}
                  {autonomyEnabled ? 'Autonomy ON (TRN)' : 'Autonomy OFF'}
                </button>

                <button
                  type="button"
                  onClick={toggleControlMode}
                  disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato'}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium backdrop-blur transition disabled:opacity-45 ${
                    telemetry.controlMode === 'manual'
                      ? 'border-sky-400/70 bg-sky-500/20 text-sky-100'
                      : 'border-slate-700 bg-slate-950/80 text-slate-200 hover:bg-slate-800/80'
                  }`}
                  title="Switch between closed-loop AUTO guidance and Manual Pilot attitude/throttle override"
                >
                  <Gamepad2 className="w-3.5 h-3.5 text-sky-300" />
                  {telemetry.controlMode === 'manual' ? 'MANUAL ON' : 'Manual Override'}
                </button>

                <button
                  type="button"
                  onClick={() => triggerAtoEscape('MANUAL FLIGHT DIRECTOR ATO')}
                  disabled={telemetry.landed || telemetry.phase === 'ABORT' || telemetry.controlMode === 'ato' || telemetry.fuel <= 1}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold backdrop-blur transition disabled:opacity-45 ${
                    telemetry.controlMode === 'ato'
                      ? 'border-rose-400 bg-rose-500/30 text-rose-100'
                      : telemetry.atoRecommendedReason
                        ? 'animate-pulse border-rose-400 bg-rose-600/30 text-rose-100 hover:bg-rose-600/45'
                        : 'border-rose-500/55 bg-rose-950/80 text-rose-200 hover:bg-rose-800/70'
                  }`}
                  title="Trigger automated Abort-to-Orbit (ATO) full-thrust escape ascent burn"
                >
                  <Rocket className="w-3.5 h-3.5 text-rose-300" />
                  {telemetry.controlMode === 'ato' ? 'ATO BURNING' : 'Abort-to-Orbit (ATO)'}
                </button>
              </div>

              <div className="pointer-events-none rounded-lg border border-slate-800/90 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono backdrop-blur flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1 text-rose-300">
                  <span className="inline-block h-2 w-2 rounded-sm bg-rose-500" />
                  Hazard ({telemetry.originalTargetX}, {telemetry.originalTargetZ})
                </span>
                <span className="text-slate-600">|</span>
                <span className="flex items-center gap-1 text-emerald-300">
                  <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
                  Safe ({telemetry.targetX.toFixed(1)}, {telemetry.targetZ.toFixed(1)})
                </span>
                <span className="text-slate-600">|</span>
                <span className="flex items-center gap-1 text-cyan-300">
                  <span className="inline-block h-2 w-2 rounded-full border border-cyan-400" />
                  Reach {Math.round(telemetry.reachabilityRadiusM)}m
                </span>
              </div>
            </div>
          </div>

          {/* Manual Attitude & Throttle Control Pad (shown when Manual Override active) */}
          {telemetry.controlMode === 'manual' && !telemetry.landed ? (
            <div className="absolute bottom-16 right-3 w-64 rounded-xl border border-sky-500/45 bg-slate-950/90 p-3 text-xs backdrop-blur flex flex-col gap-2 shadow-lg">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-sky-300">
                  <Gamepad2 className="w-3.5 h-3.5" />
                  MANUAL FLIGHT STICK
                </span>
                <button
                  type="button"
                  onClick={toggleControlMode}
                  className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200 hover:bg-cyan-500/25"
                >
                  Resume AUTO
                </button>
              </div>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono text-slate-300">
                <div className="flex justify-between">
                  <span>PITCH (-X/+X · W/S)</span>
                  <span className="text-sky-300">{telemetry.manualCommand.pitchDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.pitchDeg)}
                  onChange={(e) => setManualCommand({ pitchDeg: Number(e.target.value) })}
                  className="accent-sky-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono text-slate-300">
                <div className="flex justify-between">
                  <span>ROLL (-Z/+Z · A/D)</span>
                  <span className="text-sky-300">{telemetry.manualCommand.rollDeg.toFixed(0)}°</span>
                </div>
                <input
                  type="range"
                  min={-35}
                  max={35}
                  step={1}
                  value={Math.round(telemetry.manualCommand.rollDeg)}
                  onChange={(e) => setManualCommand({ rollDeg: Number(e.target.value) })}
                  className="accent-sky-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-0.5 text-[10px] font-mono text-slate-300">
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
                  className="accent-amber-400 cursor-pointer"
                />
              </label>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setManualCommand({ pitchDeg: 0, rollDeg: 0 })}
                  className="rounded border border-slate-700 bg-slate-800/90 py-1 text-[10px] font-mono text-slate-200 hover:bg-slate-700"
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
                  className="rounded border border-amber-500/40 bg-amber-500/15 py-1 text-[10px] font-mono text-amber-200 hover:bg-amber-500/25"
                >
                  Hover Trim
                </button>
              </div>
            </div>
          ) : null}

          {/* Bottom-Left Playback & Thermal Controls Bar */}
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800/90 bg-slate-950/85 p-1.5 backdrop-blur">
              <button
                type="button"
                onClick={toggleRunning}
                disabled={telemetry.landed}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40 transition"
              >
                {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {running ? 'Pause' : telemetry.landed ? 'Touchdown' : 'Start Descent'}
              </button>

              <button
                type="button"
                onClick={resetSimulation}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>

              <button
                type="button"
                onClick={randomizeTerrainSeed}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition"
              >
                <Shuffle className="w-3.5 h-3.5 text-cyan-300" />
                New Terrain Seed
              </button>

              <button
                type="button"
                onClick={toggleSimSpeed}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-mono font-semibold transition ${
                  simSpeed === 2
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700'
                }`}
              >
                <FastForward className="w-3.5 h-3.5" />
                {simSpeed}x Speed
              </button>

              <button
                type="button"
                onClick={toggleEcoMode}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  ecoMode
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/90 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                {ecoMode ? 'Eco 30 FPS' : 'Perf 60 FPS'}
              </button>

              <button
                type="button"
                onClick={toggleLightingMode}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  lightingMode === 'full_moon'
                    ? 'border-amber-400/60 bg-amber-400/20 text-amber-200'
                    : 'border-slate-700 bg-slate-800/90 text-slate-300 hover:bg-slate-700'
                }`}
                title="Switch between 12 deg South Pole shadows and Full Moon sunlight"
              >
                <Sun className="w-3.5 h-3.5 text-amber-300" />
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
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition"
                title="Load custom grayscale LOLA DEM PNG"
              >
                <Upload className="w-3.5 h-3.5 text-amber-300" />
                DEM PNG
              </button>

              {telemetry.isCustomDem ? (
                <button
                  type="button"
                  onClick={resetProceduralTerrain}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200"
                >
                  Restore South Pole
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Right 32%: Sensor & Vision Panel + Live Telemetry Charts + Fault Injection */}
        <aside className="flex-1 lg:w-[32%] lg:flex-none bg-slate-950 p-2.5 overflow-y-auto flex flex-col gap-2">
          {/* Top Right: 128x128 Raw Grayscale Nadir Cam + Live Hazard Costmap */}
          <NadirSensorPreview />

          {/* Mission Phase, Target Lock & Comms Status Strip */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-2.5 flex flex-col gap-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-mono font-semibold ${
                  PHASE_BADGE_STYLES[telemetry.phase]
                }`}
              >
                PHASE: {PHASE_LABELS[telemetry.phase]}
              </span>
              {telemetry.targetLocked ? (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-mono text-amber-200">
                  <Lock className="w-2.5 h-2.5" />
                  TARGET LOCKED &lt;45m
                </span>
              ) : (
                <span className="text-[10px] font-mono text-cyan-300">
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
                <strong className="text-slate-100">
                  {telemetry.distanceToTarget.toFixed(2)} m
                </strong>
              </span>
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span>
                Slope{' '}
                <span
                  className={
                    telemetry.targetSlopeDeg < 8 ? 'text-emerald-300' : 'text-rose-300'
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
                      ? 'text-emerald-300'
                      : 'text-rose-300'
                  }
                >
                  {Number.isFinite(telemetry.targetBoulderClearanceM)
                    ? `${telemetry.targetBoulderClearanceM.toFixed(1)} m`
                    : 'Clear'}
                </span>
              </span>
              <span>
                ΔV <span className="text-cyan-300">{telemetry.deltaVRemaining.toFixed(0)} m/s</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-800/80 text-[10px] font-mono">
              <span
                className={`rounded border px-1.5 py-0.5 ${
                  HOVER_STATUS_STYLES[telemetry.terminalHoverStatus]
                }`}
              >
                {HOVER_STATUS_LABELS[telemetry.terminalHoverStatus]}
              </span>

              <div className="flex items-center gap-1.5">
                {telemetry.imuDriftErrorDeg > 0.05 ? (
                  <span className="rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-amber-200">
                    IMU BIAS {telemetry.imuDriftErrorDeg.toFixed(1)}°
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={toggleAutoAto}
                  className={`rounded border px-1.5 py-0.5 transition ${
                    telemetry.autoAtoEnabled
                      ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
                      : 'border-slate-700 bg-slate-800 text-slate-400'
                  }`}
                  title="Auto-trigger Abort-to-Orbit if all sites unrecoverable or fuel critical"
                >
                  Auto-ATO: {telemetry.autoAtoEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {telemetry.phase === 'ATO' ? (
              <div
                className={`mt-0.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] ${
                  telemetry.atoOrbitAchieved
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                    : 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                }`}
              >
                {telemetry.atoOrbitAchieved
                  ? 'ATO SAFE ASCENT TRAJECTORY ESTABLISHED'
                  : `ATO ASCENT BURN ACTIVE · ${telemetry.atoReason ?? 'ESCAPE'}`}
              </div>
            ) : null}

            <div className="md:hidden text-[10px] font-mono text-amber-300 pt-1 border-t border-slate-800">
              EARTH SIGNAL DELAY: 1.28s — AUTONOMOUS MODE LOCKED
            </div>

            {telemetry.landed ? (
              <div
                className={`mt-0.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] ${
                  telemetry.safeTouchdown
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-rose-500/60 bg-rose-500/20 text-rose-200'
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

          {/* Bottom Right: Compact Telemetry Readouts & Sparkline Charts */}
          <TelemetrySparklines telemetry={telemetry} />

          {/* Off-Nominal Fault Injection Panel */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-2.5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                Off-Nominal Fault Injection
              </span>
              <span className="text-[10px] font-mono text-slate-500">STRESS TEST</span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={spawnSurpriseBoulderAtTarget}
                disabled={telemetry.landed}
                className={`col-span-2 flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition disabled:opacity-40 ${
                  faults.surpriseBoulderSpawned
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Mountain className="w-3.5 h-3.5 text-amber-400" />
                  Spawn Surprise Boulder at Target
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  {faults.surpriseBoulderSpawned ? 'ACTIVE' : 'INJECT'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleThrustLoss20}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  faults.thrustLoss20
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Flame className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span className="truncate">20% Thrust Loss</span>
                </span>
                <span className="text-[10px] font-mono shrink-0 ml-1">
                  {faults.thrustLoss20 ? '80%' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleHighSensorNoise}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  faults.highSensorNoise
                    ? 'border-violet-500/60 bg-violet-500/15 text-violet-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Waves className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span className="truncate">High Sensor Noise</span>
                </span>
                <span className="text-[10px] font-mono shrink-0 ml-1">
                  {faults.highSensorNoise ? '4.5×σ' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={togglePlumeDustOcclusion}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  faults.plumeDustOcclusion
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
                title="Below-30 m regolith dust blowback (degrades optical contrast so GNC holds inertial target)"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Wind className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">Plume Dust &lt;30m</span>
                </span>
                <span className="text-[10px] font-mono shrink-0 ml-1">
                  {faults.plumeDustOcclusion ? 'HOLD' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleImuDrift}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  faults.imuDrift
                    ? 'border-orange-500/60 bg-orange-500/15 text-orange-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
                title="Inject gyroscope attitude bias & velocity drift into GNC IMU estimator"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <ShieldAlert className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                  <span className="truncate">Gyro / IMU Drift</span>
                </span>
                <span className="text-[10px] font-mono shrink-0 ml-1">
                  {faults.imuDrift ? '+BIAS' : 'OFF'}
                </span>
              </button>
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

export default App;
