import {
  InvestigationPlanSchema,
  type InvestigationPlan,
  type InvestigationTrack,
  type NeutralMacroIndex,
} from '../contracts';

function formatNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function formatDeltaVsOverall(scorePct: number, overallScore: number): string {
  const delta = Math.round((scorePct - overallScore) * 10) / 10;
  return `${formatNum(scorePct)} % vs ${formatNum(overallScore)} % de moyenne (${delta > 0 ? '+' : ''}${formatNum(delta)} pts)`;
}

function formatShortDelta(scorePct: number, overallScore: number): string {
  const delta = Math.round((scorePct - overallScore) * 10) / 10;
  return `${formatNum(scorePct)} % vs ${formatNum(overallScore)} %, ${delta > 0 ? '+' : ''}${formatNum(delta)} pts`;
}

interface CandidateTrack {
  scoreGap: number;
  meaningful: boolean;
  track: InvestigationTrack;
}

export function buildFallbackInvestigationPlan(
  macroIndex: NeutralMacroIndex,
): InvestigationPlan {
  const { playerMeta, repertoire, endgameMatrix, gameStructure, psychologyAndContext } =
    macroIndex;

  const observations: string[] = [
    `${playerMeta.totalGamesIndexed} parties indexées (${formatNum(playerMeta.overall.scorePct)}% de score global : ${playerMeta.overall.wins}V/${playerMeta.overall.draws}N/${playerMeta.overall.losses}D).`,
    `Blancs : ${formatNum(playerMeta.white.scorePct)}% sur ${playerMeta.white.games} parties vs Noirs : ${formatNum(playerMeta.black.scorePct)}% sur ${playerMeta.black.games} parties.`,
  ];

  const candidates: CandidateTrack[] = [];
  const overallScore = playerMeta.overall.scorePct;

  // 1. Worst Black defense vs opponent's 1st move (strictly below overall average)
  for (const grp of repertoire.black) {
    if (grp.stats.games >= 3 && grp.stats.scorePct < overallScore) {
      candidates.push({
        scoreGap:
          overallScore -
          grp.stats.scorePct +
          (grp.stats.quickLossRatePct > 15 ? 5 : 0),
        meaningful: grp.stats.statisticallyMeaningful,
        track: {
          trackId: 'track_black_repertoire',
          title: `Répertoire Noir face à 1.${grp.opponentFirstMove} (${formatShortDelta(grp.stats.scorePct, overallScore)} sur ${grp.stats.games} parties)`,
          hypothesis: `Vérifier si les défaites avec les Noirs contre 1.${grp.opponentFirstMove} viennent d'erreurs de théorie précoce ou de problèmes positionnels en milieu de jeu.`,
          evidenceFromIndex: `Noirs vs 1.${grp.opponentFirstMove} (${grp.stats.games} parties, ${grp.stats.wins}V/${grp.stats.draws}N/${grp.stats.losses}D) : ${formatDeltaVsOverall(grp.stats.scorePct, overallScore)}, ${formatNum(grp.stats.quickLossRatePct)}% de défaites rapides <= 20 coups.`,
          query: {
            color: 'black',
            results: ['loss', 'draw'],
            firstMovesPrefix: [grp.opponentFirstMove],
            sortBy: 'shortest',
            limit: 12,
          },
        },
      });
    }
  }

  // 2a. White 1st-move reply lines (strictly below overall average)
  for (const grp of repertoire.white) {
    for (const rep of grp.replies) {
      if (rep.stats.games >= 3 && rep.stats.scorePct < overallScore) {
        candidates.push({
          scoreGap: overallScore - rep.stats.scorePct + 3,
          meaningful: rep.stats.statisticallyMeaningful,
          track: {
            trackId: 'track_white_opening',
            title: `Difficultés Blancs sur 1.${grp.firstMove} ${rep.move} (${rep.eco} · ${formatShortDelta(rep.stats.scorePct, overallScore)})`,
            hypothesis: `Identifier les erreurs récurrentes dans la ligne ${rep.eco} ${rep.openingName} avec les Blancs.`,
            evidenceFromIndex: `Blancs 1.${grp.firstMove} ${rep.move} (${rep.eco}, ${rep.stats.games} parties) : ${formatDeltaVsOverall(rep.stats.scorePct, overallScore)}.`,
            query: {
              color: 'white',
              results: ['loss', 'draw'],
              firstMovesPrefix: [grp.firstMove, rep.move],
              sortBy: 'newest',
              limit: 10,
            },
          },
        });
      }
    }

    // 2b. White top-level 1st move groups (strictly below overall average)
    if (grp.stats.games >= 3 && grp.stats.scorePct < overallScore) {
      candidates.push({
        scoreGap: overallScore - grp.stats.scorePct,
        meaningful: grp.stats.statisticallyMeaningful,
        track: {
          trackId: 'track_white_first_move',
          title: `Répertoire Blancs avec 1.${grp.firstMove} (${formatShortDelta(grp.stats.scorePct, overallScore)} sur ${grp.stats.games} parties)`,
          hypothesis: `Identifier pourquoi vos parties avec les Blancs commençant par 1.${grp.firstMove} sous-performent par rapport à votre moyenne globale.`,
          evidenceFromIndex: `Blancs 1.${grp.firstMove} (${grp.stats.games} parties, ${grp.stats.wins}V/${grp.stats.draws}N/${grp.stats.losses}D) : ${formatDeltaVsOverall(grp.stats.scorePct, overallScore)}.`,
          query: {
            color: 'white',
            results: ['loss', 'draw'],
            firstMovesPrefix: [grp.firstMove],
            sortBy: 'newest',
            limit: 10,
          },
        },
      });
    }
  }

  // 3. Recurring early positions (strictly below overall average)
  for (const earlyPos of repertoire.recurringEarlyPositions) {
    if (earlyPos.stats.games >= 3 && earlyPos.stats.scorePct < overallScore) {
      candidates.push({
        scoreGap: overallScore - earlyPos.stats.scorePct + 4,
        meaningful: earlyPos.stats.statisticallyMeaningful,
        track: {
          trackId: 'track_recurring_position',
          title: `Position récurrente délicate (${earlyPos.sampleMoveOrder} · ${formatShortDelta(earlyPos.stats.scorePct, overallScore)})`,
          hypothesis: `Examiner pourquoi cette structure exacte d'ouverture ne rapporte que ${formatNum(earlyPos.stats.scorePct)}% sur ${earlyPos.stats.games} parties.`,
          evidenceFromIndex: `Position rencontrée ${earlyPos.stats.games} fois (${earlyPos.stats.wins}V/${earlyPos.stats.draws}N/${earlyPos.stats.losses}D) : ${formatDeltaVsOverall(earlyPos.stats.scorePct, overallScore)}.`,
          query: {
            earlyPositionFen: earlyPos.fen,
            results: ['loss', 'draw'],
            sortBy: 'newest',
            limit: 10,
          },
        },
      });
    }
  }

  // 4. Endgame category (strictly below overall average)
  for (const eg of endgameMatrix) {
    if (eg.endgameType !== 'none' && eg.stats.games >= 3 && eg.stats.scorePct < overallScore) {
      candidates.push({
        scoreGap: overallScore - eg.stats.scorePct + 3,
        meaningful: eg.stats.statisticallyMeaningful,
        track: {
          trackId: 'track_endgame_type',
          title: `Conversion en ${eg.labelFr} (${formatShortDelta(eg.stats.scorePct, overallScore)})`,
          hypothesis: `Déterminer si les points perdus en ${eg.labelFr} proviennent de fautes techniques pures ou d'un manque de temps.`,
          evidenceFromIndex: `${eg.labelFr} (${eg.stats.games} parties, ${eg.stats.wins}V/${eg.stats.draws}N/${eg.stats.losses}D) : ${formatDeltaVsOverall(eg.stats.scorePct, overallScore)}.`,
          query: {
            endgameTypes: [eg.endgameType],
            results: ['loss', 'draw'],
            sortBy: 'longest',
            limit: 12,
          },
        },
      });
    }
  }

  // 5. Castling / king safety structure (strictly below overall average)
  for (const cs of gameStructure.castlingStats) {
    if (cs.stats.games >= 3 && cs.stats.scorePct < overallScore) {
      candidates.push({
        scoreGap: overallScore - cs.stats.scorePct + 2,
        meaningful: cs.stats.statisticallyMeaningful,
        track: {
          trackId: 'track_castling_structure',
          title: `Structure de jeu : ${cs.labelFr} (${formatShortDelta(cs.stats.scorePct, overallScore)})`,
          hypothesis: `Analyser les plans d'attaque et la sécurité du roi dans les parties en ${cs.labelFr}.`,
          evidenceFromIndex: `${cs.labelFr} (${cs.stats.games} parties) : ${formatDeltaVsOverall(cs.stats.scorePct, overallScore)}.`,
          query: {
            castlingTypes: [cs.castlingType],
            results: ['loss'],
            sortBy: 'newest',
            limit: 10,
          },
        },
      });
    }
  }

  // 6. Session tilt after loss (strictly below overall average)
  const afterLoss = psychologyAndContext.afterLoss;
  if (afterLoss.games >= 3 && afterLoss.scorePct < overallScore) {
    candidates.push({
      scoreGap: overallScore - afterLoss.scorePct + 2,
      meaningful: afterLoss.statisticallyMeaningful,
      track: {
        trackId: 'track_session_tilt',
        title: `Réaction après défaite en session (${formatShortDelta(afterLoss.scorePct, overallScore)})`,
        hypothesis: `Vérifier si les parties jouées juste après une défaite (< 20 min) présentent davantage de décisions précipitées.`,
        evidenceFromIndex: `Après défaite (${afterLoss.games} parties) : ${formatDeltaVsOverall(afterLoss.scorePct, overallScore)} (vs ${formatNum(psychologyAndContext.afterWin.scorePct)}% après victoire).`,
        query: {
          sessionContext: 'after_loss',
          results: ['loss'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  // 7. Late session fatigue (4+ games in session, strictly below overall average)
  const lateSession = psychologyAndContext.sessionLate4Plus;
  if (lateSession.games >= 3 && lateSession.scorePct < overallScore) {
    candidates.push({
      scoreGap: overallScore - lateSession.scorePct + 2,
      meaningful: lateSession.statisticallyMeaningful,
      track: {
        trackId: 'track_late_session',
        title: `Fatigue en fin de session 4+ parties (${formatShortDelta(lateSession.scorePct, overallScore)})`,
        hypothesis: `Vérifier si la précision chute à partir de la 4e partie d'une même session.`,
        evidenceFromIndex: `Sessions longues 4+ parties (${lateSession.games} parties) : ${formatDeltaVsOverall(lateSession.scorePct, overallScore)}.`,
        query: {
          sessionContext: 'late_session',
          results: ['loss', 'draw'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  // 8. Low-time trouble games (strictly below overall average)
  const lowTime = psychologyAndContext.lowTimeGames;
  if (lowTime.games >= 3 && lowTime.scorePct < overallScore) {
    candidates.push({
      scoreGap: overallScore - lowTime.scorePct + 2,
      meaningful: lowTime.statisticallyMeaningful,
      track: {
        trackId: 'track_low_time',
        title: `Gestion du zeitnot (${formatShortDelta(lowTime.scorePct, overallScore)})`,
        hypothesis: `Déterminer si la pression de pendule en fin de partie provoque des gaffes évitables.`,
        evidenceFromIndex: `Parties avec manque de temps (${lowTime.games} parties) : ${formatDeltaVsOverall(lowTime.scorePct, overallScore)}.`,
        query: {
          hadLowTime: true,
          results: ['loss', 'draw'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  const meaningfulCandidates = candidates.filter((c) => c.meaningful);
  const smallSampleCandidates = candidates.filter((c) => !c.meaningful);

  const selectedTracks: InvestigationTrack[] = [];
  const usedIds = new Set<string>();

  if (meaningfulCandidates.length > 0) {
    for (const item of [...meaningfulCandidates].sort((a, b) => b.scoreGap - a.scoreGap)) {
      if (selectedTracks.length >= 4) break;
      if (usedIds.has(item.track.trackId)) continue;
      usedIds.add(item.track.trackId);
      selectedTracks.push(item.track);
    }
  } else {
    for (const item of [...smallSampleCandidates].sort((a, b) => b.scoreGap - a.scoreGap)) {
      if (selectedTracks.length >= 3) break;
      if (usedIds.has(item.track.trackId)) continue;
      usedIds.add(item.track.trackId);
      selectedTracks.push({
        ...item.track,
        title: `${item.track.title} [échantillon réduit]`,
        evidenceFromIndex: `Échantillon réduit — ${item.track.evidenceFromIndex}`,
      });
    }
  }

  const smallSamplePrefix = !playerMeta.overall.statisticallyMeaningful
    ? 'Échantillon réduit — '
    : '';

  // Ensure at least 2 tracks even on tiny samples or zero underperforming dimensions
  if (selectedTracks.length < 2 && !usedIds.has('track_recent_losses')) {
    usedIds.add('track_recent_losses');
    selectedTracks.push({
      trackId: 'track_recent_losses',
      title: 'Défaites récentes (toutes cadences)',
      hypothesis: 'Identifier les points de bascule principaux dans les défaites les plus récentes.',
      evidenceFromIndex: `${smallSamplePrefix}${playerMeta.overall.losses} défaites sur ${playerMeta.totalGamesIndexed} parties indexées (${formatNum(overallScore)} % de score global).`,
      query: {
        results: ['loss'],
        sortBy: 'newest',
        limit: 12,
      },
    });
  }
  if (selectedTracks.length < 2 && !usedIds.has('track_recent_games')) {
    usedIds.add('track_recent_games');
    selectedTracks.push({
      trackId: 'track_recent_games',
      title: 'Parties récentes complètes',
      hypothesis: 'Vérifier la qualité globale de jeu sur les parties les plus récentes.',
      evidenceFromIndex: `${smallSamplePrefix}Échantillon de ${playerMeta.totalGamesIndexed} parties (${formatNum(overallScore)} % de score global).`,
      query: {
        sortBy: 'newest',
        limit: 12,
      },
    });
  }

  return InvestigationPlanSchema.parse({
    initialObservations: observations.slice(0, 4),
    tracks: selectedTracks.slice(0, 5),
    planSource: 'deterministic_fallback',
  });
}
