import {
  StockfishUciWorker,
  type EngineEvalRequest,
  type EngineEvalResult,
} from './uciWorker';

interface QueuedTask {
  req: EngineEvalRequest;
  signal?: AbortSignal;
  resolve: (res: EngineEvalResult) => void;
  reject: (err: Error) => void;
}

export class StockfishWorkerPool {
  readonly poolSize: number;
  private workers: StockfishUciWorker[] = [];
  private busyWorkers = new Set<StockfishUciWorker>();
  private queue: QueuedTask[] = [];
  private disposed = false;
  private onActivityChange?: (activeCount: number) => void;

  constructor(options?: {
    poolSize?: number;
    onActivityChange?: (activeCount: number) => void;
  }) {
    const cores =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 4;
    this.poolSize = options?.poolSize ?? Math.min(4, Math.max(2, cores - 1));
    this.onActivityChange = options?.onActivityChange;
  }

  getActiveCount(): number {
    return this.busyWorkers.size;
  }

  setOnActivityChange(cb: ((activeCount: number) => void) | undefined): void {
    this.onActivityChange = cb;
  }

  evaluate(req: EngineEvalRequest, signal?: AbortSignal): Promise<EngineEvalResult> {
    if (this.disposed || signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return new Promise<EngineEvalResult>((resolve, reject) => {
      const task: QueuedTask = { req, signal, resolve, reject };
      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(task);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
            reject(new DOMException('Aborted', 'AbortError'));
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.queue.push(task);
      this.pump();
    });
  }

  private getOrCreateIdleWorker(): StockfishUciWorker | null {
    for (const w of this.workers) {
      if (!this.busyWorkers.has(w)) {
        return w;
      }
    }
    if (this.workers.length < this.poolSize) {
      const worker = new StockfishUciWorker();
      this.workers.push(worker);
      return worker;
    }
    return null;
  }

  private pump(): void {
    if (this.disposed) return;

    while (this.queue.length > 0) {
      const worker = this.getOrCreateIdleWorker();
      if (!worker) break;

      const task = this.queue.shift()!;
      if (task.signal?.aborted) {
        task.reject(new DOMException('Aborted', 'AbortError'));
        continue;
      }

      this.busyWorkers.add(worker);
      this.onActivityChange?.(this.busyWorkers.size);

      worker
        .evaluate(task.req)
        .then((res) => {
          task.resolve(res);
        })
        .catch((err) => {
          task.reject(err instanceof Error ? err : new Error(String(err)));
        })
        .finally(() => {
          this.busyWorkers.delete(worker);
          this.onActivityChange?.(this.busyWorkers.size);
          this.pump();
        });
    }
  }

  cancelAll(): void {
    this.disposed = true;
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      task.reject(new DOMException('Cancelled', 'AbortError'));
    }
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers = [];
    this.busyWorkers.clear();
    this.onActivityChange?.(0);
  }
}
