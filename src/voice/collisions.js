import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { looksSecret } from './context-hints.js';

/**
 * Frases que duas ou mais regras entenderam: vence a primeira da ordem, e é daí que
 * vêm os pedidos atendidos no lugar errado. Fica só neste computador, para
 * `jarvis auditoria` mostrar. Cada disputa conta uma vez só, com a última frase, e
 * sem a frase quando ela pode ter recado, nome, compromisso ou anotação.
 */
const MAX = 60;
const PRIVATE = /^(conversa|ditado|notas|email|notion|agenda|lembrete|celular|base|tela|arquivo|chatgpt|rotina|projeto-novo|projeto-tarefa|tarefas)$/;
const file = () => dataPath('regras-em-disputa.json');

/** @returns {{ venceu: string, tambem: string[], vezes: number, em: number, frase?: string }[]} da mais comum para a menos */
export function listCollisions() {
  try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Array.isArray(l) ? l.sort((a, b) => b.vezes - a.vezes) : []; } catch { return []; }
}

/** @param {string[]} rules - as regras que casaram, na ordem em que valem: a primeira venceu */
export function noteCollision(frase, rules, now = Date.now()) {
  const [venceu, ...tambem] = [...new Set(rules)];
  if (!tambem.length) return null;
  const same = (c) => c.venceu === venceu && c.tambem.join() === tambem.join();
  const list = listCollisions();
  const open = ![venceu, ...tambem].some((r) => PRIVATE.test(r)) && !looksSecret(frase);
  const entry = { venceu, tambem, vezes: (list.find(same)?.vezes ?? 0) + 1, em: now, ...(open ? { frase: String(frase).trim().slice(0, 200) } : {}) };
  const kept = [...list.filter((c) => !same(c)).sort((a, b) => a.em - b.em), entry].slice(-MAX);
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(kept), { encoding: 'utf-8', mode: 0o600 });
  } catch { /* sem isso, só não aparece na auditoria */ }
  return entry;
}
