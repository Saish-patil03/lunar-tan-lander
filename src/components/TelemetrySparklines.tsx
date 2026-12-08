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

interface SparkGeom {
  linePath: string;
  areaPath: string;
  endX: number;
  endY: number;
}

function buildSparklineGeometry(
  samples: TelemetrySample[],
  extract: (s: TelemetrySample) => number,
  width: number,
  height: number,
  fixedMin?: number,
  fixedMax?: number,
): SparkGeom {
  if (samples.length === 0) {
    return { linePath: '', areaPath: '', endX: 0, endY: height };
  }
  if (samples.length === 1) {
    const y = height * 0.55;
    return {
      linePath: `M 0 ${y.toFixed(1)} L ${width} ${y.toFixed(1)}`,
      areaPath: `M 0 ${y.toFixed(1)} L ${width} ${y.toFixed(1)} L ${width} ${height} L 0 ${height} Z`,
      endX: width,
      endY: y,
    };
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
  let lastX = 0;
  let lastY = height;
  for (let i = 0; i < samples.length; i++) {
    const x = (i / (samples.length - 1)) * width;
    const norm = Math.max(0, Math.min(1, (extract(samples[i]) - min) / span));
    const y = height - 2 - norm * (height - 4);
    d += i === 0 ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
    lastX = x;
    lastY = y;
  }

  const areaPath = `${d} L ${lastX.toFixed(1)} ${height} L 0 ${height} Z`;
  return { linePath: d, areaPath, endX: lastX, endY: lastY };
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
      unit: '°',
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
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
        Telemetry
      </h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3.5">
        {metrics.map((m) => {
          const geom = buildSparklineGeometry(
            telemetry.history,
            m.extract,
            120,
            20,
            m.fixedMin,
            m.fixedMax,
          );
          const stroke =
            m.statusColor === 'ok'
              ? '#34d399'
              : m.statusColor === 'fail'
                ? '#fb7185'
                : 'rgba(255, 255, 255, 0.72)';
          const gradId = `spark-grad-${m.key}`;
          const fillStop =
            m.statusColor === 'ok'
              ? '#34d399'
              : m.statusColor === 'fail'
                ? '#fb7185'
                : '#ffffff';
          const numColor =
            m.statusColor === 'ok'
              ? 'text-emerald-300'
              : m.statusColor === 'fail'
                ? 'text-rose-300'
                : 'text-white';

          return (
            <div key={m.key} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-1.5">
                <span className="text-[11px] text-white/50">{m.label}</span>
                <span className={`font-mono text-[13.5px] font-medium leading-none ${numColor}`}>
                  {m.value}
                  <span className="ml-1 text-[10px] font-normal text-white/45">{m.unit}</span>
                </span>
              </div>
              <svg viewBox="0 0 120 20" className="h-4 w-full overflow-visible">
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={fillStop} stopOpacity="0.16" />
                    <stop offset="100%" stopColor={fillStop} stopOpacity="0" />
                  </linearGradient>
                </defs>
                <line
                  x1={0}
                  y1={19.5}
                  x2={120}
                  y2={19.5}
                  stroke="rgba(255, 255, 255, 0.06)"
                  strokeWidth="0.75"
                />
                {geom.areaPath ? <path d={geom.areaPath} fill={`url(#${gradId})`} /> : null}
                {geom.linePath ? (
                  <path
                    d={geom.linePath}
                    fill="none"
                    stroke={stroke}
                    strokeWidth="1.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : null}
                {geom.linePath ? (
                  <circle cx={geom.endX} cy={geom.endY} r={1.6} fill={stroke} />
                ) : null}
              </svg>
            </div>
          );
        })}
      </div>
    </section>
  );
}
