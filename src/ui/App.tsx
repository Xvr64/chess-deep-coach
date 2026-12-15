import { useState } from 'react';
import type { NormalizedGame } from '../contracts';
import { fetchNormalizedGames } from '../adapters';
import { ConfigScreen, type AnalysisConfig } from './components/ConfigScreen';

export function App() {
  const [config, setConfig] = useState<AnalysisConfig>({
    platform: 'lichess',
    username: '',
    timeClass: 'rapid',
    volume: 50,
  });
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [games, setGames] = useState<NormalizedGame[] | null>(null);

  async function handleLaunch(nextConfig: AnalysisConfig) {
    setConfig(nextConfig);
    setLoading(true);
    setError(null);
    setGames(null);
    setStatusMsg('Récupération des parties...');
    try {
      const fetched = await fetchNormalizedGames({
        platform: nextConfig.platform,
        username: nextConfig.username,
        timeClass: nextConfig.timeClass,
        limit: nextConfig.volume,
        onProgress: (_count, msg) => setStatusMsg(msg),
      });
      setGames(fetched);
      setStatusMsg(`${fetched.length} parties normalisées.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la récupération');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-4 py-10">
      <ConfigScreen
        initialConfig={config}
        isBusy={loading}
        errorMessage={error}
        onLaunch={handleLaunch}
      />
      {loading && (
        <p className="mt-4 text-center text-xs font-mono text-emerald-400">
          {statusMsg}
        </p>
      )}
      {games && (
        <section className="max-w-4xl mx-auto mt-8 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <h2 className="text-sm font-semibold text-zinc-200 mb-3">
            {games.length} parties normalisées ({config.platform} / {config.timeClass})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left font-mono">
              <thead className="text-zinc-400 border-b border-zinc-800">
                <tr>
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Couleur</th>
                  <th className="py-2 pr-3">Résultat</th>
                  <th className="py-2 pr-3">Coups</th>
                  <th className="py-2 pr-3">ECO / Ouverture</th>
                  <th className="py-2">Evals Lichess</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
                {games.map((g) => (
                  <tr key={g.id}>
                    <td className="py-1.5 pr-3">{g.id}</td>
                    <td className="py-1.5 pr-3">{g.playerColor}</td>
                    <td className="py-1.5 pr-3">{g.result}</td>
                    <td className="py-1.5 pr-3">{g.moves.length} plies</td>
                    <td className="py-1.5 pr-3">
                      {g.eco ?? '-'} {g.openingName ?? ''}
                    </td>
                    <td className="py-1.5">{g.hasPrecomputedEvals ? 'Oui' : 'Non'}</td>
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
