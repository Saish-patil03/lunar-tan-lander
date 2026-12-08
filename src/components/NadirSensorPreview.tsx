import { useEffect, useRef } from 'react';
import { NADIR_RES, NadirSensorFrame } from '../sim/nadirCamera';
import {
  VisionOutput,
  projectWorldPointToNadirPixel,
} from '../vision/hazardPipeline';
import { simTransientRef } from '../state/simStore';

/**
 * Minimal dual 128x128 Nadir Camera & Hazard Costmap feed driven by DOM refs (zero React re-renders).
 */
export function NadirSensorPreview() {
  const rawCanvasRef = useRef<HTMLCanvasElement>(null);
  const costmapCanvasRef = useRef<HTMLCanvasElement>(null);
  const metaLabelRef = useRef<HTMLSpanElement>(null);
  const dustBadgeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const rawCtx = rawCanvasRef.current?.getContext('2d');
    const costmapCtx = costmapCanvasRef.current?.getContext('2d');
    if (!rawCtx || !costmapCtx) return;

    const rawImageData = rawCtx.createImageData(NADIR_RES, NADIR_RES);
    const costmapImageData = costmapCtx.createImageData(NADIR_RES, NADIR_RES);

    let lastAltText = '-- m';
    let lastScaleText = '--';
    let lastConfText = '';

    const syncMetaLabel = () => {
      if (metaLabelRef.current) {
        const parts = [lastAltText, lastScaleText, lastConfText].filter(Boolean);
        metaLabelRef.current.textContent = parts.join(' · ');
      }
    };

    const drawNadirFrame = (frame: NadirSensorFrame) => {
      const src = frame.rgba;
      const dst = rawImageData.data;
      const count = NADIR_RES * NADIR_RES;
      for (let i = 0; i < count; i++) {
        const o = i * 4;
        const lum = Math.round(0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2]);
        dst[o] = lum;
        dst[o + 1] = lum;
        dst[o + 2] = lum;
        dst[o + 3] = 255;
      }
      rawCtx.putImageData(rawImageData, 0, 0);

      // Clean optical boresight crosshair
      rawCtx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      rawCtx.lineWidth = 1;
      rawCtx.beginPath();
      rawCtx.arc(64, 64, 12, 0, Math.PI * 2);
      rawCtx.moveTo(64 - 19, 64);
      rawCtx.lineTo(64 - 5, 64);
      rawCtx.moveTo(64 + 5, 64);
      rawCtx.lineTo(64 + 19, 64);
      rawCtx.moveTo(64, 64 - 19);
      rawCtx.lineTo(64, 64 - 5);
      rawCtx.moveTo(64, 64 + 5);
      rawCtx.lineTo(64, 64 + 19);
      rawCtx.stroke();

      lastAltText = `${frame.centerRangeM.toFixed(0)} m`;
      syncMetaLabel();
    };

    const drawVisionResult = (res: VisionOutput) => {
      costmapImageData.data.set(res.costmapRgba);
      costmapCtx.putImageData(costmapImageData, 0, 0);

      const buf = simTransientRef.current;
      const latestFrame = buf.latestNadirFrame;
      if (latestFrame) {
        const env = res.reachability;
        const cosH = Math.cos(env.headingRad);
        const sinH = Math.sin(env.headingRad);
        const STEPS = 40;
        costmapCtx.save();
        costmapCtx.strokeStyle = !env.feasible
          ? '#fb7185'
          : env.availDivertDv < 45
            ? '#f59e0b'
            : 'rgba(255, 255, 255, 0.88)';
        costmapCtx.lineWidth = 1.25;
        costmapCtx.setLineDash([3, 2]);
        costmapCtx.beginPath();
        let started = false;
        for (let s = 0; s <= STEPS; s++) {
          const theta = (s / STEPS) * Math.PI * 2;
          const lx = Math.cos(theta) * env.semiMajorM;
          const lz = Math.sin(theta) * env.semiMinorM;
          const wx = env.centerX + lx * cosH - lz * sinH;
          const wz = env.centerZ + lx * sinH + lz * cosH;
          const wy = buf.terrain.getElevation(wx, wz);
          const px = projectWorldPointToNadirPixel(
            wx,
            wy,
            wz,
            latestFrame.cameraPos,
            latestFrame.cameraQuat,
            NADIR_RES,
            NADIR_RES,
            latestFrame.fovDeg,
          );
          if (px) {
            if (!started) {
              costmapCtx.moveTo(px.col, px.row);
              started = true;
            } else {
              costmapCtx.lineTo(px.col, px.row);
            }
          } else {
            started = false;
          }
        }
        costmapCtx.stroke();
        costmapCtx.restore();

        const origY = buf.terrain.getElevation(buf.gnc.originalTarget.x, buf.gnc.originalTarget.z);
        const origPx = projectWorldPointToNadirPixel(
          buf.gnc.originalTarget.x,
          origY,
          buf.gnc.originalTarget.z,
          latestFrame.cameraPos,
          latestFrame.cameraQuat,
          NADIR_RES,
          NADIR_RES,
          latestFrame.fovDeg,
        );
        if (origPx) {
          costmapCtx.strokeStyle = '#ef4444';
          costmapCtx.lineWidth = 1.8;
          costmapCtx.beginPath();
          costmapCtx.moveTo(origPx.col - 4, origPx.row - 4);
          costmapCtx.lineTo(origPx.col + 4, origPx.row + 4);
          costmapCtx.moveTo(origPx.col + 4, origPx.row - 4);
          costmapCtx.lineTo(origPx.col - 4, origPx.row + 4);
          costmapCtx.stroke();
        }
      }

      if (dustBadgeRef.current) {
        dustBadgeRef.current.style.display = res.opticalOccluded ? 'inline-block' : 'none';
      }

      lastScaleText = `${res.metersPerPixel.toFixed(1)} m/px`;
      lastConfText = res.opticalOccluded
        ? 'Inertial Hold'
        : res.confidence > 0
          ? `${res.confidence}% conf`
          : 'Scanning';
      syncMetaLabel();
    };

    if (simTransientRef.current.latestNadirFrame) {
      drawNadirFrame(simTransientRef.current.latestNadirFrame);
    }
    if (simTransientRef.current.latestVisionResult) {
      drawVisionResult(simTransientRef.current.latestVisionResult);
    }

    simTransientRef.current.nadirFrameListeners.add(drawNadirFrame);
    simTransientRef.current.visionListeners.add(drawVisionResult);
    return () => {
      simTransientRef.current.nadirFrameListeners.delete(drawNadirFrame);
      simTransientRef.current.visionListeners.delete(drawVisionResult);
    };
  }, []);

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
          Nadir Vision
        </h2>
        <span ref={metaLabelRef} className="text-[11px] font-mono text-white/65">
          --
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black ring-1 ring-white/[0.09]">
            <canvas
              ref={rawCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
            <span
              ref={dustBadgeRef}
              style={{ display: 'none' }}
              className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-mono text-amber-300"
            >
              Dust Occluded
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>Optical 128²</span>
            <span className="font-mono text-white/35">60°</span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="relative aspect-square w-full overflow-hidden rounded-md bg-black ring-1 ring-white/[0.09]">
            <canvas
              ref={costmapCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-white/50">
            <span>Costmap</span>
            <span className="inline-flex items-center gap-1.5 text-[9.5px] text-white/45">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400/90" />
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400/90" />
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-rose-500/90" />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
