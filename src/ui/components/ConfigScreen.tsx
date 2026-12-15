import { useEffect, useState } from 'react';
import { Database, Play, Trash2 } from 'lucide-react';
import type { AnalysisVolume, Platform, TimeClass } from '../../contracts';
import { clearAccountCache, countCachedGamesForAccount } from '../../engine/cache';

export interface AnalysisConfig {
  platform: Platform;
  username: string;
  timeClass: TimeClass;
  volume: AnalysisVolume;
}

interface ConfigScreenProps {
  initialConfig: AnalysisConfig;
  isBusy?: boolean;
  errorMessage?: string | null;
  onLaunch: (config: AnalysisConfig) => void;
}

const TIME_CLASS_OPTIONS: Array<{ value: TimeClass; label: string }> = [
  { value: 'rapid', label: 'Rapide' },
  { value: 'blitz', label: 'Blitz' },
  { value: 'bullet', label: 'Bullet' },
  { value: 'classical', label: 'Classique' },
];

const VOLUME_OPTIONS: AnalysisVolume[] = [30, 50, 100];

export function ConfigScreen({
  initialConfig,
  isBusy = false,
  errorMessage = null,
  onLaunch,
}: ConfigScreenProps) {
  const [platform, setPlatform] = useState<Platform>(initialConfig.platform);
  const [username, setUsername] = useState<string>(initialConfig.username);
  const [timeClass, setTimeClass] = useState<TimeClass>(initialConfig.timeClass);
  const [volume, setVolume] = useState<AnalysisVolume>(initialConfig.volume);
  const [cachedCount, setCachedCount] = useState<number>(0);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    let active = true;
    const trimmed = username.trim();
    if (trimmed.length < 2) {
      setCachedCount(0);
      return;
    }
    const timer = setTimeout(() => {
      void countCachedGamesForAccount(platform, trimmed, timeClass)
        .then((count) => {
          if (active) setCachedCount(count);
        })
        .catch(() => {
          if (active) setCachedCount(0);
        });
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [platform, username, timeClass]);

  async function handleClearCache() {
    setClearingCache(true);
    try {
      await clearAccountCache(platform, username, timeClass);
      setCachedCount(0);
    } finally {
      setClearingCache(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim() || isBusy) return;
    onLaunch({
      platform,
      username: username.trim(),
      timeClass,
      volume,
    });
  }

  return (
    <section className="max-w-2xl mx-auto">
      <div className="mb-8">
        <p className="text-xs font-mono uppercase tracking-widest text-emerald-400">
          Multi-Game Chess Telemetry
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-zinc-100">
          Chess Deep Coach
        </h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Analyse transversale de vos parties récentes via Stockfish 19 WASM dans votre navigateur,
          détection mathématique de 8 motifs d’erreurs récurrents et rapport de coaching priorisé par impact Elo.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-6 space-y-6 shadow-2xl"
      >
        <div>
          <label className="block text-xs font-medium uppercase tracking-wider text-zinc-400 mb-2">
            Plateforme
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setPlatform('lichess')}
              className={`rounded-lg border px-4 py-3 text-sm font-semibold transition cursor-pointer ${
                platform === 'lichess'
                  ? 'border-emerald-500/80 bg-emerald-500/10 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              Lichess.org
            </button>
            <button
              type="button"
              onClick={() => setPlatform('chesscom')}
              className={`rounded-lg border px-4 py-3 text-sm font-semibold transition cursor-pointer ${
                platform === 'chesscom'
                  ? 'border-emerald-500/80 bg-emerald-500/10 text-emerald-300'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              Chess.com
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="chess-username"
            className="block text-xs font-medium uppercase tracking-wider text-zinc-400 mb-2"
          >
            Identifiant du joueur
          </label>
          <input
            id="chess-username"
            type="text"
            required
            minLength={2}
            maxLength={40}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={platform === 'lichess' ? 'ex: EricRosen' : 'ex: Hikaru'}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-zinc-400 mb-2">
              Cadence
            </label>
            <div className="grid grid-cols-2 gap-2">
              {TIME_CLASS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTimeClass(opt.value)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition cursor-pointer ${
                    timeClass === opt.value
                      ? 'border-emerald-500/80 bg-emerald-500/10 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-zinc-400 mb-2">
              Volume de parties récentes
            </label>
            <div className="grid grid-cols-3 gap-2">
              {VOLUME_OPTIONS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVolume(v)}
                  className={`rounded-lg border px-3 py-2 text-xs font-mono font-semibold transition cursor-pointer ${
                    volume === v
                      ? 'border-emerald-500/80 bg-emerald-500/10 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {cachedCount > 0 && (
          <div className="flex items-center justify-between rounded-lg border border-emerald-900/60 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-300">
            <span className="flex items-center gap-2">
              <Database className="w-4 h-4 shrink-0" />
              <span>
                <strong>{cachedCount}</strong> partie{cachedCount > 1 ? 's' : ''} déjà en cache
                IndexedDB pour ce compte ({timeClass}).
              </span>
            </span>
            <button
              type="button"
              onClick={handleClearCache}
              disabled={clearingCache}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-700/50 px-2.5 py-1 text-emerald-200 hover:bg-emerald-900/40 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Vider le cache
            </button>
          </div>
        )}

        {errorMessage && (
          <div className="rounded-lg border border-rose-800/80 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}

        <button
          type="submit"
          disabled={isBusy || username.trim().length < 2}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          {isBusy ? 'Analyse en cours...' : 'Lancer l’analyse'}
        </button>
      </form>
    </section>
  );
}
