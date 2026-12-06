import { VisionInput, VisionOutput, analyzeNadirFrame } from '../vision/hazardPipeline';

export interface VisionWorkerRequest {
  type: 'ANALYZE_FRAME';
  requestId: number;
  payload: VisionInput;
}

export interface VisionWorkerResponse {
  type: 'VISION_RESULT';
  requestId: number;
  result: VisionOutput;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<VisionWorkerRequest>) => void) | null;
  postMessage: (message: VisionWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<VisionWorkerRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'ANALYZE_FRAME') return;

  const result = analyzeNadirFrame(data.payload);
  workerScope.postMessage(
    {
      type: 'VISION_RESULT',
      requestId: data.requestId,
      result,
    },
    [result.costmapRgba.buffer],
  );
};
