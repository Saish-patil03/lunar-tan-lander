import { MonteCarloReport, runMonteCarloSuite } from '../sim/monteCarlo';

export interface MonteCarloWorkerRequest {
  type: 'RUN_MONTE_CARLO';
  missionCount: number;
  baseSeed: number;
}

export type MonteCarloWorkerResponse =
  | { type: 'PROGRESS'; completed: number; total: number }
  | { type: 'COMPLETE'; report: MonteCarloReport };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<MonteCarloWorkerRequest>) => void) | null;
  postMessage: (message: MonteCarloWorkerResponse) => void;
};

workerScope.onmessage = (event: MessageEvent<MonteCarloWorkerRequest>) => {
  const data = event.data;
  if (!data || data.type !== 'RUN_MONTE_CARLO') return;

  const report = runMonteCarloSuite({
    missionCount: data.missionCount,
    baseSeed: data.baseSeed,
    onProgress: (completed, total) => {
      // Throttle progress updates to every 5 missions to keep messaging overhead near zero
      if (completed % 5 === 0 || completed === total) {
        workerScope.postMessage({ type: 'PROGRESS', completed, total });
      }
    },
  });

  workerScope.postMessage({ type: 'COMPLETE', report });
};
