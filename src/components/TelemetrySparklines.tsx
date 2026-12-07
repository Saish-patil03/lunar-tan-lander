import { TelemetrySample, TelemetrySnapshot } from '../state/simStore';

interface MetricSpec {
  key: string;
  label: string;
  value: string;
  unit: string;
  extract: (s: TelemetrySample) => number;
  fixedMin?: number;
  fixedMax?: number;
  statusColor?: 'ok' | 'fail';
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
      label: 'Altitude',
      value: telemetry.agl.toFixed(1),
      unit: 'm',
      extract: (s) => s.altitude,
      fixedMin: 0,
    },
    {
      key: 'vy',
      label: 'Vert Speed',
      value: telemetry.vy.toFixed(2),
      unit: 'm/s',
      extract: (s) => s.vy,
      statusColor: telemetry.landed
        ? Math.abs(telemetry.vy) <= 2.0
          ? 'ok'
          : 'fail'
        : undefined,
    },
    {
      key: 'vh',
      label: 'Horiz Speed',
      value: telemetry.horizontalSpeed.toFixed(2),
      unit: 'm/s',
      extract: (s) => s.horizontalSpeed,
      fixedMin: 0,
      statusColor: telemetry.landed
        ? telemetry.horizontalSpeed <= 0.5
          ? 'ok'
          : 'fail'
        : undefined,
    },
    {
      key: 'tilt',
      label: 'Tilt',
      value: telemetry.tiltDeg.toFixed(1),
      unit: 'deg',
      extract: (s) => s.tiltDeg,
      fixedMin: 0,
      fixedMax: 36,
      statusColor: telemetry.landed ? (telemetry.tiltDeg <= 5.0 ? 'ok' : 'fail') : undefined,
    },
    {
      key: 'thr',
      label: 'Throttle',
      value: (telemetry.throttle * 100).toFixed(0),
      unit: '%',
      extract: (s) => s.throttlePct,
      fixedMin: 0,
      fixedMax: 100,
    },
    {
      key: 'fuel',
      label: 'Propellant',
      value: telemetry.fuel.toFixed(1),
      unit: 'kg',
      extract: (s) => s.fuelKg,
      fixedMin: 0,
      fixedMax: 300,
      statusColor: telemetry.landed ? (telemetry.fuel > 0 ? 'ok' : 'fail') : undefined,
    },
  ];

  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-white/45">
        Telemetry
      </h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3.5">
        {metrics.map((m) => {
          const path = buildSparklinePath(
            telemetry.history,
            m.extract,
            120,
            18,
            m.fixedMin,
            m.fixedMax,
          );
          const stroke =
            m.statusColor === 'ok'
              ? '#34d399'
              : m.statusColor === 'fail'
                ? '#fb7185'
                : 'rgba(255, 255, 255, 0.55)';
          const numColor =
            m.statusColor === 'ok'
              ? 'text-emerald-300'
              : m.statusColor === 'fail'
                ? 'text-rose-300'
                : 'text-white/95';

          return (
            <div key={m.key} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[11px] text-white/45">{m.label}</span>
                <span className={`font-mono text-[13px] font-medium ${numColor}`}>
                  {m.value}
                  <span className="ml-0.5 text-[10px] text-white/35">{m.unit}</span>
                </span>
              </div>
              <svg viewBox="0 0 120 18" className="h-3.5 w-full overflow-visible">
                <path
                  d={path}
                  fill="none"
                  stroke={stroke}
                  strokeWidth="1.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          );
        })}
      </div>
    </section>
  );
}
