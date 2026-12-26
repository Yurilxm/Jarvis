import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/** Quanto dura cada filme ou episódio já medido, para ir direto ao minuto. Só neste aparelho. */
const file = () => dataPath('tv-titulos.json');
const MAX = 300;
const read = () => { try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return l && typeof l === 'object' && !Array.isArray(l) ? l : {}; } catch { return {}; } };

/** @returns {number|null} em segundos */
export const durationOf = (key) => { const n = key ? read()[key] : null; return Number.isFinite(n) && n > 60 ? n : null; };
export const knownTitles = () => Object.keys(read()).map((k) => k.split('|')[0]);
/** Quanto dura um episódio dessa série, pelo que já foi medido. */
export const seriesLength = (nome) => Object.entries(read()).findLast(([k, n]) => k.startsWith(`${nome}|`) && Number.isFinite(n))?.[1] ?? null;
export function saveDuration(key, segundos) {
  if (!key || !(segundos > 60 && segundos < 6 * 3600)) return;
  const { [key]: _old, ...rest } = read();
  const next = Object.fromEntries([...Object.entries(rest), [key, Math.round(segundos)]].slice(-MAX));
  try { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(next, null, 2), 'utf-8'); } catch { /* sem disco: mede de novo da próxima vez */ }
}
