import { CheckCircle2, Cpu, Loader2, XCircle } from 'lucide-react';
import type { AnalysisProgress, PipelineStage } from '../../contracts';

interface PipelineProgressProps {
  progress: AnalysisProgress;
  onCancel: () => void;
}

const ORDERED_STEPS: Array<{ stage: PipelineStage; label: string }> = [
  { stage: 'fetching', label: '1. Récupération des parties' },
  { stage: 'cache_check', label: '2. Cache local & evals Lichess' },
  { stage: 'pass1', label: '3. Passe 1 Stockfish (profondeur 11)' },
  { stage: 'pass2', label: '4. Passe 2 MultiPV 3 (profondeur 16)' },
  { stage: 'detecting', label: '5. Détection des 8 motifs & agrégation' },
  { stage: 'coaching', label: '6. Synthèse coach IA structurée' },
];

const STAGE_ORDER: Record<PipelineStage, number> = {
  idle: -1,
  fetching: 0,
  cache_check: 1,
  pass1: 2,
  pass2: 3,
  detecting: 4,
  coaching: 5,
  done: 6,
  error: 6,
  cancelled: 6,
};

export function PipelineProgress({ progress, onCancel }: PipelineProgressProps) {
  const currentOrder = STAGE_ORDER[progress.stage];

  const pass1Pct =
    progress.pass1TotalGames > 0
      ? Math.round((progress.pass1DoneGames / progress.pass1TotalGames) * 100)
      : 0;
  const pass2Pct =
    progress.pass2TotalMoments > 0
      ? Math.round((progress.pass2DoneMoments / progress.pass2TotalMoments) * 100)
      : 0;

  return (
    <section className="max-w-2xl mx-auto rounded-xl border border-zinc-800 bg-zinc-900/70 p-6 space-y-6 shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-emerald-400">
            Pipeline d’analyse en cours
          </p>
          <h2 className="mt-1 text-lg font-semibold text-zinc-100">
            {progress.message}
          </h2>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-800/70 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50 transition cursor-pointer shrink-0"
        >
          <XCircle className="w-3.5 h-3.5" />
          Annuler
        </button>
      </div>

      <div className="space-y-2.5">
        {ORDERED_STEPS.map((step, idx) => {
          const isDone = currentOrder > idx;
          const isActive = currentOrder === idx;
          return (
            <div
              key={step.stage}
              className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-xs ${
                isActive
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200'
                  : isDone
                    ? 'border-zinc-800 bg-zinc-950/60 text-zinc-300'
                    : 'border-zinc-800/50 bg-zinc-950/30 text-zinc-500'
              }`}
            >
              <span className="flex items-center gap-2.5 font-medium">
                {isDone ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ) : isActive ? (
                  <Loader2 className="w-4 h-4 text-emerald-400 animate-spin" />
                ) : (
                  <span className="w-4 h-4 rounded-full border border-zinc-700 inline-block" />
                )}
                {step.label}
              </span>
              {step.stage === 'fetching' && progress.gamesFetched > 0 && (
                <span className="font-mono text-zinc-400">
                  {progress.gamesFetched}/{progress.gamesTarget} parties
                </span>
              )}
              {step.stage === 'cache_check' &&
                (progress.cachedCount > 0 || progress.reusedLichessCount > 0) && (
                  <span className="font-mono text-zinc-400">
                    {progress.cachedCount} cache · {progress.reusedLichessCount} Lichess
                  </span>
                )}
              {step.stage === 'pass1' && progress.pass1TotalGames > 0 && (
                <span className="font-mono text-zinc-300">
                  {progress.pass1DoneGames}/{progress.pass1TotalGames} ({pass1Pct}%)
                </span>
              )}
              {step.stage === 'pass2' && progress.pass2TotalMoments > 0 && (
                <span className="font-mono text-zinc-300">
                  {progress.pass2DoneMoments}/{progress.pass2TotalMoments} ({pass2Pct}%)
                </span>
              )}
            </div>
          );
        })}
      </div>

      {(progress.stage === 'pass1' || progress.stage === 'pass2') && (
        <div className="space-y-2 pt-2 border-t border-zinc-800">
          <div className="flex items-center justify-between text-xs text-zinc-400 font-mono">
            <span className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              Workers Stockfish WASM actifs : {progress.activeWorkers}/{progress.poolSize}
            </span>
            <span>
              {progress.stage === 'pass1' ? `${pass1Pct}%` : `${pass2Pct}%`}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{
                width: `${progress.stage === 'pass1' ? pass1Pct : pass2Pct}%`,
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
