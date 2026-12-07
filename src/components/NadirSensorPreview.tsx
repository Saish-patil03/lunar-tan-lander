import { useEffect, useRef } from 'react';
import { NADIR_RES, NadirSensorFrame } from '../sim/nadirCamera';
import {
  VisionOutput,
  projectWorldPointToNadirPixel,
} from '../vision/hazardPipeline';
import { simTransientRef } from '../state/simStore';

/**
 * Renders side-by-side 5 Hz 128x128 Raw Grayscale Nadir Camera Feed and
 * Live Hazard Costmap Overlay directly onto canvases via DOM refs (zero React re-renders).
 */
export function NadirSensorPreview() {
  const rawCanvasRef = useRef<HTMLCanvasElement>(null);
  const costmapCanvasRef = useRef<HTMLCanvasElement>(null);
  const altLabelRef = useRef<HTMLSpanElement>(null);
  const confidenceLabelRef = useRef<HTMLSpanElement>(null);
  const scaleLabelRef = useRef<HTMLSpanElement>(null);
  const dustOverlayRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const rawCtx = rawCanvasRef.current?.getContext('2d');
    const costmapCtx = costmapCanvasRef.current?.getContext('2d');
    if (!rawCtx || !costmapCtx) return;

    const rawImageData = rawCtx.createImageData(NADIR_RES, NADIR_RES);
    const costmapImageData = costmapCtx.createImageData(NADIR_RES, NADIR_RES);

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

      // Lunar optical reticle overlay
      rawCtx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      rawCtx.lineWidth = 1;
      rawCtx.beginPath();
      rawCtx.arc(64, 64, 14, 0, Math.PI * 2);
      rawCtx.moveTo(64 - 22, 64);
      rawCtx.lineTo(64 - 6, 64);
      rawCtx.moveTo(64 + 6, 64);
      rawCtx.lineTo(64 + 22, 64);
      rawCtx.moveTo(64, 64 - 22);
      rawCtx.lineTo(64, 64 - 6);
      rawCtx.moveTo(64, 64 + 6);
      rawCtx.lineTo(64, 64 + 22);
      rawCtx.stroke();

      if (altLabelRef.current) {
        altLabelRef.current.textContent = `ALT ${frame.centerRangeM.toFixed(1)} m`;
      }
    };

    const drawVisionResult = (res: VisionOutput) => {
      costmapImageData.data.set(res.costmapRgba);
      costmapCtx.putImageData(costmapImageData, 0, 0);

      // Overlay projected Real-Time Reachability Ellipse contour and unsafe target X onto 128x128 costmap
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
            : '#22d3ee';
        costmapCtx.lineWidth = 1.4;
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
          costmapCtx.lineWidth = 2;
          costmapCtx.beginPath();
          costmapCtx.moveTo(origPx.col - 4, origPx.row - 4);
          costmapCtx.lineTo(origPx.col + 4, origPx.row + 4);
          costmapCtx.moveTo(origPx.col + 4, origPx.row - 4);
          costmapCtx.lineTo(origPx.col - 4, origPx.row + 4);
          costmapCtx.stroke();
        }
      }

      if (dustOverlayRef.current) {
        dustOverlayRef.current.style.display = res.opticalOccluded ? 'inline-block' : 'none';
      }

      if (confidenceLabelRef.current) {
        confidenceLabelRef.current.textContent = res.opticalOccluded
          ? 'INERTIAL HOLD'
          : res.confidence > 0
            ? `CONF ${res.confidence}%`
            : 'SCANNING';
      }
      if (scaleLabelRef.current) {
        scaleLabelRef.current.textContent = `${res.metersPerPixel.toFixed(2)} m/px · R=${Math.round(res.reachability.maxReachM)}m`;
      }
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
    <div className="rounded-xl border border-slate-800 bg-slate-900/85 p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          Sensor &amp; Vision Feed (5 Hz · 60° FOV)
        </span>
        <span ref={altLabelRef} className="text-[11px] font-mono text-cyan-300">
          ALT -- m
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex flex-col gap-1">
          <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-slate-800 bg-black">
            <canvas
              ref={rawCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute top-1 left-1.5 rounded bg-slate-950/75 px-1 py-0.5 text-[9px] font-mono text-sky-300">
              NADIR CAM
            </span>
            <span
              ref={dustOverlayRef}
              style={{ display: 'none' }}
              className="pointer-events-none absolute bottom-1 left-1.5 rounded border border-amber-500/50 bg-amber-950/85 px-1.5 py-0.5 text-[9px] font-mono text-amber-200"
            >
              DUST OCCLUDED
            </span>
          </div>
          <span className="text-[10px] font-mono text-slate-400 text-center">
            Raw Grayscale (128×128)
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-slate-800 bg-black">
            <canvas
              ref={costmapCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute top-1 left-1.5 rounded bg-slate-950/75 px-1 py-0.5 text-[9px] font-mono text-emerald-300">
              COSTMAP
            </span>
          </div>
          <span className="text-[10px] font-mono text-emerald-300 text-center">
            Hazard Map (G/Y/R)
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-slate-800/80">
        <span ref={confidenceLabelRef} className="text-emerald-300">
          CONF --%
        </span>
        <span ref={scaleLabelRef}>-- m/px</span>
      </div>
    </div>
  );
}
