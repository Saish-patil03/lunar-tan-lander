import { TelemetrySample, TelemetrySnapshot } from '../state/simStore';

interface MetricSpec {
  key: string;
  label: string;
  numberText: string;
  unit: string;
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
      label: 'ALTITUDE AGL',
      numberText: telemetry.agl.toFixed(1),
      unit: 'm',
      color: '#38bdf8',
      extract: (s) => s.altitude,
      fixedMin: 0,
    },
    {
      key: 'vy',
      label: 'VERTICAL VEL',
      numberText: telemetry.vy.toFixed(2),
      unit: 'm/s',
      color: '#22c55e',
      extract: (s) => s.vy,
      highlight: telemetry.landed ? Math.abs(telemetry.vy) <= 2.0 : undefined,
    },
    {
      key: 'vh',
      label: 'HORIZ VEL',
      numberText: telemetry.horizontalSpeed.toFixed(2),
      unit: 'm/s',
      color: '#cbd5e1',
      extract: (s) => s.horizontalSpeed,
      fixedMin: 0,
      highlight: telemetry.landed ? telemetry.horizontalSpeed <= 0.5 : undefined,
    },
    {
      key: 'tilt',
      label: 'ATTITUDE TILT',
      numberText: telemetry.tiltDeg.toFixed(2),
      unit: 'deg',
      color: '#f59e0b',
      extract: (s) => s.tiltDeg,
      fixedMin: 0,
      fixedMax: 36,
      highlight: telemetry.landed ? telemetry.tiltDeg <= 5.0 : undefined,
    },
    {
      key: 'thr',
      label: 'THROTTLE',
      numberText: (telemetry.throttle * 100).toFixed(0),
      unit: '%',
      color: '#e2e8f0',
      extract: (s) => s.throttlePct,
      fixedMin: 0,
      fixedMax: 100,
    },
    {
      key: 'fuel',
      label: 'PROPELLANT',
      numberText: telemetry.fuel.toFixed(1),
      unit: 'kg',
      color: '#2dd4bf',
      extract: (s) => s.fuelKg,
      fixedMin: 0,
      fixedMax: 300,
      highlight: telemetry.landed ? telemetry.fuel > 0 : undefined,
    },
  ];

  return (
    <div className="rounded-[2px] border border-[#1b2432] bg-[#161f2c] grid grid-cols-2 gap-px overflow-hidden">
      {metrics.map((m) => {
        const cellAccent =
          m.highlight === true
            ? 'border-t-2 border-t-emerald-500 bg-[#08120e]'
            : m.highlight === false
              ? 'border-t-2 border-t-rose-500 bg-[#14090d]'
              : 'bg-[#080c12]';
        const path = buildSparklinePath(
          telemetry.history,
          m.extract,
          120,
          20,
          m.fixedMin,
          m.fixedMax,
        );

        return (
          <div key={m.key} className={`px-2.5 py-1.5 flex flex-col gap-1 ${cellAccent}`}>
            <div className="flex items-baseline justify-between gap-1">
              <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-slate-400">
                {m.label}
              </span>
              <span className="font-mono text-[13px] font-semibold text-slate-50 leading-none">
                {m.numberText}
                <span className="ml-0.5 text-[9px] font-normal text-slate-500">{m.unit}</span>
              </span>
            </div>
            <svg viewBox="0 0 120 20" className="h-4 w-full overflow-visible">
              <line
                x1={0}
                y1={10}
                x2={120}
                y2={10}
                stroke="rgba(148, 163, 184, 0.12)"
                strokeDasharray="2 3"
                strokeWidth="0.8"
              />
              <path
                d={path}
                fill="none"
                stroke={m.color}
                strokeWidth="1.45"
                strokeLinecap="square"
                strokeLinejoin="miter"
              />
            </svg>
          </div>
        );
      })}
    </div>
  );
}
