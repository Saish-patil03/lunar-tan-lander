import { TelemetrySample, TelemetrySnapshot } from '../state/simStore';

interface MetricSpec {
  key: string;
  label: string;
  valueText: string;
  color: string;
  extract: (s: TelemetrySample) => number;
  fixedMin?: number;
  fixedMax?: number;
  highlight?: boolean;
}

function buildSparklinePath(
  samples: TelemetrySample[],
  extract: (s: TelemetrySample) => number,
  width: number,
  height: number,
  fixedMin?: number,
  fixedMax?: number,
): string {
  if (samples.length === 0) return '';
  if (samples.length === 1) {
    const y = height * 0.5;
    return `M 0 ${y.toFixed(1)} L ${width} ${y.toFixed(1)}`;
  }

  let min = fixedMin ?? Infinity;
  let max = fixedMax ?? -Infinity;
  if (fixedMin === undefined || fixedMax === undefined) {
    for (let i = 0; i < samples.length; i++) {
      const v = extract(samples[i]);
      if (fixedMin === undefined && v < min) min = v;
      if (fixedMax === undefined && v > max) max = v;
    }
  }
  const span = Math.max(1e-3, max - min);

  let d = '';
  for (let i = 0; i < samples.length; i++) {
    const x = (i / (samples.length - 1)) * width;
    const norm = Math.max(0, Math.min(1, (extract(samples[i]) - min) / span));
    const y = height - 2 - norm * (height - 4);
    d += i === 0 ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

export function TelemetrySparklines({ telemetry }: { telemetry: TelemetrySnapshot }) {
  const metrics: MetricSpec[] = [
    {
      key: 'alt',
      label: 'Altitude (AGL)',
      valueText: `${telemetry.agl.toFixed(1)} m`,
      color: '#38bdf8',
      extract: (s) => s.altitude,
      fixedMin: 0,
    },
    {
      key: 'vy',
      label: 'Vertical Speed',
      valueText: `${telemetry.vy.toFixed(2)} m/s`,
      color: '#34d399',
      extract: (s) => s.vy,
      highlight: telemetry.landed ? Math.abs(telemetry.vy) <= 2.0 : undefined,
    },
    {
      key: 'vh',
      label: 'Horiz Speed',
      valueText: `${telemetry.horizontalSpeed.toFixed(2)} m/s`,
      color: '#a78bfa',
      extract: (s) => s.horizontalSpeed,
      fixedMin: 0,
      highlight: telemetry.landed ? telemetry.horizontalSpeed <= 0.5 : undefined,
    },
    {
      key: 'tilt',
      label: 'Pitch / Tilt',
      valueText: `${telemetry.tiltDeg.toFixed(2)}°`,
      color: '#fbbf24',
      extract: (s) => s.tiltDeg,
      fixedMin: 0,
      fixedMax: 36,
      highlight: telemetry.landed ? telemetry.tiltDeg <= 5.0 : undefined,
    },
    {
      key: 'thr',
      label: 'Throttle',
      valueText: `${(telemetry.throttle * 100).toFixed(0)}%`,
      color: '#fb923c',
      extract: (s) => s.throttlePct,
      fixedMin: 0,
      fixedMax: 100,
    },
    {
      key: 'fuel',
      label: 'Propellant',
      valueText: `${telemetry.fuel.toFixed(1)} kg`,
      color: '#22d3ee',
      extract: (s) => s.fuelKg,
      fixedMin: 0,
      fixedMax: 300,
      highlight: telemetry.landed ? telemetry.fuel > 0 : undefined,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-2">
      {metrics.map((m) => {
        const borderStyle =
          m.highlight === true
            ? 'border-emerald-500/50 bg-emerald-500/10'
            : m.highlight === false
              ? 'border-rose-500/50 bg-rose-500/10'
              : 'border-slate-800 bg-slate-900/75';
        const path = buildSparklinePath(
          telemetry.history,
          m.extract,
          120,
          24,
          m.fixedMin,
          m.fixedMax,
        );

        return (
          <div key={m.key} className={`rounded-lg border px-2.5 py-2 flex flex-col gap-1 ${borderStyle}`}>
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">
                {m.label}
              </span>
              <span className="text-xs font-mono font-semibold text-slate-100">
                {m.valueText}
              </span>
            </div>
            <svg viewBox="0 0 120 24" className="h-5 w-full overflow-visible">
              <path
                d={path}
                fill="none"
                stroke={m.color}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        );
      })}
    </div>
  );
}
