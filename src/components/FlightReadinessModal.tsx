import { CheckCircle2, AlertTriangle, X, Activity } from 'lucide-react';
import { MonteCarloReport } from '../sim/monteCarlo';

interface FlightReadinessModalProps {
  open: boolean;
  running: boolean;
  progress: { completed: number; total: number } | null;
  report: MonteCarloReport | null;
  onClose: () => void;
}

export function FlightReadinessModal({
  open,
  running,
  progress,
  report,
  onClose,
}: FlightReadinessModalProps) {
  if (!open) return null;

  const plotSize = 260;
  const maxRangeM = 4.0; // +/- 4.0 m target dispersion frame (with 3.0 m spec circle)
  const toPx = (m: number) =>
    plotSize * 0.5 + (Math.max(-maxRangeM, Math.min(maxRangeM, m)) / maxRangeM) * (plotSize * 0.44);
  const specRadiusPx = (3.0 / maxRangeM) * (plotSize * 0.44);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl rounded-[3px] border border-[#243144] bg-[#070b11] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-[#1b2432] bg-[#0b1018] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-sky-400" />
            <div>
              <h2 className="text-xs font-mono font-semibold uppercase tracking-[0.1em] text-slate-100">
                FLIGHT READINESS REPORT // 50-MISSION MONTE CARLO VERIFICATION
              </h2>
              <p className="text-[11px] font-mono text-slate-500">
                Randomized approach kinematics &amp; South Pole crater/boulder terrain seeds
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[2px] border border-[#222d3d] bg-[#0d131d] p-1 text-slate-400 hover:text-slate-100 hover:border-slate-500"
            aria-label="Close report"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex flex-col gap-3.5">
          {running ? (
            <div className="py-10 flex flex-col items-center gap-3">
              <div className="text-xs font-mono tracking-wider text-sky-300">
                EXECUTING MONTE CARLO WORKER... {progress?.completed ?? 0} / {progress?.total ?? 50}
              </div>
              <div className="h-1.5 w-72 overflow-hidden bg-[#141c28] border border-[#222d3d]">
                <div
                  className="h-full bg-sky-400 transition-all duration-150"
                  style={{
                    width: `${((progress?.completed ?? 0) / Math.max(1, progress?.total ?? 50)) * 100}%`,
                  }}
                />
              </div>
            </div>
          ) : report ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-[#1f2938] bg-[#0a0f16] px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  {report.successRatePct >= 90 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  )}
                  <div>
                    <div className="text-xs font-mono font-semibold text-slate-100">
                      {report.successRatePct >= 95
                        ? 'GO FOR POWERED DESCENT — FLIGHT READY'
                        : 'CONDITIONAL FLIGHT READINESS'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {report.successCount}/{report.missionCount} safe touchdowns in{' '}
                      {(report.durationMs / 1000).toFixed(2)}s ({Math.round(report.durationMs)} ms)
                    </div>
                  </div>
                </div>
                <span className="rounded-[2px] border border-emerald-500/45 bg-emerald-950/60 px-2.5 py-1 text-[11px] font-mono font-semibold text-emerald-300">
                  {report.successRatePct.toFixed(1)}% SUCCESS
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#1b2432] border border-[#1b2432] rounded-[2px] overflow-hidden">
                <MetricBox
                  label="SUCCESS RATE"
                  value={`${report.successRatePct.toFixed(1)}%`}
                  sub={`${report.successCount} / ${report.missionCount} passed`}
                />
                <MetricBox
                  label="AVG FUEL REM"
                  value={`${report.averageFuelRemainingKg.toFixed(1)} kg`}
                  sub="of 300 kg propellant"
                />
                <MetricBox
                  label="P95 TOUCHDOWN |Vy|"
                  value={`${report.p95VerticalSpeedMs.toFixed(2)} m/s`}
                  sub="Spec limit <= 2.00 m/s"
                />
                <MetricBox
                  label="P95 TOUCHDOWN TILT"
                  value={`${report.p95TiltDeg.toFixed(2)}°`}
                  sub="Spec limit <= 5.00°"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
                <div className="rounded-[2px] border border-[#1b2432] bg-[#0a0f16] p-3 flex flex-col items-center gap-2">
                  <div className="w-full flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-300">
                    <span>2D Target Dispersion (m)</span>
                    <span className="text-slate-400">
                      Mean {report.meanDispersionM.toFixed(2)} m
                    </span>
                  </div>
                  <svg
                    width={plotSize}
                    height={plotSize}
                    viewBox={`0 0 ${plotSize} ${plotSize}`}
                    className="border border-[#1b2432] bg-[#05080d]"
                  >
                    <line
                      x1={0}
                      y1={plotSize / 2}
                      x2={plotSize}
                      y2={plotSize / 2}
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                    />
                    <line
                      x1={plotSize / 2}
                      y1={0}
                      x2={plotSize / 2}
                      y2={plotSize}
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={plotSize / 2}
                      cy={plotSize / 2}
                      r={specRadiusPx}
                      fill="rgba(34, 197, 94, 0.06)"
                      stroke="rgba(34, 197, 94, 0.5)"
                      strokeDasharray="4 3"
                    />
                    <text
                      x={plotSize / 2 + specRadiusPx - 24}
                      y={plotSize / 2 - 4}
                      fill="#4ade80"
                      fontSize="9"
                      fontFamily="monospace"
                    >
                      3.0m
                    </text>

                    {report.missions.map((m) => {
                      const dx = m.touchdownX - m.targetX;
                      const dz = m.touchdownZ - m.targetZ;
                      return (
                        <circle
                          key={m.index}
                          cx={toPx(dx)}
                          cy={toPx(dz)}
                          r={3.2}
                          fill={m.success ? '#22c55e' : '#ef4444'}
                          fillOpacity={0.9}
                          stroke="#05080d"
                          strokeWidth={0.7}
                        >
                          <title>
                            {`Seed ${m.seed}: (${dx.toFixed(2)}, ${dz.toFixed(2)}) m | ${
                              m.success ? 'SAFE' : m.failureReason
                            }`}
                          </title>
                        </circle>
                      );
                    })}
                  </svg>
                  <div className="flex items-center gap-4 text-[10px] font-mono text-slate-400">
                    <span className="flex items-center gap-1.5 text-emerald-300">
                      <span className="h-2 w-2 bg-emerald-400" /> SAFE TOUCHDOWN
                    </span>
                    <span className="flex items-center gap-1.5 text-rose-300">
                      <span className="h-2 w-2 bg-rose-500" /> FAILURE
                    </span>
                  </div>
                </div>

                <div className="rounded-[2px] border border-[#1b2432] bg-[#0a0f16] p-3 flex flex-col gap-2 max-h-[318px]">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-300 flex justify-between border-b border-[#182130] pb-1.5">
                    <span>Per-Mission Diagnostics</span>
                    <span className="text-slate-500">50 SEEDS</span>
                  </div>
                  <div className="overflow-y-auto divide-y divide-[#151e2a] text-[10px] font-mono pr-1">
                    {report.missions.map((m) => (
                      <div
                        key={m.index}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-400">
                          #{String(m.index + 1).padStart(2, '0')} · {m.seed}
                        </span>
                        <span
                          className={
                            m.success ? 'text-emerald-300' : 'text-rose-300'
                          }
                        >
                          {m.success
                            ? `OK · ${m.fuelRemainingKg.toFixed(0)}kg · ${m.verticalSpeedMs.toFixed(2)}m/s`
                            : m.failureReason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function MetricBox({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="bg-[#080c12] p-2.5">
      <div className="text-[9px] font-mono uppercase tracking-wider text-slate-400">{label}</div>
      <div className="mt-0.5 text-base font-mono font-semibold text-slate-50">{value}</div>
      <div className="text-[9px] font-mono text-slate-500">{sub}</div>
    </div>
  );
}
