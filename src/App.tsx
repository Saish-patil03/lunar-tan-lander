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
  Lock,
  Mountain,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Shuffle,
  Sun,
  Upload,
  Waves,
  Zap,
} from 'lucide-react';
import {
  CameraViewMode,
  getCappedPixelRatio,
  useSimStore,
} from './state/simStore';
import { LunarScene } from './components/LunarScene';
import { NadirSensorPreview } from './components/NadirSensorPreview';
import { TelemetrySparklines } from './components/TelemetrySparklines';
import { FlightReadinessModal } from './components/FlightReadinessModal';
import { GncPhase } from './sim/gnc';

const PHASE_LABELS: Record<GncPhase, string> = {
  BRAKING: 'BRAKING',
  HAZARD_DETECTION: 'HAZARD DETECTION',
  DIVERT_APPROACH: 'DIVERT',
  TERMINAL_DESCENT: 'TERMINAL',
  LANDED: 'TOUCHDOWN',
  ABORT: 'ABORT',
};

const PHASE_BADGE_STYLES: Record<GncPhase, string> = {
  BRAKING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  HAZARD_DETECTION: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  DIVERT_APPROACH: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
  TERMINAL_DESCENT: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  LANDED: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200',
  ABORT: 'border-rose-500/60 bg-rose-500/20 text-rose-200',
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

          {/* Top-Left Camera Switcher + Full Moon Phase Control */}
          <div className="absolute top-3 left-3 flex flex-col items-start gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800/90 bg-slate-950/80 p-1 backdrop-blur">
              <Camera className="w-3.5 h-3.5 text-cyan-400 mx-1.5" />
              {CAMERA_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCameraMode(m.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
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

          {/* Top-Right Autonomy Toggle & Target Legend */}
          <div className="absolute top-3 right-3 flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={toggleAutonomy}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium backdrop-blur transition ${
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
              {autonomyEnabled ? 'Autonomy ON (TRN)' : 'Autonomy OFF (Blind Landing)'}
            </button>

            <div className="pointer-events-none rounded-lg border border-slate-800/90 bg-slate-950/75 px-2.5 py-1 text-[10px] font-mono backdrop-blur flex items-center gap-2">
              <span className="flex items-center gap-1 text-rose-300">
                <span className="inline-block h-2 w-2 rounded-sm bg-rose-500" />
                Hazard ({telemetry.originalTargetX}, {telemetry.originalTargetZ})
              </span>
              <span className="text-slate-600">|</span>
              <span className="flex items-center gap-1 text-emerald-300">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
                Safe ({telemetry.targetX.toFixed(1)}, {telemetry.targetZ.toFixed(1)})
              </span>
            </div>
          </div>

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
        <aside className="flex-1 lg:w-[32%] lg:flex-none bg-slate-950 p-3 overflow-y-auto flex flex-col gap-3">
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
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5" />
                Off-Nominal Fault Injection
              </span>
              <span className="text-[10px] font-mono text-slate-500">STRESS TEST</span>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={spawnSurpriseBoulderAtTarget}
                disabled={telemetry.landed}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition disabled:opacity-40 ${
                  faults.surpriseBoulderSpawned
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2">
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
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  faults.thrustLoss20
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Flame className="w-3.5 h-3.5 text-rose-400" />
                  20% Engine Thrust Loss
                </span>
                <span className="text-[10px] font-mono">
                  {faults.thrustLoss20 ? 'ON (80% T)' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleHighSensorNoise}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  faults.highSensorNoise
                    ? 'border-violet-500/60 bg-violet-500/15 text-violet-200'
                    : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Waves className="w-3.5 h-3.5 text-violet-400" />
                  High Sensor Noise
                </span>
                <span className="text-[10px] font-mono">
                  {faults.highSensorNoise ? 'ON (4.5× σ)' : 'OFF'}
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
