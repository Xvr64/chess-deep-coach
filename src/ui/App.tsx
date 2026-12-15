import { useRef, useState } from 'react';
import {
  CoachReportSchema,
  InvestigationPlanSchema,
  type AnalysisProgress,
  type CoachReport,
  type CoachV2RequestPayload,
  type CriticalMomentTelemetry,
  type InvestigationPlan,
} from '../contracts';
import { fetchNormalizedGames, getScopeLabel } from '../adapters';
import {
  buildFallbackCoachReport,
  buildFallbackInvestigationPlan,
  executeInvestigationPlan,
  extractPositionTelemetry,
  indexGamesNeutrally,
} from '../analytics';
import { StockfishWorkerPool, analyzeGamesPipeline } from '../engine';
import { CoachDashboard } from './components/CoachDashboard';
import { ConfigScreen, type AnalysisConfig } from './components/ConfigScreen';
import { PipelineProgress } from './components/PipelineProgress';

interface DashboardState {
  payload: CoachV2RequestPayload;
  examplesById: Record<string, CriticalMomentTelemetry>;
  coachReport: CoachReport;
  coachModel: string | null;
}

export function App() {
  const [config, setConfig] = useState<AnalysisConfig>({
    platform: 'lichess',
    username: '',
    timeClass: 'rapid',
    scope: 'last_100',
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const earlyStopRef = useRef<boolean>(false);
  const poolRef = useRef<StockfishWorkerPool | null>(null);

  function handleCancel() {
    abortRef.current?.abort();
    poolRef.current?.cancelAll();
    poolRef.current = null;
    setRunning(false);
    setProgress(null);
  }

  function handleStopFetchingEarly() {
    earlyStopRef.current = true;
  }

  function handleReset() {
    setDashboard(null);
    setError(null);
    setProgress(null);
  }

  async function handleLaunch(nextConfig: AnalysisConfig) {
    setConfig(nextConfig);
    setRunning(true);
    setError(null);
    setDashboard(null);
    earlyStopRef.current = false;

    const controller = new AbortController();
    abortRef.current = controller;
    const pool = new StockfishWorkerPool();
    poolRef.current = pool;

    const targetEst =
      nextConfig.scope === 'last_50'
        ? 50
        : nextConfig.scope === 'last_100'
          ? 100
          : 200;

    const currentProgress: AnalysisProgress = {
      stage: 'fetching',
      message: `Collecte de l’historique (${getScopeLabel(nextConfig.scope)})...`,
      gamesFetched: 0,
      gamesTarget: targetEst,
      gamesIndexed: 0,
      investigationTrackTitles: [],
      cachedCount: 0,
      reusedLichessCount: 0,
      pass1DoneGames: 0,
      pass1TotalGames: 0,
      pass2DoneMoments: 0,
      pass2TotalMoments: 0,
      activeWorkers: 0,
      poolSize: pool.poolSize,
    };
    setProgress(currentProgress);

    try {
      // 1. Multi-period ingestion
      const games = await fetchNormalizedGames({
        platform: nextConfig.platform,
        username: nextConfig.username,
        timeClass: nextConfig.timeClass,
        scope: nextConfig.scope,
        signal: controller.signal,
        shouldStopEarly: () => earlyStopRef.current,
        onProgress: (fetchedCount, message) => {
          currentProgress.stage = 'fetching';
          currentProgress.gamesFetched = fetchedCount;
          currentProgress.message = message;
          setProgress({ ...currentProgress });
        },
      });

      if (games.length === 0) {
        throw new Error(
          `Aucune partie standard valide (>= 10 demi-coups) trouvée en cadence ${nextConfig.timeClass}.`,
        );
      }

      // 2. Full neutral indexing (zero Stockfish, zero closed checklist)
      currentProgress.stage = 'indexing';
      currentProgress.gamesFetched = games.length;
      currentProgress.message = `Indexation neutre de ${games.length} parties...`;
      setProgress({ ...currentProgress });

      const { records, macroIndex } = indexGamesNeutrally(games, {
        username: nextConfig.username,
        platform: nextConfig.platform,
        timeClass: nextConfig.timeClass,
        scope: nextConfig.scope,
      });

      currentProgress.gamesIndexed = records.length;

      // 3. AI Call #1: Free Investigator (with deterministic fallback)
      currentProgress.stage = 'investigating';
      currentProgress.message =
        'Enquête IA (Étape 1) — Analyse de l’index neutre et sélection des pistes...';
      setProgress({ ...currentProgress });

      let investigationPlan: InvestigationPlan;
      try {
        const invRes = await fetch('/api/investigate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            macroIndex,
            scope: nextConfig.scope,
            maxTargetGames: 90,
          }),
          signal: controller.signal,
        });
        const invJson = (await invRes.json().catch(() => ({}))) as {
          plan?: unknown;
        };
        if (invRes.ok && invJson.plan) {
          investigationPlan = InvestigationPlanSchema.parse(invJson.plan);
        } else {
          investigationPlan = buildFallbackInvestigationPlan(macroIndex);
        }
      } catch (invErr) {
        if (invErr instanceof DOMException && invErr.name === 'AbortError') {
          throw invErr;
        }
        investigationPlan = buildFallbackInvestigationPlan(macroIndex);
      }

      currentProgress.investigationTrackTitles = investigationPlan.tracks.map(
        (t) => t.title,
      );
      setProgress({ ...currentProgress });

      // Execute investigator DSL queries locally to choose exact games for Stockfish
      const { selectedGames, trackIdsByGameId, trackMatchSummaries } =
        executeInvestigationPlan(records, games, investigationPlan, {
          maxEngineGames: 90,
          recentBaselineCount: 40,
        });

      // 4. Targeted Stockfish 19 WASM 2-pass pipeline
      const analyzedGames = await analyzeGamesPipeline({
        username: nextConfig.username,
        games: selectedGames,
        pool,
        signal: controller.signal,
        onProgress: (p) => {
          Object.assign(currentProgress, {
            ...p,
            gamesFetched: games.length,
            gamesIndexed: records.length,
            investigationTrackTitles: currentProgress.investigationTrackTitles,
          });
          setProgress({ ...currentProgress });
        },
      });

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      // 5. Neutral position telemetry & board-state diff extraction
      currentProgress.stage = 'telemetry';
      currentProgress.message =
        'Extraction des preuves géométriques et positionnelles objectives...';
      setProgress({ ...currentProgress });

      const { payload, examplesById } = extractPositionTelemetry({
        analyzedGames,
        macroIndex,
        investigationPlan,
        trackIdsByGameId,
        trackMatchSummaries,
      });

      // 6. AI Call #2: Open-ended Coach (with deterministic fallback)
      currentProgress.stage = 'coaching';
      currentProgress.message =
        'Synthèse Coach IA (Étape 2) — Croisement Macro × Micro...';
      setProgress({ ...currentProgress });

      let coachReport: CoachReport;
      let coachModel: string | null = null;

      try {
        const coachRes = await fetch('/api/coach', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        const coachJson = (await coachRes.json().catch(() => ({}))) as {
          report?: unknown;
          model?: string;
        };

        if (coachRes.ok && coachJson.report) {
          coachReport = CoachReportSchema.parse(coachJson.report);
          coachModel = coachJson.model ?? null;
        } else {
          coachReport = buildFallbackCoachReport(payload);
        }
      } catch (coachErr) {
        if (coachErr instanceof DOMException && coachErr.name === 'AbortError') {
          throw coachErr;
        }
        coachReport = buildFallbackCoachReport(payload);
      }

      setDashboard({
        payload,
        examplesById,
        coachReport,
        coachModel,
      });
      setProgress(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Analyse annulée par l’utilisateur.');
      } else {
        setError(err instanceof Error ? err.message : 'Erreur inattendue');
      }
      setProgress(null);
    } finally {
      pool.cancelAll();
      poolRef.current = null;
      abortRef.current = null;
      setRunning(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-4 py-8 sm:py-10">
      {running && progress ? (
        <PipelineProgress
          progress={progress}
          scope={config.scope}
          onStopFetchingEarly={handleStopFetchingEarly}
          onCancel={handleCancel}
        />
      ) : dashboard ? (
        <CoachDashboard
          payload={dashboard.payload}
          examplesById={dashboard.examplesById}
          coachReport={dashboard.coachReport}
          coachModel={dashboard.coachModel}
          onReset={handleReset}
        />
      ) : (
        <ConfigScreen
          initialConfig={config}
          isBusy={running}
          errorMessage={error}
          onLaunch={handleLaunch}
        />
      )}
    </main>
  );
}
