import {
  InvestigationPlanSchema,
  type InvestigationPlan,
  type InvestigationTrack,
  type NeutralMacroIndex,
} from '../contracts';

export function buildFallbackInvestigationPlan(
  macroIndex: NeutralMacroIndex,
): InvestigationPlan {
  const { playerMeta, repertoire, endgameMatrix, gameStructure, psychologyAndContext } =
    macroIndex;

  const observations: string[] = [
    `${playerMeta.totalGamesIndexed} parties indexées (${playerMeta.overall.scorePct}% de score global : ${playerMeta.overall.wins}V/${playerMeta.overall.draws}N/${playerMeta.overall.losses}D).`,
    `Blancs : ${playerMeta.white.scorePct}% sur ${playerMeta.white.games} parties vs Noirs : ${playerMeta.black.scorePct}% sur ${playerMeta.black.games} parties.`,
  ];

  const candidates: Array<{ scoreGap: number; track: InvestigationTrack }> = [];
  const overallScore = playerMeta.overall.scorePct;

  // 1. Worst statistically meaningful Black defense vs opponent's 1st move
  for (const grp of repertoire.black) {
    if (grp.stats.games >= 5) {
      candidates.push({
        scoreGap: Math.max(5, overallScore - grp.stats.scorePct + (grp.stats.quickLossRatePct > 15 ? 10 : 0)),
        track: {
          trackId: 'track_black_repertoire',
          title: `Répertoire Noir face à 1.${grp.opponentFirstMove} (${grp.stats.scorePct}% sur ${grp.stats.games} parties)`,
          hypothesis: `Vérifier si les défaites avec les Noirs contre 1.${grp.opponentFirstMove} viennent d'erreurs de théorie précoce ou de problèmes positionnels en milieu de jeu.`,
          evidenceFromIndex: `Noirs vs 1.${grp.opponentFirstMove} : ${grp.stats.wins}V/${grp.stats.draws}N/${grp.stats.losses}D (${grp.stats.scorePct}%), ${grp.stats.quickLossRatePct}% de défaites rapides <= 20 coups.`,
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

  // 2. Worst White 1st-move reply line
  for (const grp of repertoire.white) {
    for (const rep of grp.replies) {
      if (rep.stats.games >= 4) {
        candidates.push({
          scoreGap: Math.max(4, overallScore - rep.stats.scorePct + 5),
          track: {
            trackId: 'track_white_opening',
            title: `Difficultés Blancs sur 1.${grp.firstMove} ${rep.move} (${rep.eco})`,
            hypothesis: `Identifier les erreurs récurrentes dans la ligne ${rep.eco} ${rep.openingName} avec les Blancs.`,
            evidenceFromIndex: `Blancs 1.${grp.firstMove} ${rep.move} (${rep.eco}) : ${rep.stats.scorePct}% sur ${rep.stats.games} parties.`,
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
  }

  // 3. Worst recurring early position
  const worstEarly = repertoire.recurringEarlyPositions[0];
  if (worstEarly && worstEarly.stats.games >= 3) {
    candidates.push({
      scoreGap: Math.max(8, overallScore - worstEarly.stats.scorePct + 8),
      track: {
        trackId: 'track_recurring_position',
        title: `Position récurrente délicate (${worstEarly.sampleMoveOrder})`,
        hypothesis: `Examiner pourquoi cette structure exacte d'ouverture ne rapporte que ${worstEarly.stats.scorePct}% sur ${worstEarly.stats.games} parties.`,
        evidenceFromIndex: `Position rencontrée ${worstEarly.stats.games} fois : ${worstEarly.stats.wins}V/${worstEarly.stats.draws}N/${worstEarly.stats.losses}D (${worstEarly.stats.scorePct}%).`,
        query: {
          earlyPositionFen: worstEarly.fen,
          results: ['loss', 'draw'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  // 4. Worst endgame category
  const worstEndgame = [...endgameMatrix]
    .filter((e) => e.endgameType !== 'none' && e.stats.games >= 4)
    .sort((a, b) => a.stats.scorePct - b.stats.scorePct)[0];
  if (worstEndgame) {
    candidates.push({
      scoreGap: Math.max(6, overallScore - worstEndgame.stats.scorePct + 6),
      track: {
        trackId: 'track_endgame_type',
        title: `Conversion en ${worstEndgame.labelFr} (${worstEndgame.stats.scorePct}%)`,
        hypothesis: `Déterminer si les points perdus en ${worstEndgame.labelFr} proviennent de fautes techniques pures ou d'un manque de temps.`,
        evidenceFromIndex: `${worstEndgame.labelFr} : ${worstEndgame.stats.wins}V/${worstEndgame.stats.draws}N/${worstEndgame.stats.losses}D sur ${worstEndgame.stats.games} parties.`,
        query: {
          endgameTypes: [worstEndgame.endgameType],
          results: ['loss', 'draw'],
          sortBy: 'longest',
          limit: 12,
        },
      },
    });
  }

  // 5. Castling / king safety or quick losses
  const badCastling = [...gameStructure.castlingStats]
    .filter((c) => c.stats.games >= 5)
    .sort((a, b) => a.stats.scorePct - b.stats.scorePct)[0];
  if (badCastling) {
    candidates.push({
      scoreGap: Math.max(5, overallScore - badCastling.stats.scorePct + 4),
      track: {
        trackId: 'track_castling_structure',
        title: `Structure de jeu : ${badCastling.labelFr} (${badCastling.stats.scorePct}%)`,
        hypothesis: `Analyser les plans d'attaque et la sécurité du roi dans les parties en ${badCastling.labelFr}.`,
        evidenceFromIndex: `${badCastling.labelFr} : ${badCastling.stats.scorePct}% sur ${badCastling.stats.games} parties.`,
        query: {
          castlingTypes: [badCastling.castlingType],
          results: ['loss'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  // 6. Session tilt or low time
  if (psychologyAndContext.afterLoss.games >= 5) {
    const tiltGap = psychologyAndContext.afterWin.scorePct - psychologyAndContext.afterLoss.scorePct;
    candidates.push({
      scoreGap: Math.max(3, tiltGap + 4),
      track: {
        trackId: 'track_session_tilt',
        title: `Réaction après défaite en session (${psychologyAndContext.afterLoss.scorePct}%)`,
        hypothesis: `Vérifier si les parties jouées juste après une défaite (< 20 min) présentent davantage de décisions précipitées.`,
        evidenceFromIndex: `Après victoire : ${psychologyAndContext.afterWin.scorePct}% vs après défaite : ${psychologyAndContext.afterLoss.scorePct}% (${psychologyAndContext.afterLoss.games} parties).`,
        query: {
          sessionContext: 'after_loss',
          results: ['loss'],
          sortBy: 'newest',
          limit: 10,
        },
      },
    });
  }

  // Sort by largest negative gap & deduplicate trackId
  const selectedTracks: InvestigationTrack[] = [];
  const usedIds = new Set<string>();

  for (const item of candidates.sort((a, b) => b.scoreGap - a.scoreGap)) {
    if (selectedTracks.length >= 4) break;
    if (usedIds.has(item.track.trackId)) continue;
    usedIds.add(item.track.trackId);
    selectedTracks.push(item.track);
  }

  // Ensure at least 2 tracks even on tiny samples
  if (selectedTracks.length < 2) {
    selectedTracks.push({
      trackId: 'track_recent_losses',
      title: 'Défaites récentes (toutes cadences)',
      hypothesis: 'Identifier les points de bascule principaux dans les défaites les plus récentes.',
      evidenceFromIndex: `${playerMeta.overall.losses} défaites sur ${playerMeta.totalGamesIndexed} parties indexées.`,
      query: {
        results: ['loss'],
        sortBy: 'newest',
        limit: 12,
      },
    });
  }
  if (selectedTracks.length < 2) {
    selectedTracks.push({
      trackId: 'track_recent_games',
      title: 'Parties récentes complètes',
      hypothesis: 'Vérifier la qualité globale de jeu sur les parties les plus récentes.',
      evidenceFromIndex: `Échantillon de ${playerMeta.totalGamesIndexed} parties.`,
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
