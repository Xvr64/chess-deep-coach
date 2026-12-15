import { useRef, useState } from 'react';
import type { AnalysisProgress, AnalyzedGame } from '../contracts';
import { fetchNormalizedGames } from '../adapters';
import { StockfishWorkerPool, analyzeGamesPipeline } from '../engine';
import { ConfigScreen, type AnalysisConfig } from './components/ConfigScreen';
import { PipelineProgress } from './components/PipelineProgress';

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
  const [analyzedGames, setAnalyzedGames] = useState<AnalyzedGame[] | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const poolRef = useRef<StockfishWorkerPool | null>(null);

  function handleCancel() {
    abortRef.current?.abort();
    poolRef.current?.cancelAll();
    poolRef.current = null;
    setRunning(false);
    setProgress(null);
  }

  async function handleLaunch(nextConfig: AnalysisConfig) {
    setConfig(nextConfig);
    setRunning(true);
    setError(null);
    setAnalyzedGames(null);

    const controller = new AbortController();
    abortRef.current = controller;
    const pool = new StockfishWorkerPool();
    poolRef.current = pool;

    setProgress({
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
    });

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

      const analyzed = await analyzeGamesPipeline({
        username: nextConfig.username,
        games,
        pool,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      setAnalyzedGames(analyzed);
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
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-4 py-10">
      {running && progress ? (
        <PipelineProgress progress={progress} onCancel={handleCancel} />
      ) : (
        <ConfigScreen
          initialConfig={config}
          isBusy={running}
          errorMessage={error}
          onLaunch={handleLaunch}
        />
      )}

      {analyzedGames && (
        <section className="max-w-4xl mx-auto mt-8 rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h2 className="text-sm font-semibold text-emerald-300 mb-3">
            {analyzedGames.length} parties analysées (Stockfish 19 WASM + Cache IndexedDB)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left font-mono">
              <thead className="text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Couleur</th>
                  <th className="py-2 pr-3">Résultat</th>
                  <th className="py-2 pr-3">Moments clés</th>
                  <th className="py-2 pr-3">Win% Loss moy.</th>
                  <th className="py-2">Peak Win%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                {analyzedGames.map((g) => (
                  <tr key={g.id}>
                    <td className="py-1.5 pr-3">{g.id}</td>
                    <td className="py-1.5 pr-3">{g.playerColor}</td>
                    <td className="py-1.5 pr-3">{g.result}</td>
                    <td className="py-1.5 pr-3">{g.keyMoments.length}</td>
                    <td className="py-1.5 pr-3">{g.avgWinLoss.toFixed(2)}%</td>
                    <td className="py-1.5">{g.peakPlayerWinChance.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
