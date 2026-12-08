import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import {
  AscentPhase,
  DEFAULT_LAUNCH_VEHICLE,
  EarthAscentState,
  calcEarthAscentStep,
  createInitialEarthAscentState,
} from '../sim/missionMath';
import { useSimStore } from '../state/simStore';
import { EarthCameraMode, EarthLaunchScene } from './EarthLaunchScene';

export type TimeWarpOption = 1 | 5 | 20;

const ASCENT_PHASE_LABEL: Record<AscentPhase, string> = {
  PRELAUNCH: 'Pad Ready',
  STAGE_1_ASCENT: 'Stage 1 Ascent',
  STAGE_SEPARATION: 'Stage Sep Coast',
  STAGE_2_BURN: 'Stage 2 Burn',
  LEO_INSERTION: '200 km LEO Orbit',
};

const ASCENT_DOT_COLOR: Record<AscentPhase, string> = {
  PRELAUNCH: 'bg-white/60',
  STAGE_1_ASCENT: 'bg-amber-400',
  STAGE_SEPARATION: 'bg-sky-400',
  STAGE_2_BURN: 'bg-sky-400',
  LEO_INSERTION: 'bg-emerald-400',
};

const EARTH_CAMERA_MODES: { id: EarthCameraMode; label: string }[] = [
  { id: 'chase', label: 'Chase' },
  { id: 'pad', label: 'Pad' },
  { id: 'horizon', label: 'Horizon' },
];

const TIME_WARP_OPTIONS: TimeWarpOption[] = [1, 5, 20];

export function EarthLaunchPhase({
  onProceedToTli,
  onLeoAchieved,
}: {
  onProceedToTli: () => void;
  onLeoAchieved: () => void;
}) {
  const ecoMode = useSimStore((s) => s.ecoMode);
  const toggleEcoMode = useSimStore((s) => s.toggleEcoMode);

  const [running, setRunning] = useState(false);
  const [timeWarp, setTimeWarp] = useState<TimeWarpOption>(5);
  const [cameraMode, setCameraMode] = useState<EarthCameraMode>('chase');
  const [hud, setHud] = useState<EarthAscentState>(() =>
    createInitialEarthAscentState(),
  );

  const ascentRef = useRef<EarthAscentState>(hud);
  const invalidateRef = useRef<(() => void) | null>(null);
  const lastHudPublishRef = useRef(0);
  const leoNotifiedRef = useRef(false);

  const handleSceneReady = useCallback((invalidateFn: () => void) => {
    invalidateRef.current = invalidateFn;
    invalidateFn();
  }, []);

  const handleReset = useCallback(() => {
    const fresh = createInitialEarthAscentState();
    ascentRef.current = fresh;
    leoNotifiedRef.current = false;
    setRunning(false);
    setHud(fresh);
    invalidateRef.current?.();
  }, []);

  useEffect(() => {
    if (hud.leoAchieved && !leoNotifiedRef.current) {
      leoNotifiedRef.current = true;
      onLeoAchieved();
    }
  }, [hud.leoAchieved, onLeoAchieved]);

  useEffect(() => {
    if (!running) return;

    let rafId = 0;
    let prevMs = performance.now();
    const minFrameMs = ecoMode ? 1000 / 30 : 1000 / 60;

    const tick = (nowMs: number) => {
      const elapsedMs = nowMs - prevMs;
      if (elapsedMs >= minFrameMs) {
        prevMs = nowMs;
        const wallDt = Math.min(elapsedMs / 1000, 0.1);
        const simDt = wallDt * timeWarp;
        const next = calcEarthAscentStep(ascentRef.current, simDt);
        ascentRef.current = next;
        invalidateRef.current?.();

        if (nowMs - lastHudPublishRef.current >= 90 || (next.leoAchieved && !hud.leoAchieved)) {
          lastHudPublishRef.current = nowMs;
          setHud(next);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [running, ecoMode, timeWarp, hud.leoAchieved]);

  const milestones = [
    { label: 'Liftoff & Tower Clear', done: hud.altitudeM > 80 },
    { label: 'Max-Q Passage', done: hud.maxQPassed },
    { label: 'Stage 1 MECO & Sep', done: hud.stage1Separated },
    { label: 'Fairing Jettison (110 km)', done: hud.fairingJettisoned },
    { label: '200 km Circular LEO SECO', done: hud.leoAchieved },
  ];

  const activeStageLabel =
    hud.leoAchieved
      ? '200 km LEO Orbit'
      : hud.phase === 'STAGE_SEPARATION'
        ? 'Interstage Separation'
        : hud.activeStage === 1
          ? 'Stage 1 Booster'
          : 'Stage 2 Upper';

  return (
    <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
      {/* Left 70%: 3D Earth Ascent Viewport */}
      <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06]">
        <EarthLaunchScene
          ascentRef={ascentRef}
          cameraMode={cameraMode}
          onSceneReady={handleSceneReady}
        />

        {/* Top Floating Pills: Camera Presets + Live Phase / Max-Q Indicator */}
        <div className="pointer-events-none absolute top-3.5 left-4 right-4 flex flex-wrap items-start justify-between gap-2">
          <div className="pointer-events-auto inline-flex items-center rounded-full bg-black/55 p-0.5 backdrop-blur-md ring-1 ring-white/[0.09]">
            {EARTH_CAMERA_MODES.map((m) => (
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

          <div className="flex items-center gap-2">
            {hud.isMaxQWindow ? (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1 font-mono text-[11px] font-medium text-amber-300 ring-1 ring-amber-400/45 backdrop-blur-md">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                MAX-Q · {hud.dynamicPressureKpa.toFixed(1)} kPa
              </div>
            ) : null}

            <div className="inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-1 backdrop-blur-md ring-1 ring-white/[0.09] text-[11px]">
              <span className={`h-1.5 w-1.5 rounded-full ${ASCENT_DOT_COLOR[hud.phase]}`} />
              <span className="font-medium text-white/90">
                {ASCENT_PHASE_LABEL[hud.phase]}
              </span>
              <span className="font-mono text-white/55">
                T+{hud.time.toFixed(1)}s
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Floating Transport & Time Warp Capsule */}
        <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto inline-flex flex-wrap items-center gap-0.5 rounded-full bg-black/60 p-1 backdrop-blur-md ring-1 ring-white/[0.09]">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-[11px] font-semibold text-black hover:bg-white/90 transition whitespace-nowrap"
            >
              {running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {running
                ? 'Pause'
                : hud.time <= 0.01
                  ? 'Launch'
                  : hud.leoAchieved
                    ? 'Coast LEO'
                    : 'Resume'}
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-white/70 hover:text-white transition whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>

            <span className="h-3 w-px bg-white/15 mx-1" />

            {TIME_WARP_OPTIONS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setTimeWarp(w)}
                className={`rounded-full px-2 py-1 font-mono text-[11px] transition whitespace-nowrap ${
                  timeWarp === w
                    ? 'bg-white/[0.16] text-white'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {w}x
              </button>
            ))}

            <span className="h-3 w-px bg-white/15 mx-1" />

            <button
              type="button"
              onClick={toggleEcoMode}
              className="rounded-full px-2 py-1 font-mono text-[11px] text-white/60 hover:text-white transition whitespace-nowrap"
            >
              {ecoMode ? '30fps' : '60fps'}
            </button>
          </div>

          {hud.leoAchieved ? (
            <button
              type="button"
              onClick={onProceedToTli}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-400/90 px-3.5 py-1.5 text-[11px] font-semibold text-black hover:bg-emerald-300 transition whitespace-nowrap shadow-lg"
            >
              200 km LEO Reached · Proceed to TLI
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : null}
        </div>
      </section>

      {/* Right 30%: Launch Ascent Telemetry HUD */}
      <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Launch Telemetry
            </h2>
            <span className="font-mono text-[11px] text-white/65">
              {activeStageLabel}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-x-4 gap-y-3">
            <LaunchMetric
              label="Altitude"
              value={`${hud.altitudeKm.toFixed(1)} km`}
              sub="200 km LEO"
            />
            <LaunchMetric
              label="Downrange"
              value={`${hud.downrangeKm.toFixed(1)} km`}
            />
            <LaunchMetric
              label="Velocity"
              value={`${Math.round(hud.velocityMs)} m/s`}
              sub={`${Math.round(hud.targetOrbitalVelocityMs)} orb`}
            />
            <LaunchMetric
              label="Dyn. Press (q)"
              value={`${hud.dynamicPressureKpa.toFixed(1)} kPa`}
              sub={`Max-Q ${hud.maxQKpa.toFixed(1)} kPa`}
              highlight={hud.isMaxQWindow}
            />
            <LaunchMetric
              label="Acceleration"
              value={`${hud.accelerationG.toFixed(2)} G`}
              sub={`${Math.round(hud.throttle * 100)}% thr`}
            />
            <LaunchMetric
              label="Pitch"
              value={`${hud.pitchDeg.toFixed(1)} °`}
              sub={hud.altitudeKm < 140 ? 'Grav turn' : 'Orb trim'}
            />
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        {/* Stage Mass & Propellant */}
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Mass & Propellant
            </h2>
            <span className="font-mono text-[11px] text-white/65">
              {(hud.totalMassKg / 1000).toFixed(1)} t total
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            <PropellantBar
              label={hud.stage1Separated ? 'Stage 1 (Separated)' : 'Stage 1 Booster'}
              pct={hud.stage1PropPct}
              massTonnes={hud.stage1PropKg / 1000}
              capacityTonnes={DEFAULT_LAUNCH_VEHICLE.stage1PropMassKg / 1000}
              dimmed={hud.stage1Separated}
              barColor="bg-amber-400/90"
            />
            <PropellantBar
              label="Stage 2 Upper"
              pct={hud.stage2PropPct}
              massTonnes={hud.stage2PropKg / 1000}
              capacityTonnes={DEFAULT_LAUNCH_VEHICLE.stage2PropMassKg / 1000}
              dimmed={false}
              barColor="bg-sky-400/90"
            />
          </div>

          <div className="grid grid-cols-3 gap-x-4 pt-1">
            <LaunchMetric
              label="Payload Stack"
              value={`${(DEFAULT_LAUNCH_VEHICLE.payloadMassKg / 1000).toFixed(1)} t`}
            />
            <LaunchMetric
              label="Atm Density"
              value={
                hud.airDensityKgM3 >= 0.01
                  ? `${hud.airDensityKgM3.toFixed(2)}`
                  : hud.airDensityKgM3.toExponential(1)
              }
              sub="kg/m³"
            />
            <LaunchMetric
              label="Δv Expended"
              value={`${Math.round(hud.deltaVExpendedMs)}`}
              sub="m/s"
            />
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        {/* Ascent Flight Sequence */}
        <section className="flex flex-col gap-2.5">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
            Ascent Sequence
          </h2>
          <div className="flex flex-col gap-1.5">
            {milestones.map((m) => (
              <div
                key={m.label}
                className="flex items-center justify-between text-[11.5px]"
              >
                <span className={m.done ? 'text-white/90' : 'text-white/45'}>
                  {m.label}
                </span>
                <span
                  className={`font-mono text-[10.5px] ${
                    m.done ? 'text-emerald-300' : 'text-white/30'
                  }`}
                >
                  {m.done ? 'Done' : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        </section>

        <div className="mt-auto pt-2">
          <button
            type="button"
            onClick={onProceedToTli}
            className={`w-full inline-flex items-center justify-center gap-2 rounded-full py-2 px-4 text-[12px] font-medium transition ${
              hud.leoAchieved
                ? 'bg-emerald-400 text-black hover:bg-emerald-300 font-semibold'
                : 'bg-white/[0.08] text-white/80 ring-1 ring-white/[0.12] hover:bg-white/[0.14] hover:text-white'
            }`}
          >
            {hud.leoAchieved
              ? 'Proceed to 2. TLI Transfer'
              : 'Skip to 2. TLI Transfer'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    </main>
  );
}

function LaunchMetric({
  label,
  value,
  sub,
  highlight = false,
}: {
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10.5px] text-white/50">{label}</span>
      <span
        className={`font-mono text-[13px] font-medium ${
          highlight ? 'text-amber-300' : 'text-white/95'
        }`}
      >
        {value}
      </span>
      {sub ? (
        <span className="font-mono text-[10px] text-white/40">{sub}</span>
      ) : null}
    </div>
  );
}

function PropellantBar({
  label,
  pct,
  massTonnes,
  capacityTonnes,
  dimmed,
  barColor,
}: {
  label: string;
  pct: number;
  massTonnes: number;
  capacityTonnes: number;
  dimmed: boolean;
  barColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div className={`flex flex-col gap-1 ${dimmed ? 'opacity-45' : ''}`}>
      <div className="flex items-baseline justify-between text-[11px]">
        <span className="text-white/75">{label}</span>
        <span className="font-mono text-[10.5px] text-white/60">
          {massTonnes.toFixed(1)} / {capacityTonnes.toFixed(0)} t ({clamped.toFixed(0)}%)
        </span>
      </div>
      <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-150 ${barColor}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
