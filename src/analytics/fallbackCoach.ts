import {
  CoachReportSchema,
  type CoachReport,
  type CoachV2RequestPayload,
  type DiscoveredWeakness,
  type InvestigationFinding,
} from '../contracts';

export function buildFallbackCoachReport(
  payload: CoachV2RequestPayload,
): CoachReport {
  const {
    macroIndex,
    investigationPlan,
    trackMatchSummaries,
    microTelemetrySummary,
    criticalMoments,
  } = payload;
  const { playerMeta, repertoire, endgameMatrix, psychologyAndContext } = macroIndex;

  const phaseEntries = [
    { name: 'Ouverture', key: 'opening', data: microTelemetrySummary.winLossByPhase.opening },
    { name: 'Milieu de jeu', key: 'middlegame', data: microTelemetrySummary.winLossByPhase.middlegame },
    { name: 'Finale', key: 'endgame', data: microTelemetrySummary.winLossByPhase.endgame },
  ] as const;
  const worstPhaseEntry = [...phaseEntries].sort(
    (a, b) => b.data.avgWinLoss - a.data.avgWinLoss,
  )[0]!;

  const tacLoss = microTelemetrySummary.tacticalVsStrategic.tacticalWinLoss;
  const stratLoss = microTelemetrySummary.tacticalVsStrategic.strategicWinLoss;
  const dominantStyle =
    tacLoss > stratLoss * 1.25
      ? 'tactique (coups uniques critiques manqués)'
      : stratLoss > tacLoss * 1.25
        ? 'positionnel/stratégique (érosion et précision dans les choix ouverts)'
        : 'équilibré entre erreurs tactiques et choix positionnels';

  const headlineVerdict = `Sur ${playerMeta.totalGamesIndexed} parties indexées (${playerMeta.overall.scorePct}% de score) et ${microTelemetrySummary.gamesAnalyzedByStockfish} parties analysées par Stockfish, la fuite principale se situe en ${worstPhaseEntry.name.toLowerCase()} (-${worstPhaseEntry.data.avgWinLoss.toFixed(2)}% Win/coup, ${worstPhaseEntry.data.blunders} gaffes) avec un profil d'erreurs ${dominantStyle}.`;

  const chrono = macroIndex.chronologicalEvolution;
  const chronoNote =
    chrono.length >= 2
      ? `Évolution chronologique : ${chrono[0]!.label} (${chrono[0]!.scorePct}%) -> ${chrono[chrono.length - 1]!.label} (${chrono[chrono.length - 1]!.scorePct}%).`
      : '';

  const playerProfileAndEvolution = `Blancs : ${playerMeta.white.scorePct}% (${playerMeta.white.games} parties) | Noirs : ${playerMeta.black.scorePct}% (${playerMeta.black.games} parties). Perte moyenne globale : ${microTelemetrySummary.avgWinLossPerMove.toFixed(2)}% Win par coup. Erreurs tactiques (écart PV1/PV2 >= 12%) : ${microTelemetrySummary.tacticalVsStrategic.tacticalErrorsCount} (-${tacLoss.toFixed(1)}% cumulé) vs choix stratégiques : ${microTelemetrySummary.tacticalVsStrategic.strategicErrorsCount} (-${stratLoss.toFixed(1)}% cumulé). ${chronoNote}`.trim();

  // Investigation findings per track
  const investigationFindings: InvestigationFinding[] = investigationPlan.tracks.map(
    (track) => {
      const match = trackMatchSummaries.find((s) => s.trackId === track.trackId);
      const trackMoments = criticalMoments.filter((m) =>
        m.trackIds.includes(track.trackId),
      );
      const avgTrackWinLoss =
        trackMoments.length > 0
          ? trackMoments.reduce((s, m) => s + m.winLoss, 0) / trackMoments.length
          : 0;
      const verdict: InvestigationFinding['verdict'] =
        trackMoments.length >= 2 && avgTrackWinLoss >= 18
          ? 'confirmed'
          : trackMoments.length >= 1
            ? 'nuanced'
            : 'refuted';

      const topFact = trackMoments[0]?.objectiveFacts[0] ?? track.evidenceFromIndex;
      return {
        trackId: track.trackId,
        title: track.title,
        verdict,
        summary: `${match?.analyzedCount ?? 0} parties analysées au moteur pour cette piste (${match?.matchedCount ?? 0} correspondances dans la période). ${trackMoments.length} moment(s) charnière(s) isolé(s) avec une perte moyenne de ${avgTrackWinLoss.toFixed(1)}% Win : ${topFact}.`,
        exampleIds: trackMoments.slice(0, 3).map((m) => m.exampleId),
      };
    },
  );

  // Discover weaknesses openly from macro + micro data
  const discoveredWeaknesses: DiscoveredWeakness[] = [];

  // Weakness 1: worst phase in Stockfish telemetry
  const phaseDomain =
    worstPhaseEntry.key === 'opening'
      ? 'opening'
      : worstPhaseEntry.key === 'endgame'
        ? 'endgame'
        : tacLoss >= stratLoss
          ? 'tactics'
          : 'middlegame_strategy';
  const phaseExamples = criticalMoments
    .filter((m) => m.phase === worstPhaseEntry.key)
    .slice(0, 3);
  const fallbackExamples = criticalMoments.slice(0, 3);

  discoveredWeaknesses.push({
    title: `Précision critique en ${worstPhaseEntry.name}`,
    domain: phaseDomain,
    impactSummary: `-${worstPhaseEntry.data.avgWinLoss.toFixed(2)}% Win/coup (${worstPhaseEntry.data.blunders} gaffes sur ${worstPhaseEntry.data.moves} coups)`,
    deepExplanation: `La phase de ${worstPhaseEntry.name.toLowerCase()} concentre la plus forte perte moyenne par coup. Sur les moments charnières mesurés par Stockfish, les écarts proviennent surtout de ${phaseExamples[0]?.objectiveFacts[0] ?? 'décisions insuffisamment calculées avant de valider le coup'}.`,
    concreteFix: `Imposez un contrôle systématique avant chaque coup critique en ${worstPhaseEntry.name.toLowerCase()} : vérifiez les captures, échecs et menaces adverses sur 2 demi-coups avant de lâcher la pièce.`,
    exampleIds: (phaseExamples.length > 0 ? phaseExamples : fallbackExamples).map(
      (e) => e.exampleId,
    ),
  });

  // Weakness 2: worst Black or White repertoire leak (if statistically meaningful)
  const worstBlack = [...repertoire.black]
    .filter((b) => b.stats.games >= 5)
    .sort((a, b) => a.stats.scorePct - b.stats.scorePct)[0];
  if (worstBlack && worstBlack.stats.scorePct < playerMeta.overall.scorePct) {
    const openEx = criticalMoments
      .filter((m) => m.playerColor === 'black' && m.phase === 'opening')
      .slice(0, 2);
    discoveredWeaknesses.push({
      title: `Vulnérabilité avec les Noirs face à 1.${worstBlack.opponentFirstMove}`,
      domain: 'repertoire',
      impactSummary: `${worstBlack.stats.scorePct}% sur ${worstBlack.stats.games} parties (${worstBlack.stats.quickLossRatePct}% de défaites rapides <= 20 coups)`,
      deepExplanation: `Avec les Noirs contre 1.${worstBlack.opponentFirstMove}, votre score tombe nettement sous votre moyenne globale (${playerMeta.overall.scorePct}%). Les réponses les plus fragiles exposent le roi ou cèdent le centre prématurément.`,
      concreteFix: `Fixez une seule réponse principale solide contre 1.${worstBlack.opponentFirstMove} et révisez les 8 premiers coups de vos 5 dernières défaites sur cette ligne.`,
      exampleIds: (openEx.length > 0 ? openEx : fallbackExamples.slice(0, 2)).map(
        (e) => e.exampleId,
      ),
    });
  }

  // Weakness 3: Endgame / Conversion or Psychology/Clock
  const worstEndgame = [...endgameMatrix]
    .filter((e) => e.endgameType !== 'none' && e.stats.games >= 5)
    .sort((a, b) => a.stats.scorePct - b.stats.scorePct)[0];
  const endgameExamples = criticalMoments
    .filter((m) => m.phase === 'endgame')
    .slice(0, 2);
  if (worstEndgame || microTelemetrySummary.conversionStats.winningPositionsBlown > 0) {
    discoveredWeaknesses.push({
      title: worstEndgame
        ? `Rendement en ${worstEndgame.labelFr}`
        : 'Conversion des positions gagnantes (>= 88% Win)',
      domain: 'endgame',
      impactSummary: worstEndgame
        ? `${worstEndgame.stats.scorePct}% sur ${worstEndgame.stats.games} parties | ${microTelemetrySummary.conversionStats.winningPositionsBlown} positions gagnantes gâchées`
        : `${microTelemetrySummary.conversionStats.conversionRatePct}% de conversion (${microTelemetrySummary.conversionStats.winningPositionsBlown} gâchées)`,
      deepExplanation: `Lorsque la partie entre en finale ou qu'un avantage décisif (>= 88% Win) est obtenu, la précision baisse et laisse à l'adversaire des contre-chances actives.`,
      concreteFix: `En position gagnante, priorisez la neutralisation du contre-jeu adverse et l'activation du Roi plutôt que des complications tactiques inutiles.`,
      exampleIds: (
        endgameExamples.length > 0 ? endgameExamples : fallbackExamples.slice(0, 2)
      ).map((e) => e.exampleId),
    });
  }

  // Weakness 4: Time / Tilt psychology if meaningful
  if (
    microTelemetrySummary.clockStats.zeitnotBlunders > 0 ||
    microTelemetrySummary.clockStats.impulsiveBlunders > 0 ||
    psychologyAndContext.afterLoss.games >= 6
  ) {
    const clockExamples = criticalMoments
      .filter((m) => m.clockRemainingSec !== null)
      .slice(0, 2);
    discoveredWeaknesses.push({
      title: 'Gestion de pendule et dynamique de session',
      domain: 'time_psychology',
      impactSummary: `${microTelemetrySummary.clockStats.zeitnotBlunders} gaffes en zeitnot · ${microTelemetrySummary.clockStats.impulsiveBlunders} gaffes impulsives (<3s)`,
      deepExplanation: `Score après victoire : ${psychologyAndContext.afterWin.scorePct}% vs après défaite : ${psychologyAndContext.afterLoss.scorePct}% (${psychologyAndContext.afterLoss.games} parties). Les coups joués sous pression de temps ou trop impulsivement (< 3s) provoquent des renversements brutaux.`,
      concreteFix: `Arrêtez la session après 2 défaites consécutives et utilisez un check visuel minimum de 5 secondes dès qu'un échange ou une menace sur le roi apparaît.`,
      exampleIds: (
        clockExamples.length > 0 ? clockExamples : fallbackExamples.slice(0, 2)
      ).map((e) => e.exampleId),
    });
  }

  const keyLeaks = [
    ...repertoire.black
      .filter((b) => b.stats.games >= 5)
      .sort((a, b) => a.stats.scorePct - b.stats.scorePct)
      .slice(0, 2)
      .map((b) => ({
        label: `Noirs vs 1.${b.opponentFirstMove}`,
        diagnosis: `${b.stats.wins}V / ${b.stats.draws}N / ${b.stats.losses}D (${b.stats.scorePct}%) sur ${b.stats.games} parties.`,
        fix: `Stabilisez les coups 1 à 8 contre 1.${b.opponentFirstMove} avec une variante unique.`,
        exampleIds: criticalMoments
          .filter((m) => m.playerColor === 'black' && m.phase === 'opening')
          .slice(0, 2)
          .map((m) => m.exampleId),
      })),
    ...repertoire.white
      .filter((w) => w.stats.games >= 5)
      .sort((a, b) => a.stats.scorePct - b.stats.scorePct)
      .slice(0, 1)
      .map((w) => ({
        label: `Blancs avec 1.${w.firstMove}`,
        diagnosis: `${w.stats.wins}V / ${w.stats.draws}N / ${w.stats.losses}D (${w.stats.scorePct}%) sur ${w.stats.games} parties.`,
        fix: `Identifiez la réponse adverse la plus fréquente après 1.${w.firstMove} et préparez un plan type jusqu'au roque.`,
        exampleIds: criticalMoments
          .filter((m) => m.playerColor === 'white' && m.phase === 'opening')
          .slice(0, 2)
          .map((m) => m.exampleId),
      })),
  ];

  return CoachReportSchema.parse({
    headlineVerdict,
    playerProfileAndEvolution,
    investigationFindings,
    discoveredWeaknesses: discoveredWeaknesses.slice(0, 6),
    repertoireAndTrapsReport: {
      summary: `Répertoire indexé sur ${playerMeta.totalGamesIndexed} parties (${repertoire.recurringEarlyPositions.length} positions exactes répétées >= 3 fois en début de partie).`,
      keyLeaks,
    },
    endgameAndConversionReport: `Taux de conversion des positions gagnantes (>= 88% Win) : ${microTelemetrySummary.conversionStats.conversionRatePct}% (${microTelemetrySummary.conversionStats.winningPositionsConverted}/${microTelemetrySummary.conversionStats.winningPositionsReached}, ${microTelemetrySummary.conversionStats.winningPositionsBlown} gâchées). Parties perdues par érosion lente sans gaffe majeure : ${microTelemetrySummary.slowErosionGamesCount}.`,
    next20GamesActionPlan: [
      `Avant tout coup en ${worstPhaseEntry.name.toLowerCase()}, prenez au minimum 5 secondes pour vérifier échecs, captures et pièces non défendues.`,
      worstBlack
        ? `Fixez une réponse unique avec les Noirs contre 1.${worstBlack.opponentFirstMove} et analysez immédiatement chaque défaite de moins de 20 coups.`
        : `Priorisez le roque et la sécurité du roi avant le 12e coup avant toute attaque de flanc.`,
      `Stoppez immédiatement votre session après 2 défaites consécutives et convertissez vos avantages >= 88% en simplifiant le contre-jeu adverse.`,
    ],
    reportSource: 'deterministic_fallback',
  });
}
