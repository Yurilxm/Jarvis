import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/** Telas do Windows que o Jarvis abriu: só o nome da tela, a hora e qual parte dele pediu. */
const MAX = 30;
const file = () => dataPath('telas-abertas.json');

export function listOpened() {
  try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Array.isArray(l) ? l : []; } catch { return []; }
}
export function noteOpened(tela, now = Date.now()) {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify([...listOpened(), { tela, em: now, parte: process.argv[2] ?? '' }].slice(-MAX)), { encoding: 'utf-8', mode: 0o600 });
  } catch { /* sem isso, só não aparece na auditoria */ }
}
