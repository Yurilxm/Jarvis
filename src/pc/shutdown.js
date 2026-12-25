import fs from 'node:fs';
import { dataPath } from '../config/paths.js';

/** O desligamento marcado pelo Jarvis: a voz e o painel são processos separados, e os dois precisam saber responder. */
const file = () => dataPath('desligamento.json');
export function notePower(what, now = Date.now()) {
  try { if (what === 'cancelar') fs.rmSync(file(), { force: true }); else fs.writeFileSync(file(), JSON.stringify({ acao: what, em: now + 60000 })); } catch { /* sem a anotação, só a resposta fica menos exata */ }
}
/** @returns {{ acao: 'desligar'|'reiniciar', em: number }|null} */
export function pendingPower(now = Date.now()) {
  try { const p = JSON.parse(fs.readFileSync(file(), 'utf-8')); return p.em > now ? p : null; } catch { return null; }
}
