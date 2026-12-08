import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Play, RotateCcw } from 'lucide-react';
import {
  D_EarthMoon,
  DEFAULT_LAUNCH_VEHICLE,
  LLO_TARGET_ALTITUDE_M,
  R_Earth,
  R_Moon,
  calcDeltaV,
  calcHohmannTLI,
  calcLoiDetails,
  calcPropellantRequired,
} from '../sim/missionMath';
import {
  TERRAIN_GRID_SIZE,
  TERRAIN_WORLD_SIZE,
  generateLunarTerrain,
} from '../sim/terrain';
import { useSimStore } from '../state/simStore';

const SITE_CANDIDATES = [
  { name: 'Shackleton Crater Rim', coords: '89.5°S · 0.0°E', seed: 202604 },
  { name: 'de Gerlache Connecting Ridge', coords: '88.7°S · 68.3°W', seed: 44891 },
  { name: 'Malapert Massif Plateau', coords: '86.0°S · 12.9°E', seed: 91703 },
] as const;

export function TliTransferPhase({
  onProceedToLlo,
}: {
  onProceedToLlo: () => void;
}) {
  const [leoAltKm, setLeoAltKm] = useState(200);
  const [burnTriggered, setBurnTriggered] = useState(false);
  const [transferProgress, setTransferProgress] = useState(0);

  const tli = useMemo(
    () => calcHohmannTLI(R_Earth + leoAltKm * 1000, D_EarthMoon),
    [leoAltKm],
  );

  // TLI stage mass budget: remaining Stage 2/3 stack (payload 26 t + dry 2.8 t)
  const initialMassKg = DEFAULT_LAUNCH_VEHICLE.payloadMassKg;
  const tliIsp = 382;
  const propConsumedKg = useMemo(
    () => calcPropellantRequired(tliIsp, initialMassKg, tli.deltaV_TLI),
    [initialMassKg, tli.deltaV_TLI],
  );
  const finalMassKg = Math.max(1000, initialMassKg - propConsumedKg);
  const verifiedDv = useMemo(
    () => calcDeltaV(tliIsp, initialMassKg, finalMassKg),
    [initialMassKg, finalMassKg],
  );

  useEffect(() => {
    if (!burnTriggered || transferProgress >= 1) return;
    let rafId = 0;
    let lastMs = performance.now();
    const tick = (nowMs: number) => {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1);
      lastMs = nowMs;
      setTransferProgress((p) => {
        const next = Math.min(1, p + dt * 0.28);
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [burnTriggered, transferProgress]);

  // Parametric Keplerian Hohmann ellipse: Earth at left focus (-135, 0), LEO r=22, Moon r=315
  // Perigee x_p = -157 (tangent to LEO circle), Apogee x_a = +180 (tangent to Moon orbit circle)
  const earthX = -135;
  const leoR = 22;
  const moonOrbitR = 315;
  const trueAnomaly = transferProgress * Math.PI;
  const rx = 168.5;
  const ry = 83.2;
  const cx = 11.5;
  const scX = cx - rx * Math.cos(trueAnomaly);
  const scY = -ry * Math.sin(trueAnomaly);
  const elapsedHours = transferProgress * tli.timeOfFlightHours;

  return (
    <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
      {/* Left 70%: Precision Cislunar Hohmann Transfer Visualization */}
      <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06] bg-[#04060a] flex flex-col items-center justify-center p-6">
        <svg
          viewBox="-230 -150 490 300"
          className="w-full max-w-[780px] h-auto select-none"
          role="img"
          aria-label="Hohmann Trans-Lunar Injection Trajectory"
        >
          {/* Lunar Orbit Reference Arc */}
          <circle
            cx={earthX}
            cy={0}
            r={moonOrbitR}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeDasharray="3 5"
          />

          {/* 200 km LEO Parking Orbit Ring */}
          <circle
            cx={earthX}
            cy={0}
            r={leoR}
            fill="none"
            stroke="rgba(56,189,248,0.45)"
            strokeWidth={1.2}
          />

          {/* Full Reference Hohmann Ellipse (Faint Return Leg) */}
          <ellipse
            cx={cx}
            cy={0}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="rgba(255,255,255,0.09)"
            strokeWidth={1}
            strokeDasharray="2 4"
          />

          {/* Outbound TLI Arc (upper half from LEO perigee to lunar apogee) */}
          <path
            d={`M ${cx - rx},0 A ${rx} ${ry} 0 0 1 ${cx + rx},0`}
            fill="none"
            stroke="rgba(56,189,248,0.65)"
            strokeWidth={1.8}
          />

          {/* Earth */}
          <circle cx={earthX} cy={0} r={14} fill="#1d4ed8" />
          <circle
            cx={earthX}
            cy={0}
            r={16.5}
            fill="none"
            stroke="rgba(96,165,250,0.45)"
            strokeWidth={1.5}
          />
          <text
            x={earthX}
            y={38}
            textAnchor="middle"
            fill="rgba(255,255,255,0.6)"
            fontSize="9"
            fontFamily="IBM Plex Mono, monospace"
          >
            Earth ({leoAltKm} km LEO)
          </text>

          {/* TLI Burn Node at Perigee */}
          <circle cx={cx - rx} cy={0} r={3.2} fill="#f59e0b" />
          <text
            x={cx - rx - 4}
            y={18}
            textAnchor="middle"
            fill="rgba(251,191,36,0.9)"
            fontSize="8.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            TLI Burn +{Math.round(tli.deltaV_TLI)} m/s
          </text>

          {/* Moon Arrival Point at Apogee */}
          <circle cx={cx + rx} cy={0} r={8.5} fill="#cbd5e1" />
          <circle
            cx={cx + rx}
            cy={0}
            r={15}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeDasharray="2 2"
          />
          <text
            x={cx + rx}
            y={28}
            textAnchor="middle"
            fill="rgba(255,255,255,0.65)"
            fontSize="9"
            fontFamily="IBM Plex Mono, monospace"
          >
            Moon SOI (384,400 km)
          </text>

          {/* Live Transfer Spacecraft Marker */}
          <circle cx={scX} cy={scY} r={4.5} fill="#ffffff" />
          <circle
            cx={scX}
            cy={scY}
            r={9}
            fill="none"
            stroke="rgba(56,189,248,0.65)"
            strokeWidth={1}
          />
          <text
            x={scX}
            y={scY - 12}
            textAnchor="middle"
            fill="rgba(255,255,255,0.85)"
            fontSize="8.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            T+{elapsedHours.toFixed(1)} h
          </text>
        </svg>

        {/* Bottom Transport Bar */}
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-1 rounded-full bg-black/60 p-1 backdrop-blur-md ring-1 ring-white/[0.09] mt-4">
          <button
            type="button"
            onClick={() => {
              if (transferProgress >= 1) setTransferProgress(0);
              setBurnTriggered((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-[11px] font-semibold text-black hover:bg-white/90 transition whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            {transferProgress >= 1
              ? 'Replay Transfer'
              : burnTriggered
                ? 'Pause Coast'
                : 'Ignite TLI Burn'}
          </button>

          <button
            type="button"
            onClick={() => {
              setBurnTriggered(false);
              setTransferProgress(0);
            }}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-white/70 hover:text-white transition"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>

          <span className="h-3 w-px bg-white/15 mx-1" />

          <button
            type="button"
            onClick={onProceedToLlo}
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/90 px-3 py-1 text-[11px] font-semibold text-black hover:bg-emerald-300 transition whitespace-nowrap"
          >
            3. Lunar Orbit Insertion
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Right 30%: Exact Hohmann Math Readout */}
      <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Trans-Lunar Injection
            </h2>
            <span className="font-mono text-[11px] text-sky-300">Hohmann</span>
          </div>

          <label className="flex flex-col gap-1.5 text-[11px] text-white/60">
            <div className="flex justify-between font-mono">
              <span>Parking Orbit Altitude</span>
              <span className="text-white/90">{leoAltKm} km</span>
            </div>
            <input
              type="range"
              min={160}
              max={400}
              step={10}
              value={leoAltKm}
              onChange={(e) => setLeoAltKm(Number(e.target.value))}
              className="minimal-slider"
            />
          </label>

          <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-1">
            <Metric label="Δv TLI Burn" value={`${tli.deltaV_TLI.toFixed(1)} m/s`} />
            <Metric
              label="Time of Flight"
              value={`${tli.timeOfFlightHours.toFixed(1)} h`}
            />
            <Metric
              label="Semi-Major Axis (a)"
              value={`${(tli.semiMajorAxis / 1000).toFixed(0)} km`}
            />
            <Metric label="Eccentricity (e)" value={tli.eccentricity.toFixed(4)} />
            <Metric label="LEO Velocity" value={`${tli.vLeo.toFixed(0)} m/s`} />
            <Metric
              label="Transfer Perigee v"
              value={`${tli.vTransferPerigee.toFixed(0)} m/s`}
            />
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        <section className="flex flex-col gap-3">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
            Tsiolkovsky Burn Budget
          </h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Metric label="Stage Stack Mass" value={`${(initialMassKg / 1000).toFixed(1)} t`} />
            <Metric label="Propellant Used" value={`${(propConsumedKg / 1000).toFixed(2)} t`} />
            <Metric label="Post-Burn Mass" value={`${(finalMassKg / 1000).toFixed(2)} t`} />
            <Metric label="Verified Δv" value={`${verifiedDv.toFixed(1)} m/s`} />
          </div>
        </section>

        <div className="mt-auto pt-2">
          <button
            type="button"
            onClick={onProceedToLlo}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-white py-2 px-4 text-[12px] font-semibold text-black hover:bg-white/90 transition"
          >
            Commit to 3. Lunar Orbit & Pick Site
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    </main>
  );
}

export function LunarOrbitSitePhase({
  onProceedToLanding,
}: {
  onProceedToLanding: () => void;
}) {
  const terrainSeed = useSimStore((s) => s.telemetry.terrainSeed);
  const setTerrainSeed = useSimStore((s) => s.setTerrainSeed);
  const randomizeTerrainSeed = useSimStore((s) => s.randomizeTerrainSeed);

  const [vInfMs, setVInfMs] = useState(910);
  const [loiCaptured, setLoiCaptured] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const loi = useMemo(
    () => calcLoiDetails(vInfMs, R_Moon + LLO_TARGET_ALTITUDE_M),
    [vInfMs],
  );

  const reconStats = useMemo(() => {
    const terrain = generateLunarTerrain(terrainSeed);
    const centerElev = terrain.getElevation(0, 0);
    const centerSlope = terrain.getSlopeDeg(0, 0);
    const boulderDist = terrain.getNearestBoulderDistance(0, 0);
    return { terrain, centerElev, centerSlope, boulderDist };
  }, [terrainSeed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { terrain } = reconStats;
    const size = TERRAIN_GRID_SIZE;
    const img = ctx.createImageData(size, size);
    const span = Math.max(1, terrain.maxElevation - terrain.minElevation);

    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const idx = z * size + x;
        const hNorm = (terrain.heights[idx] - terrain.minElevation) / span;
        const worldX = (x / (size - 1) - 0.5) * TERRAIN_WORLD_SIZE;
        const worldZ = (z / (size - 1) - 0.5) * TERRAIN_WORLD_SIZE;
        const slope = terrain.getSlopeDeg(worldX, worldZ);

        const base = 36 + hNorm * 145;
        const r = slope > 14 ? Math.min(255, base * 1.18 + 32) : base;
        const g = slope > 14 ? base * 0.78 : slope < 7 ? Math.min(255, base * 1.06 + 10) : base;
        const b = slope > 14 ? base * 0.72 : base * 0.98;

        const out = idx * 4;
        img.data[out] = Math.round(r);
        img.data[out + 1] = Math.round(g);
        img.data[out + 2] = Math.round(b);
        img.data[out + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [reconStats]);

  return (
    <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
      {/* Left 70%: Low Lunar Orbit Recon & Landing Zone Picker */}
      <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06] bg-[#04060a] flex flex-col items-center justify-center p-6 gap-5">
        <div className="relative w-full max-w-[440px] aspect-square rounded-lg overflow-hidden ring-1 ring-white/[0.12] bg-black">
          <canvas
            ref={canvasRef}
            width={TERRAIN_GRID_SIZE}
            height={TERRAIN_GRID_SIZE}
            className="w-full h-full object-cover"
          />

          {/* Orbital Recon Reticle */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-14 w-14 rounded-full border border-emerald-400/70" />
            <div className="absolute h-px w-20 bg-emerald-400/40" />
            <div className="absolute w-px h-20 bg-emerald-400/40" />
          </div>

          <div className="absolute top-3 left-3 rounded-full bg-black/70 px-2.5 py-1 font-mono text-[10.5px] text-white/85 ring-1 ring-white/[0.12]">
            100 km LLO Scan · Seed {terrainSeed}
          </div>

          <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between font-mono text-[10px] text-white/75">
            <span className="rounded bg-black/70 px-2 py-0.5">
              800 m × 800 m South Pole DEM
            </span>
            <span className="rounded bg-black/70 px-2 py-0.5">
              {reconStats.terrain.craters.length} craters · {reconStats.terrain.boulders.length} boulders
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {SITE_CANDIDATES.map((site) => (
            <button
              key={site.seed}
              type="button"
              onClick={() => setTerrainSeed(site.seed)}
              className={`rounded-full px-3 py-1.5 text-[11px] transition ring-1 ${
                terrainSeed === site.seed
                  ? 'bg-white text-black font-semibold ring-white'
                  : 'bg-white/[0.06] text-white/75 ring-white/[0.1] hover:bg-white/[0.12] hover:text-white'
              }`}
            >
              {site.name}
            </button>
          ))}
          <button
            type="button"
            onClick={randomizeTerrainSeed}
            className="rounded-full bg-white/[0.06] px-3 py-1.5 font-mono text-[11px] text-white/75 ring-1 ring-white/[0.1] hover:bg-white/[0.12] hover:text-white transition"
          >
            Random Seed
          </button>
        </div>
      </section>

      {/* Right 30%: LOI Orbital Mechanics & Site Selection Readout */}
      <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Lunar Orbit Insertion
            </h2>
            <span
              className={`font-mono text-[11px] ${
                loiCaptured ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {loiCaptured ? '100 km LLO Captured' : 'Approach Orbit'}
            </span>
          </div>

          <label className="flex flex-col gap-1.5 text-[11px] text-white/60">
            <div className="flex justify-between font-mono">
              <span>Arrival Excess v_∞</span>
              <span className="text-white/90">{vInfMs} m/s</span>
            </div>
            <input
              type="range"
              min={750}
              max={1150}
              step={10}
              value={vInfMs}
              onChange={(e) => setVInfMs(Number(e.target.value))}
              className="minimal-slider"
            />
          </label>

          <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-1">
            <Metric label="Δv LOI Capture" value={`${loi.deltaV_LOI.toFixed(1)} m/s`} />
            <Metric label="100 km Orbit v" value={`${loi.vCircular.toFixed(1)} m/s`} />
            <Metric label="Perilune Hyperbolic" value={`${loi.vHyperbolic.toFixed(1)} m/s`} />
            <Metric label="Orbit Period" value={`${loi.orbitalPeriodMin.toFixed(1)} min`} />
          </div>

          <button
            type="button"
            onClick={() => setLoiCaptured(true)}
            disabled={loiCaptured}
            className="mt-1 rounded-full bg-white/[0.08] py-1.5 px-3 text-[11px] font-medium text-white/90 ring-1 ring-white/[0.12] hover:bg-white/[0.14] disabled:bg-emerald-500/15 disabled:text-emerald-300 disabled:ring-emerald-500/30 transition"
          >
            {loiCaptured
              ? `LOI Burn Complete (−${loi.deltaV_LOI.toFixed(0)} m/s)`
              : `Execute LOI Retrograde Burn (−${loi.deltaV_LOI.toFixed(0)} m/s)`}
          </button>
        </section>

        <div className="h-px bg-white/[0.07]" />

        <section className="flex flex-col gap-3">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
            Target Zone Recon
          </h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Metric label="Terrain Seed" value={`${terrainSeed}`} />
            <Metric label="Center Elev" value={`${reconStats.centerElev.toFixed(1)} m`} />
            <Metric label="Pad Slope" value={`${reconStats.centerSlope.toFixed(1)} °`} />
            <Metric
              label="Nearest Boulder"
              value={
                Number.isFinite(reconStats.boulderDist)
                  ? `${reconStats.boulderDist.toFixed(1)} m`
                  : 'Clear'
              }
            />
          </div>
          <p className="text-[11px] text-white/50 leading-relaxed">
            Powered descent begins at 600 m altitude, 280 m uprange with autonomous
            optical hazard detection and divert targeting.
          </p>
        </section>

        <div className="mt-auto pt-2">
          <button
            type="button"
            onClick={onProceedToLanding}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-white py-2 px-4 text-[12px] font-semibold text-black hover:bg-white/90 transition"
          >
            Commit De-Orbit → 4. TRN Lunar Landing
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10.5px] text-white/50">{label}</span>
      <span className="font-mono text-[13px] font-medium text-white/95">
        {value}
      </span>
    </div>
  );
}
