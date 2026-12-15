import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(import.meta.dirname, '..');
const destDir = path.join(projectRoot, 'public', 'stockfish');

function copyStockfishLiteSingle() {
  const stockfishMod = require('stockfish');
  const jsSourcePath = stockfishMod.findEngine('lite-single');
  if (!jsSourcePath || !fs.existsSync(jsSourcePath)) {
    throw new Error(`Unable to locate stockfish lite-single JS file: ${jsSourcePath}`);
  }

  const parsed = path.parse(jsSourcePath);
  const wasmSourcePath = path.join(parsed.dir, `${parsed.name}.wasm`);
  if (!fs.existsSync(wasmSourcePath)) {
    throw new Error(`Unable to locate stockfish lite-single WASM file: ${wasmSourcePath}`);
  }

  fs.mkdirSync(destDir, { recursive: true });

  const jsDestPath = path.join(destDir, parsed.base);
  const wasmDestPath = path.join(destDir, `${parsed.name}.wasm`);

  fs.copyFileSync(jsSourcePath, jsDestPath);
  fs.copyFileSync(wasmSourcePath, wasmDestPath);

  const jsStat = fs.statSync(jsDestPath);
  const wasmStat = fs.statSync(wasmDestPath);
  if (jsStat.size === 0 || wasmStat.size === 0) {
    throw new Error('Copied stockfish files are empty.');
  }

  console.log(
    `[copy-stockfish] Copied ${parsed.base} (${jsStat.size} B) and ${parsed.name}.wasm (${wasmStat.size} B) to public/stockfish/`,
  );
}

copyStockfishLiteSingle();
