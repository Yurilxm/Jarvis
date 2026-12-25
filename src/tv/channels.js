import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/** Canais da estrela (favoritos) do Brasil TV, na ordem da lista. Só nomes, neste computador. */
const file = () => dataPath('tv-canais.json');
const read = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf-8')) ?? {}; } catch { return {}; } };

/** @returns {string[]} */
export const listChannels = () => { const { canais } = read(); return Array.isArray(canais) ? canais.filter((c) => typeof c === 'string') : []; };
/** Onde fica a barra de ícones do painel de canais, medida na última vez. */
export const savedTabs = () => { const { barra } = read(); return barra && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(barra[k])) ? barra : null; };

export function saveChannels({ canais, barra } = {}) {
  const old = read();
  const next = { canais: canais ? [...new Set(canais)].slice(0, 200) : listChannels(), barra: barra ? { x: barra.x, y: barra.y, w: barra.w, h: barra.h } : old.barra };
  if (JSON.stringify(next) !== JSON.stringify({ canais: old.canais, barra: old.barra })) { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(next, null, 2), 'utf-8'); }
}
