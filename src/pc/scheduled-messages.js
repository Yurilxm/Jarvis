import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { driveChat } from './chat-window.js';

/**
 * Mensagens com hora marcada. A pessoa já confirmou nome, texto e hora; quem
 * envia é o painel. Passou muito da hora (computador desligado), não envia:
 * avisa, porque "bom dia" às 15h seria pior.
 */
const LATE_MS = 15 * 60 * 1000;
/** Pararam antes de apertar Enviar: dá para tentar de novo sem risco de mandar duas vezes. */
const BEFORE_SENDING = new Set(['foco', 'nao-abriu', 'sem-login', 'sem-busca', 'sumiu', 'nao-clicou', 'sem-campo', 'nao-escreveu']);
const file = () => dataPath('mensagens-agendadas.json');
const save = (list) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(list), { encoding: 'utf-8', mode: 0o600 }); };

export function listScheduled() {
  try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Array.isArray(l) ? l.sort((a, b) => a.em - b.em) : []; } catch { return []; }
}
export const schedule = (message) => save([...listScheduled(), { id: randomBytes(4).toString('hex'), ...message }]);
export function cancelScheduled() { const n = listScheduled().length; if (n) save([]); return n; }

/** Sai da lista antes de enviar: se algo falhar no meio, nunca manda duas vezes. @returns {Promise<string[]>} o que contar à pessoa */
export async function sendDue({ now = Date.now(), drive = driveChat, waitMs = 4000 } = {}) {
  const list = listScheduled();
  const due = list.filter((m) => m.em <= now);
  if (!due.length) return [];
  save(list.filter((m) => m.em > now));
  const out = [];
  for (const m of due) {
    if (now - m.em > LATE_MS) { out.push(`Não enviei a mensagem agendada para ${m.nome}: o computador não estava pronto na hora.`); continue; }
    let estado = 'erro';
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, waitMs));
      try { ({ estado } = await drive(m.app, { op: 'enviar', nome: m.nome, texto: m.texto })); } catch { estado = 'erro'; }
      if (!BEFORE_SENDING.has(estado)) break;
    }
    out.push(estado === 'ok' ? `Enviei a mensagem agendada para ${m.nome}.` : estado === 'nao-confirmou' ? `Mandei a mensagem agendada para ${m.nome}, mas não consegui confirmar se saiu. Dê uma olhada na conversa.` : `Não consegui enviar a mensagem agendada para ${m.nome}. Veja se o computador está desbloqueado e o programa aberto.`);
  }
  return out;
}
