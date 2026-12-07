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
  const confidenceBarRef = useRef<HTMLDivElement>(null);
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

      // Clean optical boresight reticle overlay
      rawCtx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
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
            : '#38bdf8';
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
      if (confidenceBarRef.current) {
        const pct = res.opticalOccluded ? 20 : res.confidence;
        confidenceBarRef.current.style.width = `${pct}%`;
        confidenceBarRef.current.style.backgroundColor = res.opticalOccluded
          ? '#f59e0b'
          : res.confidence >= 60
            ? '#22c55e'
            : '#38bdf8';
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
    <div className="avionics-panel rounded-[2px] p-2.5 flex flex-col gap-2">
      <div className="flex items-center justify-between border-b border-[#182130] pb-1.5">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
          SENSOR &amp; VISION FEED · 5 HZ · 60° FOV
        </span>
        <span ref={altLabelRef} className="text-[10px] font-mono font-semibold text-slate-200">
          ALT -- m
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <div className="relative aspect-square w-full overflow-hidden rounded-[2px] border border-[#222d3d] bg-black">
            <canvas
              ref={rawCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute top-1 left-1 bg-[#05080d]/85 border border-slate-700/60 px-1 py-0.5 text-[9px] font-mono tracking-wider text-slate-200">
              NADIR CAM
            </span>
            <span
              ref={dustOverlayRef}
              style={{ display: 'none' }}
              className="pointer-events-none absolute bottom-1 left-1 border border-amber-500/60 bg-amber-950/90 px-1 py-0.5 text-[9px] font-mono text-amber-200"
            >
              DUST OCCLUDED
            </span>
          </div>
          <span className="text-[9px] font-mono uppercase tracking-wider text-slate-500 text-center">
            Raw Grayscale 128²
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <div className="relative aspect-square w-full overflow-hidden rounded-[2px] border border-[#222d3d] bg-black">
            <canvas
              ref={costmapCanvasRef}
              width={NADIR_RES}
              height={NADIR_RES}
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute top-1 left-1 bg-[#05080d]/85 border border-slate-700/60 px-1 py-0.5 text-[9px] font-mono tracking-wider text-emerald-300">
              COSTMAP
            </span>
          </div>
          <span className="text-[9px] font-mono uppercase tracking-wider text-slate-400 text-center">
            Hazard Map (G/Y/R)
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 pt-1.5 border-t border-[#182130]">
        <div className="flex items-center gap-2 min-w-0">
          <span ref={confidenceLabelRef} className="text-slate-200 shrink-0">
            CONF --%
          </span>
          <div className="h-1 w-14 bg-[#161e2b] overflow-hidden">
            <div ref={confidenceBarRef} className="h-full w-0 bg-sky-400 transition-all duration-150" />
          </div>
        </div>
        <span ref={scaleLabelRef} className="text-slate-400 shrink-0">
          -- m/px
        </span>
      </div>
    </div>
  );
}
