import { useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { CheckSquare, Clock, ExternalLink } from 'lucide-react';
import type { CriticalMomentTelemetry } from '../../contracts';
import { getDisplayPositionForExample } from '../../analytics/boardUtils';
import { formatEvalShort } from '../../engine/winProbability';

interface InteractiveBoardProps {
  example: CriticalMomentTelemetry;
}

type BoardViewMode = 'before' | 'played' | 'best';

function uciToArrow(uci: string, color: string) {
  if (uci.length < 4) return null;
  return {
    startSquare: uci.slice(0, 2),
    endSquare: uci.slice(2, 4),
    color,
  };
}

function formatClock(sec: number | null): string | null {
  if (sec === null) return null;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function InteractiveBoard({ example }: InteractiveBoardProps) {
  const [viewMode, setViewMode] = useState<BoardViewMode>('before');

  const position = getDisplayPositionForExample(
    example.fenBefore,
    example.fenAfter,
    example.bestUci,
    viewMode,
  );

  const arrows = [];
  if (viewMode === 'before' || viewMode === 'played') {
    const redArrow = uciToArrow(example.playedUci, '#ef4444');
    if (redArrow) arrows.push(redArrow);
  }
  if (viewMode === 'before' || viewMode === 'best') {
    const greenArrow = uciToArrow(example.bestUci, '#10b981');
    if (greenArrow) arrows.push(greenArrow);
  }

  const clockLabel = formatClock(example.clockRemainingSec);

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono font-semibold text-emerald-300">
            {example.exampleId}
          </span>
          <span className="font-mono text-zinc-300">
            Coup {example.moveNumber} ({example.playerColor === 'white' ? 'Blancs' : 'Noirs'})
          </span>
          <span className="rounded bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 font-mono font-semibold text-rose-300">
            -{example.winLoss.toFixed(1)}% Win
          </span>
          {example.pvGapWin !== null && (
            <span className="rounded bg-zinc-800/80 px-2 py-0.5 font-mono text-zinc-300">
              Écart PV1/PV2 : +{example.pvGapWin.toFixed(1)}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {clockLabel && (
            <span className="inline-flex items-center gap-1 font-mono text-zinc-400">
              <Clock className="w-3.5 h-3.5" />
              {clockLabel}
            </span>
          )}
          <a
            href={example.gameUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium"
          >
            Partie originale
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4 items-start">
        <div className="w-full max-w-[280px] mx-auto md:mx-0">
          <Chessboard
            options={{
              id: `board-${example.exampleId}`,
              position,
              boardOrientation: example.playerColor,
              allowDragging: false,
              allowDrawingArrows: false,
              arrows,
              darkSquareStyle: { backgroundColor: '#27272a' },
              lightSquareStyle: { backgroundColor: '#52525b' },
              boardStyle: {
                borderRadius: '8px',
                border: '1px solid #3f3f46',
              },
            }}
          />
        </div>

        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode('before')}
              className={`rounded-md border px-2.5 py-1.5 font-medium transition cursor-pointer ${
                viewMode === 'before'
                  ? 'border-zinc-500 bg-zinc-800 text-zinc-100'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Position avant coup
            </button>
            <button
              type="button"
              onClick={() => setViewMode('played')}
              className={`rounded-md border px-2.5 py-1.5 font-medium transition cursor-pointer ${
                viewMode === 'played'
                  ? 'border-rose-500/70 bg-rose-500/15 text-rose-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-rose-300'
              }`}
            >
              Voir mon coup ({example.playedSan})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('best')}
              className={`rounded-md border px-2.5 py-1.5 font-medium transition cursor-pointer ${
                viewMode === 'best'
                  ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-emerald-300'
              }`}
            >
              Voir meilleur coup ({example.bestSan})
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5 font-mono">
            <div>
              <span className="text-zinc-500 block text-[11px]">Éval avant</span>
              <span className="text-zinc-200 font-semibold">
                {formatEvalShort(example.evalBefore)}
              </span>
            </div>
            <div>
              <span className="text-zinc-500 block text-[11px]">Éval après</span>
              <span className="text-rose-300 font-semibold">
                {formatEvalShort(example.evalAfter)}
              </span>
            </div>
          </div>

          <div className="space-y-1 font-mono">
            <p className="text-emerald-300">
              <span className="text-zinc-500">Meilleure suite : </span>
              {example.bestPvSan.join(' ') || example.bestSan}
            </p>
            {example.refutationPvSan.length > 0 && (
              <p className="text-rose-300">
                <span className="text-zinc-500">Réfutation adverse : </span>
                {example.refutationPvSan.join(' ')}
              </p>
            )}
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <CheckSquare className="w-3.5 h-3.5" />
              Preuves objectives Stockfish
            </p>
            <ul className="space-y-1 text-zinc-300">
              {example.objectiveFacts.map((fact, idx) => (
                <li key={idx} className="leading-relaxed">
                  • {fact}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
