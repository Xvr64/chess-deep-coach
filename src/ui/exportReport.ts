import type { AggregatedReportPayload, CoachReport } from '../contracts';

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
  payload: AggregatedReportPayload,
  coachReport: CoachReport | null,
): string {
  const { playerMeta, phaseStats, timeStats, conversionStats, rankedPatterns, openingWeaknesses } =
    payload;
  const lines: string[] = [
    `# Rapport Chess Deep Coach — ${playerMeta.username} (${playerMeta.platform} · ${playerMeta.timeClass})`,
    '',
    `- Parties analysées : **${playerMeta.gamesAnalyzed}**`,
    `- Elo moyen : **${playerMeta.averageRating ?? 'N/A'}**`,
    `- Blancs : ${playerMeta.whiteRecord.wins}V / ${playerMeta.whiteRecord.draws}N / ${playerMeta.whiteRecord.losses}D (perte moy. ${playerMeta.whiteRecord.avgWinLossPerMove}%/coup)`,
    `- Noirs : ${playerMeta.blackRecord.wins}V / ${playerMeta.blackRecord.draws}N / ${playerMeta.blackRecord.losses}D (perte moy. ${playerMeta.blackRecord.avgWinLossPerMove}%/coup)`,
    '',
  ];

  if (coachReport) {
    lines.push('## Verdict du Coach', '', coachReport.headlineVerdict, '', coachReport.playerProfileSummary, '');
  }

  lines.push(
    '## Performance par phase de jeu',
    '',
    `| Phase | Coups | Perte moy. Win% | Imprécisions | Erreurs | Gaffes |`,
    `|---|---:|---:|---:|---:|---:|`,
  );
  for (const [label, key] of [
    ['Ouverture', 'opening'],
    ['Milieu de jeu', 'middlegame'],
    ['Finale', 'endgame'],
  ] as const) {
    const b = phaseStats.overall[key];
    lines.push(
      `| ${label} | ${b.movesCount} | ${b.avgWinLoss}% | ${b.inaccuracies} | ${b.mistakes} | ${b.blunders} |`,
    );
  }

  lines.push(
    '',
    '## Gestion du temps & Conversion',
    '',
    `- Taux de gaffes en zeitnot : **${timeStats.zeitnotBlunderRatePct}%** (${timeStats.zeitnotBlunders}/${timeStats.zeitnotMoves} coups)`,
    `- Taux de gaffes en temps normal : **${timeStats.normalTimeBlunderRatePct}%** (${timeStats.normalTimeBlunders}/${timeStats.normalTimeMoves} coups)`,
    `- Gaffes impulsives (< 3s) : **${timeStats.impulsiveBlunders}**`,
    `- Conversion >= 88% : **${conversionStats.conversionRatePct}%** (${conversionStats.winningPositionsConverted}/${conversionStats.winningPositionsReached}, ${conversionStats.winningPositionsBlown} gâchées)`,
    '',
    '## Motifs classés par impact Elo (Win% cumulé)',
    '',
  );

  for (const rp of rankedPatterns) {
    lines.push(
      `### ${rp.labelFr} (${rp.patternId})`,
      `- Impact cumulé : **-${rp.totalWinLossImpact}%** | Occurrences : ${rp.occurrences} (${rp.gamesAffected} parties)`,
    );
    for (const ex of rp.examples) {
      lines.push(
        `  - **${ex.exampleId}** (coup ${ex.moveNumber}) : ${ex.playedSan} vs ${ex.bestSan} (-${ex.winLoss.toFixed(1)}%) — ${ex.gameUrl}`,
      );
    }
    lines.push('');
  }

  if (openingWeaknesses.length > 0) {
    lines.push('## Faiblesses d’ouverture récurrentes', '');
    for (const ow of openingWeaknesses) {
      lines.push(
        `- **${ow.eco} ${ow.openingName}** : ${ow.mistakesCount} erreurs sur ${ow.gamesCount} parties (-${ow.totalWinLossImpact}% cumulé) — [${ow.example.exampleId}](${ow.example.gameUrl})`,
      );
    }
    lines.push('');
  }

  if (coachReport) {
    lines.push('## Axes d’amélioration prioritaires', '');
    for (const axis of coachReport.topImprovementAxes) {
      lines.push(
        `### ${axis.title}`,
        `- Impact : ${axis.quantifiedImpact}`,
        `- Mécanique : ${axis.mechanicalExplanation}`,
        `- Routine : ${axis.trainingRoutine}`,
        `- Exemples : ${axis.exampleIds.join(', ')}`,
        '',
      );
    }
    lines.push('## Plan d’action (20 prochaines parties)', '');
    coachReport.next20GamesActionPlan.forEach((rule, idx) => {
      lines.push(`${idx + 1}. ${rule}`);
    });
  }

  return lines.join('\n');
}
