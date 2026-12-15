import { Chess } from 'chess.js';
import type { PvLine } from '../contracts';
import { normalizeUciScoreToWhite } from './winProbability';

export interface EngineEvalRequest {
  fen: string;
  depth: number;
  multipv: number;
  timeoutMs?: number;
}

export interface EngineEvalResult {
  fen: string;
  depth: number;
  lines: PvLine[];
  bestMoveUci: string | null;
}

const STOCKFISH_WORKER_PATH = '/stockfish/stockfish-19-lite-single.js';

function uciLineToSan(fen: string, pvUci: string[], maxPlies = 6): string[] {
  const chess = new Chess(fen);
  const sanMoves: string[] = [];
  for (const uci of pvUci.slice(0, maxPlies)) {
    if (uci.length < 4) break;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    try {
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      sanMoves.push(move.san);
    } catch {
      break;
    }
  }
  return sanMoves;
}

function checkTerminalPosition(fen: string): EngineEvalResult | null {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) {
      const sideToMove = chess.turn();
      const mate = sideToMove === 'w' ? -1 : 1;
      return {
        fen,
        depth: 0,
        lines: [
          {
            multipv: 1,
            depth: 0,
            cp: null,
            mate,
            pvUci: [],
            pvSan: [],
          },
        ],
        bestMoveUci: null,
      };
    }
    if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isThreefoldRepetition()) {
      return {
        fen,
        depth: 0,
        lines: [
          {
            multipv: 1,
            depth: 0,
            cp: 0,
            mate: null,
            pvUci: [],
            pvSan: [],
          },
        ],
        bestMoveUci: null,
      };
    }
    if (chess.moves().length === 0) {
      return {
        fen,
        depth: 0,
        lines: [{ multipv: 1, depth: 0, cp: 0, mate: null, pvUci: [], pvSan: [] }],
        bestMoveUci: null,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function parseInfoLine(
  line: string,
  fen: string,
): { line: PvLine; isBound: boolean } | null {
  if (!line.startsWith('info ') || !line.includes(' score ') || !line.includes(' pv ')) {
    return null;
  }

  const depthMatch = /\bdepth\s+(\d+)/.exec(line);
  const multipvMatch = /\bmultipv\s+(\d+)/.exec(line);
  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)/.exec(line);
  const pvMatch = /\bpv\s+(.+)$/.exec(line);

  if (!depthMatch?.[1] || !scoreMatch?.[1] || !scoreMatch[2] || !pvMatch?.[1]) {
    return null;
  }

  const depth = Number(depthMatch[1]);
  const multipv = multipvMatch?.[1] ? Number(multipvMatch[1]) : 1;
  const scoreType = scoreMatch[1] as 'cp' | 'mate';
  const rawValue = Number(scoreMatch[2]);
  const isBound = /\b(?:upperbound|lowerbound)\b/.test(line);

  const normalized = normalizeUciScoreToWhite(scoreType, rawValue, fen);
  const pvUci = pvMatch[1].trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const pvSan = uciLineToSan(fen, pvUci, 6);

  return {
    line: {
      multipv,
      depth,
      cp: normalized.cp,
      mate: normalized.mate,
      pvUci,
      pvSan,
    },
    isBound,
  };
}

export class StockfishUciWorker {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private currentMultiPv = 1;
  private activeJob: {
    fen: string;
    targetDepth: number;
    linesByMultiPv: Map<number, { line: PvLine; isBound: boolean }>;
    resolve: (res: EngineEvalResult) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;
  private disposed = false;

  async init(): Promise<void> {
    if (this.disposed) {
      throw new Error('Stockfish worker disposed');
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const worker = new Worker(STOCKFISH_WORKER_PATH);
      this.worker = worker;
      let uciOkSeen = false;
      let settled = false;

      const initTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Stockfish WASM init timeout (uci/isready)'));
          this.terminate();
        }
      }, 20000);

      worker.onerror = (ev) => {
        const msg = ev.message || 'Stockfish Worker load error';
        if (!settled) {
          settled = true;
          clearTimeout(initTimeout);
          reject(new Error(msg));
        } else if (this.activeJob) {
          const job = this.activeJob;
          this.activeJob = null;
          if (job.timer) clearTimeout(job.timer);
          job.reject(new Error(msg));
        }
      };

      worker.onmessage = (ev: MessageEvent<unknown>) => {
        const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
        const lines = raw.split(/\r?\n/);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          if (!settled) {
            if (line === 'uciok' && !uciOkSeen) {
              uciOkSeen = true;
              worker.postMessage('setoption name Hash value 16');
              worker.postMessage('setoption name MultiPV value 1');
              worker.postMessage('isready');
              continue;
            }
            if (line === 'readyok' && uciOkSeen) {
              settled = true;
              clearTimeout(initTimeout);
              resolve();
              continue;
            }
          }

          if (this.activeJob) {
            this.handleJobLine(line);
          }
        }
      };

      worker.postMessage('uci');
    });

    return this.readyPromise;
  }

  private handleJobLine(line: string): void {
    const job = this.activeJob;
    if (!job) return;

    if (line.startsWith('info ')) {
      const parsed = parseInfoLine(line, job.fen);
      if (parsed) {
        const existing = job.linesByMultiPv.get(parsed.line.multipv);
        if (
          !existing ||
          parsed.line.depth > existing.line.depth ||
          (parsed.line.depth === existing.line.depth && existing.isBound && !parsed.isBound)
        ) {
          job.linesByMultiPv.set(parsed.line.multipv, parsed);
        }
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      const bestMoveUci = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
      this.activeJob = null;
      if (job.timer) clearTimeout(job.timer);

      const sortedLines = Array.from(job.linesByMultiPv.values())
        .map((entry) => entry.line)
        .sort((a, b) => a.multipv - b.multipv);

      const maxDepth = sortedLines.reduce(
        (acc, item) => Math.max(acc, item.depth),
        0,
      );

      job.resolve({
        fen: job.fen,
        depth: maxDepth || job.targetDepth,
        lines: sortedLines,
        bestMoveUci: bestMoveUci ?? sortedLines[0]?.pvUci[0] ?? null,
      });
    }
  }

  async evaluate(req: EngineEvalRequest): Promise<EngineEvalResult> {
    if (this.disposed) {
      throw new Error('Stockfish worker disposed');
    }

    const terminal = checkTerminalPosition(req.fen);
    if (terminal) {
      return terminal;
    }

    await this.init();
    if (!this.worker || this.disposed) {
      throw new Error('Stockfish worker not available');
    }

    if (this.activeJob) {
      throw new Error('Stockfish worker is already busy');
    }

    const timeoutMs = req.timeoutMs ?? 25000;

    return new Promise<EngineEvalResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.activeJob && this.worker) {
          this.worker.postMessage('stop');
          setTimeout(() => {
            if (this.activeJob) {
              const stalled = this.activeJob;
              this.activeJob = null;
              stalled.reject(new Error(`Stockfish evaluation timeout after ${timeoutMs}ms`));
            }
          }, 1000);
        }
      }, timeoutMs);

      this.activeJob = {
        fen: req.fen,
        targetDepth: req.depth,
        linesByMultiPv: new Map(),
        resolve,
        reject,
        timer,
      };

      if (this.currentMultiPv !== req.multipv) {
        this.currentMultiPv = req.multipv;
        this.worker!.postMessage(`setoption name MultiPV value ${req.multipv}`);
      }
      this.worker!.postMessage(`position fen ${req.fen}`);
      this.worker!.postMessage(`go depth ${req.depth}`);
    });
  }

  cancelCurrent(): void {
    if (this.worker && this.activeJob) {
      this.worker.postMessage('stop');
    }
  }

  terminate(): void {
    this.disposed = true;
    if (this.activeJob) {
      const job = this.activeJob;
      this.activeJob = null;
      if (job.timer) clearTimeout(job.timer);
      job.reject(new DOMException('Cancelled', 'AbortError'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.readyPromise = null;
  }
}
