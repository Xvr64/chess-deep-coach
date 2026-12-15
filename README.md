# Chess Deep Coach

Application web d'analyse échiquéenne transversale multi-parties (Chess.com & Lichess.org) propulsée par Stockfish 19 WASM single-thread côté client, un cœur analytique déterministe en TypeScript pur et une synthèse de coaching anti-hallucination via Cloudflare Pages Functions.

## Architecture (5 couches étanches)

- `src/contracts/` — Schémas Zod et types TypeScript partagés (aucune dépendance DOM/React)
- `src/adapters/` — Ingestion Chess.com (via `/api/chesscom`) & Lichess (NDJSON streaming) + normalisation PGN/horloges
- `src/engine/` — Pool de Web Workers Stockfish 19 lite single-thread, courbe de probabilité de gain Lichess, pipeline 2 passes (depth 11 + depth 16 MultiPV 3) & cache IndexedDB (Dexie)
- `src/analytics/` — Détection de phase et 8 détecteurs déterministes purs + agrégateur classé par impact Win%
- `src/ui/` — Interface React 19 + Tailwind CSS v4 + `react-chessboard`
- `functions/api/` — Cloudflare Pages Functions (`chesscom.ts` anti-SSRF, `coach.ts` Gemini Interactions API Structured Outputs)

## Scripts

- `npm run dev` — Serveur de développement Vite
- `npm run build` — Copie Stockfish WASM et build production (`dist/`)
- `npm run preview:cf` — Aperçu local complet avec Cloudflare Pages Functions (`wrangler pages dev dist`)
- `npm run typecheck` — Vérification TypeScript stricte (`src` + `functions`)
- `npm run test` — Batterie de tests unitaires Vitest

## Variables d'environnement Cloudflare Pages

- `GEMINI_API_KEY` (Secret) — Clé API Google Gemini utilisée par `/api/coach`
- `LLM_MODEL` (Optionnel, défaut `gemini-4-neon`) — Modèle Gemini utilisé pour le rapport structuré
