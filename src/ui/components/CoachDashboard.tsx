import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  FileJson,
  Target,
  TrendingDown,
  Trophy,
} from 'lucide-react';
import type {
  AggregatedReportPayload,
  CoachReport,
  CoachingExample,
  GamePhase,
} from '../../contracts';
import { buildMarkdownReport, downloadTextFile } from '../exportReport';
import { InteractiveBoard } from './InteractiveBoard';

interface CoachDashboardProps {
  payload: AggregatedReportPayload;
  examplesById: Record<string, CoachingExample>;
  coachReport: CoachReport | null;
  coachModel: string | null;
  coachError: string | null;
  onReset: () => void;
}

const PHASE_LABELS: Record<GamePhase, string> = {
  opening: 'Ouverture',
  middlegame: 'Milieu de jeu',
  endgame: 'Finale',
};

function ExampleSelector({
  exampleIds,
  examplesById,
}: {
  exampleIds: string[];
  examplesById: Record<string, CoachingExample>;
}) {
  const validExamples = exampleIds
    .map((id) => examplesById[id])
    .filter((ex): ex is CoachingExample => Boolean(ex));
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (validExamples.length === 0) return null;
  const active = validExamples[Math.min(selectedIdx, validExamples.length - 1)]!;

  return (
    <div className="space-y-2.5 pt-2">
      {validExamples.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {validExamples.map((ex, idx) => (
            <button
              key={ex.exampleId}
              type="button"
              onClick={() => setSelectedIdx(idx)}
              className={`rounded-md border px-2.5 py-1 text-xs font-mono transition cursor-pointer ${
                idx === selectedIdx
                  ? 'border-emerald-500/80 bg-emerald-500/15 text-emerald-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {ex.exampleId} · coup {ex.moveNumber} (-{ex.winLoss.toFixed(1)}%)
            </button>
          ))}
        </div>
      )}
      <InteractiveBoard key={active.exampleId} example={active} />
    </div>
  );
}

export function CoachDashboard({
  payload,
  examplesById,
  coachReport,
  coachModel,
  coachError,
  onReset,
}: CoachDashboardProps) {
  const [phaseScope, setPhaseScope] = useState<'overall' | 'white' | 'black'>('overall');
  const [selectedOpeningIdx, setSelectedOpeningIdx] = useState<number>(0);

  const { playerMeta, phaseStats, timeStats, conversionStats, rankedPatterns, openingWeaknesses } =
    payload;

  const activePhaseSet = phaseStats[phaseScope];
  const maxPhaseLoss = Math.max(
    1,
    activePhaseSet.opening.avgWinLoss,
    activePhaseSet.middlegame.avgWinLoss,
    activePhaseSet.endgame.avgWinLoss,
  );

  function handleExportMarkdown() {
    const md = buildMarkdownReport(payload, coachReport);
    downloadTextFile(
      `chess-deep-coach-${playerMeta.username}-${playerMeta.timeClass}.md`,
      md,
      'text/markdown; charset=utf-8',
    );
  }

  function handleExportJson() {
    const json = JSON.stringify({ payload, coachReport }, null, 2);
    downloadTextFile(
      `chess-deep-coach-${playerMeta.username}-${playerMeta.timeClass}.json`,
      json,
      'application/json; charset=utf-8',
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-400 uppercase tracking-wider">
            <span>{playerMeta.platform}</span>
            <span>·</span>
            <span>{playerMeta.timeClass}</span>
            <span>·</span>
            <span>{playerMeta.gamesAnalyzed} parties</span>
            {playerMeta.averageRating && (
              <>
                <span>·</span>
                <span>Elo moy. {playerMeta.averageRating}</span>
              </>
            )}
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-100">
            Rapport de Coaching — {playerMeta.username}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Markdown
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Nouvelle analyse
          </button>
        </div>
      </header>

      {/* Coach API key missing / fallback notice */}
      {coachError && (
        <div className="rounded-xl border border-amber-700/60 bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              Synthèse IA indisponible — Mode analytique déterministe complet affiché
            </p>
            <p className="text-amber-300/90">{coachError}</p>
          </div>
        </div>
      )}

      {/* Verdict & Profile Summary */}
      {coachReport && (
        <section className="rounded-xl border border-emerald-900/50 bg-gradient-to-br from-zinc-900 to-zinc-950 p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-mono uppercase tracking-wider text-emerald-400">
              Diagnostic Principal {coachModel ? `· ${coachModel}` : ''}
            </span>
          </div>
          <p className="text-base font-medium text-zinc-100 leading-relaxed">
            {coachReport.headlineVerdict}
          </p>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {coachReport.playerProfileSummary}
          </p>
        </section>
      )}

      {/* Key Metrics Row: Colors, Phases, Time & Conversion */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* White vs Black */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
            Répartition Blancs / Noirs
          </h2>
          <div className="space-y-3 text-xs">
            {[
              { label: 'Avec les Blancs', rec: playerMeta.whiteRecord, dot: 'bg-zinc-100' },
              { label: 'Avec les Noirs', rec: playerMeta.blackRecord, dot: 'bg-zinc-600' },
            ].map(({ label, rec, dot }) => (
              <div
                key={label}
                className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 flex items-center justify-between"
              >
                <div>
                  <div className="flex items-center gap-2 font-medium text-zinc-200">
                    <span className={`w-2.5 h-2.5 rounded-full ${dot}`} />
                    {label} ({rec.games})
                  </div>
                  <div className="mt-1 font-mono text-zinc-400">
                    {rec.wins}V · {rec.draws}N · {rec.losses}D
                  </div>
                </div>
                <div className="text-right font-mono">
                  <span className="text-[11px] text-zinc-500 block">Perte moy./coup</span>
                  <span className="text-sm font-semibold text-amber-300">
                    -{rec.avgWinLossPerMove.toFixed(2)}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Phase Breakdown */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              Précision par phase
            </h2>
            <div className="flex gap-1 text-[11px] font-mono">
              {(['overall', 'white', 'black'] as const).map((scope) => (
                <button
                  key={scope}
                  type="button"
                  onClick={() => setPhaseScope(scope)}
                  className={`rounded px-2 py-0.5 cursor-pointer ${
                    phaseScope === scope
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {scope === 'overall' ? 'Global' : scope === 'white' ? 'Blancs' : 'Noirs'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {(['opening', 'middlegame', 'endgame'] as const).map((phaseKey) => {
              const bucket = activePhaseSet[phaseKey];
              const pct = Math.min(100, Math.round((bucket.avgWinLoss / maxPhaseLoss) * 100));
              return (
                <div key={phaseKey} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-zinc-200">{PHASE_LABELS[phaseKey]}</span>
                    <span className="text-zinc-400">
                      -{bucket.avgWinLoss.toFixed(2)}%/coup ·{' '}
                      <span className="text-rose-400">{bucket.blunders} gaffes</span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-500/80"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Time & Conversion */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <h2 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
            Pendule & Conversion
          </h2>
          <div className="grid grid-cols-2 gap-3 text-xs font-mono">
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                Zeitnot
              </div>
              <p className="mt-1 text-lg font-bold text-rose-300">
                {timeStats.zeitnotBlunderRatePct.toFixed(1)}%
              </p>
              <p className="text-[11px] text-zinc-500">
                {timeStats.zeitnotBlunders}/{timeStats.zeitnotMoves} gaffes
              </p>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex items-center gap-1.5 text-zinc-400">
                <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
                Impulsives (&lt;3s)
              </div>
              <p className="mt-1 text-lg font-bold text-zinc-100">
                {timeStats.impulsiveBlunders}
              </p>
              <p className="text-[11px] text-zinc-500">
                Normal : {timeStats.normalTimeBlunderRatePct.toFixed(1)}%
              </p>
            </div>

            <div className="col-span-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-1.5 text-zinc-400">
                  <Trophy className="w-3.5 h-3.5 text-emerald-400" />
                  Conversion positions gagnantes (≥ 88%)
                </div>
                <p className="mt-1 text-zinc-300">
                  {conversionStats.winningPositionsConverted} converties /{' '}
                  {conversionStats.winningPositionsReached} atteintes (
                  <span className="text-rose-300">
                    {conversionStats.winningPositionsBlown} gâchées
                  </span>
                  )
                </p>
              </div>
              <span className="text-xl font-bold text-emerald-300">
                {conversionStats.conversionRatePct.toFixed(0)}%
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Prioritized Improvement Axes */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Target className="w-5 h-5 text-emerald-400" />
          <h2 className="text-lg font-semibold text-zinc-100">
            Axes d’amélioration prioritaires (classés par impact Elo)
          </h2>
        </div>

        {coachReport ? (
          <div className="space-y-5">
            {coachReport.topImprovementAxes.map((axis, idx) => (
              <article
                key={`${axis.patternId}-${idx}`}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-mono text-emerald-400">
                      PRIORITÉ #{idx + 1} · {axis.patternId}
                    </span>
                    <h3 className="mt-0.5 text-base font-semibold text-zinc-100">
                      {axis.title}
                    </h3>
                  </div>
                  <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-mono font-semibold text-rose-300">
                    {axis.quantifiedImpact}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
                  <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/50 p-3.5">
                    <span className="block font-mono text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
                      Mécanique de l’erreur
                    </span>
                    <p className="text-zinc-300">{axis.mechanicalExplanation}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-900/40 bg-emerald-950/15 p-3.5">
                    <span className="block font-mono text-[11px] uppercase tracking-wider text-emerald-400 mb-1">
                      Routine d’entraînement
                    </span>
                    <p className="text-zinc-200">{axis.trainingRoutine}</p>
                  </div>
                </div>

                <ExampleSelector
                  exampleIds={axis.exampleIds}
                  examplesById={examplesById}
                />
              </article>
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            {rankedPatterns.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6 text-sm text-zinc-400">
                Aucun motif d’erreur récurrent significatif détecté sur cet échantillon.
              </div>
            ) : (
              rankedPatterns.map((rp, idx) => (
                <article
                  key={rp.patternId}
                  className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-mono text-emerald-400">
                        MOTIF #{idx + 1} · {rp.patternId}
                      </span>
                      <h3 className="mt-0.5 text-base font-semibold text-zinc-100">
                        {rp.labelFr}
                      </h3>
                    </div>
                    <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-mono font-semibold text-rose-300">
                      -{rp.totalWinLossImpact.toFixed(1)}% Win cumulé · {rp.occurrences} occ. ({rp.gamesAffected} parties)
                    </span>
                  </div>
                  <ExampleSelector
                    exampleIds={rp.examples.map((e) => e.exampleId)}
                    examplesById={examplesById}
                  />
                </article>
              ))
            )}
          </div>
        )}
      </section>

      {/* Openings & Recurring Traps */}
      {openingWeaknesses.length > 0 && (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4">
          <h2 className="text-lg font-semibold text-zinc-100">
            Ouvertures & Pièges récurrents
          </h2>
          {coachReport?.openingTrapReport.summary && (
            <p className="text-sm text-zinc-300 leading-relaxed">
              {coachReport.openingTrapReport.summary}
            </p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left font-mono">
              <thead className="border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="py-2 pr-3">ECO</th>
                  <th className="py-2 pr-3">Ouverture</th>
                  <th className="py-2 pr-3">Parties</th>
                  <th className="py-2 pr-3">Erreurs</th>
                  <th className="py-2 pr-3">Impact cumulé</th>
                  <th className="py-2">Exemple</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {openingWeaknesses.map((ow, idx) => (
                  <tr
                    key={`${ow.eco}-${ow.openingName}`}
                    onClick={() => setSelectedOpeningIdx(idx)}
                    className={`cursor-pointer transition ${
                      idx === selectedOpeningIdx
                        ? 'bg-emerald-500/10 text-zinc-100'
                        : 'text-zinc-300 hover:bg-zinc-800/40'
                    }`}
                  >
                    <td className="py-2 pr-3 text-emerald-300">{ow.eco}</td>
                    <td className="py-2 pr-3 font-sans">{ow.openingName}</td>
                    <td className="py-2 pr-3">{ow.gamesCount}</td>
                    <td className="py-2 pr-3">{ow.mistakesCount}</td>
                    <td className="py-2 pr-3 text-rose-300">
                      -{ow.totalWinLossImpact.toFixed(1)}%
                    </td>
                    <td className="py-2 text-emerald-400">{ow.example.exampleId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {openingWeaknesses[selectedOpeningIdx] && (
            <InteractiveBoard
              key={openingWeaknesses[selectedOpeningIdx]!.example.exampleId}
              example={openingWeaknesses[selectedOpeningIdx]!.example}
            />
          )}
        </section>
      )}

      {/* Time & Mental + Next 20 Games Action Plan */}
      {coachReport && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
            <h2 className="text-base font-semibold text-zinc-100">
              Analyse Pendule, Mental & Conversion
            </h2>
            <p className="text-sm text-zinc-300 leading-relaxed">
              {coachReport.timeAndMentalReport}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/20 p-5 space-y-3">
            <h2 className="text-base font-semibold text-emerald-300">
              Plan d’action — 20 prochaines parties
            </h2>
            <ol className="space-y-2.5 text-sm text-zinc-200 list-decimal list-inside">
              {coachReport.next20GamesActionPlan.map((rule, idx) => (
                <li key={idx} className="leading-relaxed">
                  {rule}
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
    </div>
  );
}
