import { useRef, useState } from 'react';
import {
  CoachReportSchema,
  type AggregatedReportPayload,
  type AnalysisProgress,
  type CoachReport,
  type CoachingExample,
} from '../contracts';
import { fetchNormalizedGames } from '../adapters';
import { aggregateReport } from '../analytics';
import { StockfishWorkerPool, analyzeGamesPipeline } from '../engine';
import { CoachDashboard } from './components/CoachDashboard';
import { ConfigScreen, type AnalysisConfig } from './components/ConfigScreen';
import { PipelineProgress } from './components/PipelineProgress';

interface DashboardState {
  payload: AggregatedReportPayload;
  examplesById: Record<string, CoachingExample>;
  coachReport: CoachReport | null;
  coachModel: string | null;
  coachError: string | null;
}

export function App() {
  const [config, setConfig] = useState<AnalysisConfig>({
    platform: 'lichess',
    username: '',
    timeClass: 'rapid',
    volume: 50,
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [dashboard, setDashboard] = useState<DashboardState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const poolRef = useRef<StockfishWorkerPool | null>(null);

  function handleCancel() {
    abortRef.current?.abort();
    poolRef.current?.cancelAll();
    poolRef.current = null;
    setRunning(false);
    setProgress(null);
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

    const controller = new AbortController();
    abortRef.current = controller;
    const pool = new StockfishWorkerPool();
    poolRef.current = pool;

    const currentProgress: AnalysisProgress = {
      stage: 'fetching',
      message: `Récupération des ${nextConfig.volume} dernières parties...`,
      gamesFetched: 0,
      gamesTarget: nextConfig.volume,
      cachedCount: 0,
      reusedLichessCount: 0,
      pass1DoneGames: 0,
      pass1TotalGames: nextConfig.volume,
      pass2DoneMoments: 0,
      pass2TotalMoments: 0,
      activeWorkers: 0,
      poolSize: pool.poolSize,
    };
    setProgress(currentProgress);

    try {
      const games = await fetchNormalizedGames({
        platform: nextConfig.platform,
        username: nextConfig.username,
        timeClass: nextConfig.timeClass,
        limit: nextConfig.volume,
        signal: controller.signal,
        onProgress: (fetchedCount, message) => {
          setProgress((prev) =>
            prev
              ? {
                  ...prev,
                  stage: 'fetching',
                  gamesFetched: fetchedCount,
                  message,
                }
              : prev,
          );
        },
      });

      if (games.length === 0) {
        throw new Error(
          `Aucune partie standard valide (>= 10 demi-coups) trouvée en cadence ${nextConfig.timeClass}.`,
        );
      }

      const analyzedGames = await analyzeGamesPipeline({
        username: nextConfig.username,
        games,
        pool,
        signal: controller.signal,
        onProgress: (p) => {
          Object.assign(currentProgress, p);
          setProgress({ ...p });
        },
      });

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      setProgress({
        ...currentProgress,
        stage: 'detecting',
        message: 'Exécution des 8 détecteurs déterministes & agrégation Elo...',
      });

      const { payload, examplesById } = aggregateReport(analyzedGames, {
        username: nextConfig.username,
        platform: nextConfig.platform,
        timeClass: nextConfig.timeClass,
      });

      setProgress({
        ...currentProgress,
        stage: 'coaching',
        message: 'Génération du rapport structuré via /api/coach...',
      });

      let coachReport: CoachReport | null = null;
      let coachModel: string | null = null;
      let coachError: string | null = null;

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
          message?: string;
          error?: string;
        };

        if (coachRes.ok && coachJson.report) {
          coachReport = CoachReportSchema.parse(coachJson.report);
          coachModel = coachJson.model ?? null;
        } else {
          coachError =
            coachJson.message ||
            `Service /api/coach indisponible (HTTP ${coachRes.status}).`;
        }
      } catch (coachErr) {
        if (coachErr instanceof DOMException && coachErr.name === 'AbortError') {
          throw coachErr;
        }
        coachError =
          coachErr instanceof Error
            ? coachErr.message
            : 'Erreur lors de la synthèse IA.';
      }

      setDashboard({
        payload,
        examplesById,
        coachReport,
        coachModel,
        coachError,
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
        <PipelineProgress progress={progress} onCancel={handleCancel} />
      ) : dashboard ? (
        <CoachDashboard
          payload={dashboard.payload}
          examplesById={dashboard.examplesById}
          coachReport={dashboard.coachReport}
          coachModel={dashboard.coachModel}
          coachError={dashboard.coachError}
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
