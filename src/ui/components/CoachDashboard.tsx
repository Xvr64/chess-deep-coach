import { useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Compass,
  Download,
  FileJson,
  ListChecks,
  Microscope,
  Sparkles,
} from 'lucide-react';
import type {
  CoachReport,
  CoachV2RequestPayload,
  CriticalMomentTelemetry,
  ScoreStat,
} from '../../contracts';
import { buildMarkdownReport, downloadTextFile } from '../exportReport';
import { InteractiveBoard } from './InteractiveBoard';

interface CoachDashboardProps {
  payload: CoachV2RequestPayload;
  examplesById: Record<string, CriticalMomentTelemetry>;
  coachReport: CoachReport;
  coachModel: string | null;
  onReset: () => void;
}

type DashboardTab = 'diagnosis' | 'macro' | 'plan';

const DOMAIN_LABELS: Record<string, string> = {
  opening: 'Ouverture',
  middlegame_strategy: 'Stratégie Milieu',
  tactics: 'Tactique',
  endgame: 'Finales',
  time_psychology: 'Temps & Mental',
  repertoire: 'Répertoire',
  other: 'Transversal',
};

const VERDICT_BADGES: Record<
  'confirmed' | 'nuanced' | 'refuted',
  { label: string; cls: string }
> = {
  confirmed: {
    label: 'Confirmée',
    cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  nuanced: {
    label: 'Nuancée',
    cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  },
  refuted: {
    label: 'Écartée',
    cls: 'border-zinc-700 bg-zinc-800/70 text-zinc-400',
  },
};

function ScoreBadge({ stat }: { stat: ScoreStat }) {
  const colorCls =
    stat.scorePct >= 55
      ? 'text-emerald-300'
      : stat.scorePct >= 45
        ? 'text-zinc-200'
        : 'text-rose-300';
  return (
    <span className={`font-mono font-semibold ${colorCls}`}>
      {stat.scorePct.toFixed(1)}%
      {!stat.statisticallyMeaningful && (
        <span className="ml-1 text-[10px] text-zinc-500">(n={stat.games})</span>
      )}
    </span>
  );
}

function ExampleSelector({
  exampleIds,
  examplesById,
}: {
  exampleIds: string[];
  examplesById: Record<string, CriticalMomentTelemetry>;
}) {
  const validExamples = exampleIds
    .map((id) => examplesById[id])
    .filter((ex): ex is CriticalMomentTelemetry => Boolean(ex));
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
  onReset,
}: CoachDashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('diagnosis');
  const { macroIndex, microTelemetrySummary } = payload;
  const { playerMeta, repertoire, endgameMatrix, gameStructure, psychologyAndContext } =
    macroIndex;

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
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-emerald-400 uppercase tracking-wider">
            <span>{playerMeta.platform}</span>
            <span>·</span>
            <span>{playerMeta.timeClass}</span>
            <span>·</span>
            <span>{playerMeta.totalGamesIndexed} parties indexées</span>
            <span>·</span>
            <span>{microTelemetrySummary.gamesAnalyzedByStockfish} analysées par Stockfish</span>
            {playerMeta.averageRating && (
              <>
                <span>·</span>
                <span>Elo moy. {playerMeta.averageRating}</span>
              </>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
              Enquête — {playerMeta.username}
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-mono ${
                coachReport.reportSource === 'ai'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              {coachReport.reportSource === 'ai'
                ? `Coach IA${coachModel ? ` · ${coachModel}` : ''}`
                : 'Mode analytique local'}
            </span>
          </div>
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

      {/* Headline Verdict */}
      <section className="rounded-xl border border-emerald-900/50 bg-gradient-to-br from-zinc-900 to-zinc-950 p-5 space-y-2.5">
        <p className="text-base font-medium text-zinc-100 leading-relaxed">
          {coachReport.headlineVerdict}
        </p>
        <p className="text-xs text-zinc-400 leading-relaxed">
          {coachReport.playerProfileAndEvolution}
        </p>
      </section>

      {/* 3 Main Navigation Tabs */}
      <nav className="flex flex-wrap gap-2 border-b border-zinc-800 pb-3">
        {[
          { id: 'diagnosis' as const, label: 'Diagnostic & Défauts découverts', icon: Microscope },
          { id: 'macro' as const, label: 'Explorateur Macro Complet', icon: BarChart3 },
          { id: 'plan' as const, label: 'Plan d’action & Export', icon: ListChecks },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition cursor-pointer ${
              activeTab === id
                ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-200'
                : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </nav>

      {/* TAB 1: Diagnosis & Discovered Weaknesses */}
      {activeTab === 'diagnosis' && (
        <div className="space-y-8">
          {/* Investigation Findings */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Compass className="w-5 h-5 text-emerald-400" />
              <h2 className="text-lg font-semibold text-zinc-100">
                Ce que l’enquête a vérifié ({coachReport.investigationFindings.length} pistes)
              </h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {coachReport.investigationFindings.map((f) => {
                const badge = VERDICT_BADGES[f.verdict];
                return (
                  <div
                    key={f.trackId}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-zinc-100">{f.title}</h3>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-mono shrink-0 ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{f.summary}</p>
                    {f.exampleIds.length > 0 && (
                      <p className="text-[11px] font-mono text-emerald-400">
                        Preuves : {f.exampleIds.join(', ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Discovered Weaknesses with Interactive Boards */}
          <section className="space-y-5">
            <h2 className="text-lg font-semibold text-zinc-100">
              Angles morts & Défauts prioritaires découverts
            </h2>
            {coachReport.discoveredWeaknesses.map((w, idx) => (
              <article
                key={`${w.title}-${idx}`}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-mono text-emerald-400 uppercase">
                      Axe #{idx + 1} · {DOMAIN_LABELS[w.domain] ?? w.domain}
                    </span>
                    <h3 className="mt-0.5 text-base font-semibold text-zinc-100">
                      {w.title}
                    </h3>
                  </div>
                  <span className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-mono font-semibold text-rose-300">
                    {w.impactSummary}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
                  <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5">
                    <span className="block font-mono text-[11px] uppercase tracking-wider text-zinc-500 mb-1">
                      Analyse approfondie
                    </span>
                    <p className="text-zinc-300">{w.deepExplanation}</p>
                  </div>
                  <div className="rounded-lg border border-emerald-900/40 bg-emerald-950/15 p-3.5">
                    <span className="block font-mono text-[11px] uppercase tracking-wider text-emerald-400 mb-1">
                      Correctif concret
                    </span>
                    <p className="text-zinc-200">{w.concreteFix}</p>
                  </div>
                </div>

                <ExampleSelector
                  exampleIds={w.exampleIds}
                  examplesById={examplesById}
                />
              </article>
            ))}
          </section>
        </div>
      )}

      {/* TAB 2: Full Neutral Macro Explorer */}
      {activeTab === 'macro' && (
        <div className="space-y-6">
          {/* Chronological Evolution */}
          {macroIndex.chronologicalEvolution.length > 0 && (
            <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Évolution chronologique ({playerMeta.dateRangeStart} → {playerMeta.dateRangeEnd})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono text-left">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="py-2 pr-4">Période</th>
                      <th className="py-2 pr-4">Parties</th>
                      <th className="py-2 pr-4">Score %</th>
                      <th className="py-2">Elo moyen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                    {macroIndex.chronologicalEvolution.map((row) => (
                      <tr key={row.label}>
                        <td className="py-1.5 pr-4">{row.label}</td>
                        <td className="py-1.5 pr-4">{row.games}</td>
                        <td className="py-1.5 pr-4">{row.scorePct.toFixed(1)}%</td>
                        <td className="py-1.5">{row.avgRating ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* White & Black Repertoires */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Répertoire Blancs (par 1er coup)
              </h2>
              <div className="space-y-3">
                {repertoire.white.map((grp) => (
                  <div
                    key={grp.firstMove}
                    className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-zinc-100">
                        1.{grp.firstMove} ({grp.stats.games} parties)
                      </span>
                      <ScoreBadge stat={grp.stats} />
                    </div>
                    <div className="space-y-1">
                      {grp.replies.slice(0, 5).map((r, rIdx) => (
                        <div
                          key={`${r.move}-${r.eco}-${rIdx}`}
                          className="flex items-center justify-between text-zinc-400"
                        >
                          <span className="truncate pr-2">
                            1.{grp.firstMove} {r.move} · {r.eco} {r.openingName}
                          </span>
                          <span className="font-mono shrink-0">
                            {r.stats.scorePct.toFixed(0)}% ({r.stats.games})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Répertoire Noirs (selon 1er coup adverse)
              </h2>
              <div className="space-y-3">
                {repertoire.black.map((grp) => (
                  <div
                    key={grp.opponentFirstMove}
                    className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-zinc-100">
                        vs 1.{grp.opponentFirstMove} ({grp.stats.games} parties)
                      </span>
                      <ScoreBadge stat={grp.stats} />
                    </div>
                    <div className="space-y-1">
                      {grp.responses.slice(0, 5).map((r, rIdx) => (
                        <div
                          key={`${r.move}-${r.eco}-${rIdx}`}
                          className="flex items-center justify-between text-zinc-400"
                        >
                          <span className="truncate pr-2">
                            1...{r.move} · {r.eco} {r.openingName}
                          </span>
                          <span className="font-mono shrink-0">
                            {r.stats.scorePct.toFixed(0)}% ({r.stats.games})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Recurring Early Positions */}
          {repertoire.recurringEarlyPositions.length > 0 && (
            <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Positions récurrentes d’ouverture (&gt;= 3 parties, transpositions incluses)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left font-mono">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="py-2 pr-3">Séquence type</th>
                      <th className="py-2 pr-3">Parties</th>
                      <th className="py-2 pr-3">V/N/D</th>
                      <th className="py-2">Score %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                    {repertoire.recurringEarlyPositions.map((pos) => (
                      <tr key={pos.fen}>
                        <td className="py-1.5 pr-3">{pos.sampleMoveOrder}</td>
                        <td className="py-1.5 pr-3">{pos.stats.games}</td>
                        <td className="py-1.5 pr-3">
                          {pos.stats.wins}/{pos.stats.draws}/{pos.stats.losses}
                        </td>
                        <td className="py-1.5">
                          <ScoreBadge stat={pos.stats} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Endgame Matrix + Game Structure + Psychology */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Taxonomie des Finales
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left font-mono">
                  <thead className="border-b border-zinc-800 text-zinc-400">
                    <tr>
                      <th className="py-2 pr-3">Type matériel</th>
                      <th className="py-2 pr-3">Parties</th>
                      <th className="py-2 pr-3">V/N/D</th>
                      <th className="py-2">Score %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                    {endgameMatrix.map((eg) => (
                      <tr key={eg.endgameType}>
                        <td className="py-1.5 pr-3 font-sans">{eg.labelFr}</td>
                        <td className="py-1.5 pr-3">{eg.stats.games}</td>
                        <td className="py-1.5 pr-3">
                          {eg.stats.wins}/{eg.stats.draws}/{eg.stats.losses}
                        </td>
                        <td className="py-1.5">
                          <ScoreBadge stat={eg.stats} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
              <h2 className="text-sm font-semibold text-zinc-100">
                Structure, Roques & Psychologie de session
              </h2>
              <div className="space-y-2 text-xs">
                {gameStructure.castlingStats.map((c) => (
                  <div
                    key={c.castlingType}
                    className="flex items-center justify-between border-b border-zinc-800/50 pb-1.5"
                  >
                    <span className="text-zinc-300">
                      {c.labelFr} ({c.stats.games})
                    </span>
                    <ScoreBadge stat={c.stats} />
                  </div>
                ))}
                <div className="pt-2 space-y-1.5">
                  {[
                    { label: 'Après une victoire (< 20 min)', stat: psychologyAndContext.afterWin },
                    { label: 'Après une défaite (< 20 min)', stat: psychologyAndContext.afterLoss },
                    { label: 'Après 2+ défaites de suite', stat: psychologyAndContext.afterLosingStreak2Plus },
                    { label: 'Parties 1–3 de session', stat: psychologyAndContext.sessionEarly1To3 },
                    { label: 'Parties 4+ de session', stat: psychologyAndContext.sessionLate4Plus },
                    { label: 'Temps faible (< 15% pendule)', stat: psychologyAndContext.lowTimeGames },
                  ]
                    .filter((row) => row.stat.games > 0)
                    .map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between text-zinc-300"
                      >
                        <span>
                          {row.label} ({row.stat.games})
                        </span>
                        <ScoreBadge stat={row.stat} />
                      </div>
                    ))}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Action Plan & Export */}
      {activeTab === 'plan' && (
        <div className="space-y-6">
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-base font-semibold text-zinc-100">
                Répertoire & Pièges
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed">
                {coachReport.repertoireAndTrapsReport.summary}
              </p>
              {coachReport.repertoireAndTrapsReport.keyLeaks.map((leak, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 text-xs space-y-1"
                >
                  <p className="font-semibold text-zinc-100">{leak.label}</p>
                  <p className="text-zinc-400">{leak.diagnosis}</p>
                  <p className="text-emerald-300">{leak.fix}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3">
              <h2 className="text-base font-semibold text-zinc-100">
                Finales & Conversion
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed">
                {coachReport.endgameAndConversionReport}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-emerald-900/60 bg-emerald-950/20 p-6 space-y-4">
            <h2 className="text-base font-semibold text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" />
              Plan d’action — 20 prochaines parties
            </h2>
            <ol className="space-y-3 text-sm text-zinc-200 list-decimal list-inside">
              {coachReport.next20GamesActionPlan.map((rule, idx) => (
                <li key={idx} className="leading-relaxed">
                  {rule}
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
