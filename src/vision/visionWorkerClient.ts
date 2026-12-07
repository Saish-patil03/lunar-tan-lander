import { NadirSensorFrame } from '../sim/nadirCamera';
import { LanderState } from '../sim/physics';
import { VisionInput, VisionOutput, analyzeNadirFrame } from './hazardPipeline';
import type { VisionWorkerRequest, VisionWorkerResponse } from '../workers/visionWorker';

export class VisionWorkerClient {
  private worker: Worker | null = null;
  private inFlight = false;
  private nextRequestId = 1;
  private readonly grayscaleScratch: Uint8Array;
  private onResult: (result: VisionOutput) => void;

  constructor(onResult: (result: VisionOutput) => void) {
    this.onResult = onResult;
    this.grayscaleScratch = new Uint8Array(128 * 128);

    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(
          new URL('../workers/visionWorker.ts', import.meta.url),
          { type: 'module' },
        );
        this.worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
          this.inFlight = false;
          if (event.data?.type === 'VISION_RESULT') {
            this.onResult(event.data.result);
          }
        };
        this.worker.onerror = () => {
          this.inFlight = false;
        };
      } catch {
        this.worker = null;
      }
    }
  }

  public submitFrame(
    frame: NadirSensorFrame,
    lander: LanderState,
    currentTarget: { x: number; z: number },
    originalTarget: { x: number; z: number },
    deltaVRemaining: number,
    altitude: number,
  ): void {
    if (this.inFlight) {
      return;
    }

    const pixelCount = frame.width * frame.height;
    const rgba = frame.rgba;
    const gray =
      pixelCount === this.grayscaleScratch.length
        ? this.grayscaleScratch
        : new Uint8Array(pixelCount);

    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      gray[i] = Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]);
    }

    // Copy typed arrays for transfer so the sensor's pre-allocated buffers remain reusable
    const grayCopy = new Uint8Array(gray);
    const depthCopy = new Float32Array(frame.depthRange);
    const elevCopy = new Float32Array(frame.elevationPatch);

    const payload: VisionInput = {
      width: frame.width,
      height: frame.height,
      fovDeg: frame.fovDeg,
      simTime: frame.simTime,
      grayscale: grayCopy,
      depthRange: depthCopy,
      elevationPatch: elevCopy,
      landerPos: { ...lander.position },
      landerVel: { ...lander.velocity },
      landerQuat: { ...lander.quaternion },
      altitude,
      cameraPos: { ...frame.cameraPos },
      cameraQuat: { ...frame.cameraQuat },
      currentTarget: { ...currentTarget },
      originalTarget: { ...originalTarget },
      deltaVRemaining,
      dustFactor: frame.dustFactor,
    };

    if (this.worker) {
      this.inFlight = true;
      const req: VisionWorkerRequest = {
        type: 'ANALYZE_FRAME',
        requestId: this.nextRequestId++,
        payload,
      };
      this.worker.postMessage(req, [
        grayCopy.buffer,
        depthCopy.buffer,
        elevCopy.buffer,
      ]);
      return;
    }

    // Fallback synchronous path if Worker API is unavailable
    const result = analyzeNadirFrame(payload);
    this.onResult(result);
  }

  public reset(): void {
    this.inFlight = false;
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.inFlight = false;
  }
}
