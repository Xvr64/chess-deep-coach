import { CheckCircle2, Cpu, FastForward, Loader2, Search, XCircle } from 'lucide-react';
import type { AnalysisProgress, AnalysisScope, PipelineStage } from '../../contracts';

interface PipelineProgressProps {
  progress: AnalysisProgress;
  scope: AnalysisScope;
  onStopFetchingEarly?: () => void;
  onCancel: () => void;
}

const STEP_LABELS = [
  '1. Collecte de l’historique',
  '2. Indexation neutre complète',
  '3. Enquête IA (Étape 1) — Choix des pistes à vérifier',
  '4. Stockfish WASM ciblé (Passe 1 + MultiPV 3)',
  '5. Extraction des preuves objectives sur échiquier',
  '6. Synthèse Coach IA (Étape 2)',
] as const;

function getActiveStepIndex(stage: PipelineStage): number {
  switch (stage) {
    case 'fetching':
      return 0;
    case 'indexing':
      return 1;
    case 'investigating':
      return 2;
    case 'cache_check':
    case 'pass1':
    case 'pass2':
      return 3;
    case 'telemetry':
    case 'detecting':
      return 4;
    case 'coaching':
      return 5;
    case 'done':
    case 'error':
    case 'cancelled':
      return 6;
    case 'idle':
      return -1;
  }
}

export function PipelineProgress({
  progress,
  scope,
  onStopFetchingEarly,
  onCancel,
}: PipelineProgressProps) {
  const currentStep = getActiveStepIndex(progress.stage);

  const pass1Pct =
    progress.pass1TotalGames > 0
      ? Math.round((progress.pass1DoneGames / progress.pass1TotalGames) * 100)
      : 0;
  const pass2Pct =
    progress.pass2TotalMoments > 0
      ? Math.round((progress.pass2DoneMoments / progress.pass2TotalMoments) * 100)
      : 0;

  const canStopEarly =
    progress.stage === 'fetching' &&
    (scope === 'last_3_months' || scope === 'all_time') &&
    progress.gamesFetched >= 30 &&
    Boolean(onStopFetchingEarly);

  return (
    <section className="max-w-2xl mx-auto rounded-xl border border-zinc-800 bg-zinc-900/70 p-6 space-y-6 shadow-2xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-emerald-400">
            Pipeline d’enquête en direct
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

      {canStopEarly && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-700/50 bg-amber-950/25 px-4 py-3 text-xs">
          <span className="text-amber-200">
            <strong>{progress.gamesFetched}</strong> parties déjà collectées. Vous pouvez poursuivre immédiatement sur cet échantillon.
          </span>
          <button
            type="button"
            onClick={onStopFetchingEarly}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-3 py-1.5 font-semibold text-zinc-950 hover:bg-amber-300 transition cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" />
            Lancer l’analyse maintenant avec ces {progress.gamesFetched} parties
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        {STEP_LABELS.map((label, idx) => {
          const isDone = currentStep > idx;
          const isActive = currentStep === idx;
          return (
            <div
              key={label}
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                isActive
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200'
                  : isDone
                    ? 'border-zinc-800 bg-zinc-950/60 text-zinc-300'
                    : 'border-zinc-800/50 bg-zinc-950/30 text-zinc-500'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2.5 font-medium">
                  {isDone ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : isActive ? (
                    <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
                  ) : (
                    <span className="w-4 h-4 rounded-full border border-zinc-700 inline-block shrink-0" />
                  )}
                  {label}
                </span>

                {idx === 0 && progress.gamesFetched > 0 && (
                  <span className="font-mono text-zinc-400">
                    {progress.gamesFetched} parties
                  </span>
                )}
                {idx === 1 && progress.gamesIndexed !== undefined && progress.gamesIndexed > 0 && (
                  <span className="font-mono text-zinc-400">
                    {progress.gamesIndexed} indexées
                  </span>
                )}
                {idx === 3 && progress.pass1TotalGames > 0 && (
                  <span className="font-mono text-zinc-300">
                    {progress.stage === 'pass2' && progress.pass2TotalMoments > 0
                      ? `Passe 2 : ${progress.pass2DoneMoments}/${progress.pass2TotalMoments} (${pass2Pct}%)`
                      : `Passe 1 : ${progress.pass1DoneGames}/${progress.pass1TotalGames} (${pass1Pct}%)`}
                  </span>
                )}
              </div>

              {idx === 2 &&
                progress.investigationTrackTitles &&
                progress.investigationTrackTitles.length > 0 && (
                  <ul className="mt-2 pl-6 space-y-1 text-[11px] text-emerald-300/90">
                    {progress.investigationTrackTitles.map((t, tIdx) => (
                      <li key={tIdx} className="flex items-center gap-1.5">
                        <Search className="w-3 h-3 shrink-0" />
                        <span>{t}</span>
                      </li>
                    ))}
                  </ul>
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
              Workers Stockfish WASM : {progress.activeWorkers}/{progress.poolSize} ·{' '}
              {progress.cachedCount} cache · {progress.reusedLichessCount} Lichess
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
