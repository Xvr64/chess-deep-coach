import type { CoachReport, CoachV2RequestPayload } from '../contracts';

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function buildMarkdownReport(
  payload: CoachV2RequestPayload,
  report: CoachReport,
): string {
  const { macroIndex, microTelemetrySummary, criticalMoments } = payload;
  const { playerMeta } = macroIndex;
  const momentMap = new Map(criticalMoments.map((m) => [m.exampleId, m]));

  const lines: string[] = [
    `# Rapport Chess Deep Coach — ${playerMeta.username} (${playerMeta.platform} · ${playerMeta.timeClass})`,
    '',
    `- Portée : **${playerMeta.totalGamesIndexed} parties indexées** (${playerMeta.dateRangeStart} -> ${playerMeta.dateRangeEnd})`,
    `- Échantillon moteur Stockfish : **${microTelemetrySummary.gamesAnalyzedByStockfish} parties**`,
    `- Elo moyen : **${playerMeta.averageRating ?? 'N/A'}**`,
    `- Blancs : **${playerMeta.white.scorePct}%** (${playerMeta.white.wins}V/${playerMeta.white.draws}N/${playerMeta.white.losses}D)`,
    `- Noirs : **${playerMeta.black.scorePct}%** (${playerMeta.black.wins}V/${playerMeta.black.draws}N/${playerMeta.black.losses}D)`,
    '',
    '## Verdict Global',
    '',
    report.headlineVerdict,
    '',
    report.playerProfileAndEvolution,
    '',
    '## Pistes d’enquête vérifiées au moteur',
    '',
  ];

  for (const f of report.investigationFindings) {
    lines.push(`### [${f.verdict.toUpperCase()}] ${f.title}`, f.summary, '');
  }

  lines.push('## Défauts & Axes prioritaires découverts', '');
  for (const w of report.discoveredWeaknesses) {
    lines.push(
      `### ${w.title} (${w.domain})`,
      `- Impact : ${w.impactSummary}`,
      `- Analyse : ${w.deepExplanation}`,
      `- Correctif : ${w.concreteFix}`,
    );
    for (const id of w.exampleIds) {
      const m = momentMap.get(id);
      if (m) {
        lines.push(
          `  - **${m.exampleId}** (coup ${m.moveNumber}) : ${m.playedSan} vs ${m.bestSan} (-${m.winLoss.toFixed(1)}%) — ${m.objectiveFacts.join(' ; ')} (${m.gameUrl})`,
        );
      }
    }
    lines.push('');
  }

  lines.push(
    '## Répertoire & Finales',
    '',
    report.repertoireAndTrapsReport.summary,
    '',
    report.endgameAndConversionReport,
    '',
    '## Plan d’action — 20 prochaines parties',
    '',
  );
  report.next20GamesActionPlan.forEach((rule, idx) => {
    lines.push(`${idx + 1}. ${rule}`);
  });

  return lines.join('\n');
}
