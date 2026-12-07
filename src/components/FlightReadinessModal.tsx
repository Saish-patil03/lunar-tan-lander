import { X } from 'lucide-react';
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

  const plotSize = 248;
  const maxRangeM = 4.0;
  const toPx = (m: number) =>
    plotSize * 0.5 + (Math.max(-maxRangeM, Math.min(maxRangeM, m)) / maxRangeM) * (plotSize * 0.44);
  const specRadiusPx = (3.0 / maxRangeM) * (plotSize * 0.44);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-lg border border-white/[0.1] bg-[#090b0f] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-medium text-white">
              50-Mission Monte Carlo Verification
            </h2>
            <p className="text-[11px] text-white/45">
              Randomized initial kinematics and South Pole crater/boulder seeds
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-white/45 hover:bg-white/[0.06] hover:text-white transition"
            aria-label="Close report"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-5">
          {running ? (
            <div className="py-12 flex flex-col items-center gap-3">
              <div className="text-xs font-mono text-white/75">
                Running missions... {progress?.completed ?? 0} / {progress?.total ?? 50}
              </div>
              <div className="h-1 w-64 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-white transition-all duration-150"
                  style={{
                    width: `${((progress?.completed ?? 0) / Math.max(1, progress?.total ?? 50)) * 100}%`,
                  }}
                />
              </div>
            </div>
          ) : report ? (
            <>
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
                <div>
                  <div className="text-sm font-medium text-white">
                    {report.successRatePct >= 95
                      ? 'Flight Ready'
                      : 'Conditional Readiness'}
                  </div>
                  <div className="text-xs font-mono text-white/45 mt-0.5">
                    {report.successCount}/{report.missionCount} safe touchdowns ·{' '}
                    {(report.durationMs / 1000).toFixed(2)}s
                  </div>
                </div>
                <span
                  className={`font-mono text-sm font-medium ${
                    report.successRatePct >= 90 ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {report.successRatePct.toFixed(1)}%
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <MetricStat
                  label="Success"
                  value={`${report.successRatePct.toFixed(1)}%`}
                  sub={`${report.successCount}/${report.missionCount} passed`}
                />
                <MetricStat
                  label="Avg Fuel"
                  value={`${report.averageFuelRemainingKg.toFixed(1)} kg`}
                  sub="of 300 kg"
                />
                <MetricStat
                  label="P95 |Vy|"
                  value={`${report.p95VerticalSpeedMs.toFixed(2)} m/s`}
                  sub="<= 2.00 m/s"
                />
                <MetricStat
                  label="P95 Tilt"
                  value={`${report.p95TiltDeg.toFixed(2)}°`}
                  sub="<= 5.00°"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start pt-2 border-t border-white/[0.07]">
                <div className="flex flex-col items-center gap-2">
                  <div className="w-full flex items-center justify-between text-[11px] text-white/50">
                    <span>Landing Dispersion</span>
                    <span className="font-mono">Mean {report.meanDispersionM.toFixed(2)} m</span>
                  </div>
                  <svg
                    width={plotSize}
                    height={plotSize}
                    viewBox={`0 0 ${plotSize} ${plotSize}`}
                    className="rounded border border-white/[0.08] bg-black"
                  >
                    <line
                      x1={0}
                      y1={plotSize / 2}
                      x2={plotSize}
                      y2={plotSize / 2}
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray="3 3"
                    />
                    <line
                      x1={plotSize / 2}
                      y1={0}
                      x2={plotSize / 2}
                      y2={plotSize}
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={plotSize / 2}
                      cy={plotSize / 2}
                      r={specRadiusPx}
                      fill="rgba(52, 211, 153, 0.05)"
                      stroke="rgba(52, 211, 153, 0.45)"
                      strokeDasharray="4 3"
                    />
                    <text
                      x={plotSize / 2 + specRadiusPx - 24}
                      y={plotSize / 2 - 4}
                      fill="rgba(52, 211, 153, 0.8)"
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
                          r={3}
                          fill={m.success ? '#34d399' : '#fb7185'}
                          fillOpacity={0.9}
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
                </div>

                <div className="flex flex-col gap-2 max-h-[280px]">
                  <div className="text-[11px] text-white/50 flex justify-between">
                    <span>Mission Log</span>
                    <span className="font-mono">50 seeds</span>
                  </div>
                  <div className="overflow-y-auto divide-y divide-white/[0.06] text-[11px] font-mono pr-1">
                    {report.missions.map((m) => (
                      <div
                        key={m.index}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-white/40">
                          #{String(m.index + 1).padStart(2, '0')} · {m.seed}
                        </span>
                        <span className={m.success ? 'text-white/80' : 'text-rose-300'}>
                          {m.success
                            ? `${m.fuelRemainingKg.toFixed(0)}kg · ${m.verticalSpeedMs.toFixed(2)}m/s`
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

function MetricStat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div>
      <div className="text-[11px] text-white/40">{label}</div>
      <div className="mt-0.5 text-base font-mono font-medium text-white">{value}</div>
      <div className="text-[10px] font-mono text-white/35">{sub}</div>
    </div>
  );
}
