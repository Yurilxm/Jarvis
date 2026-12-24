import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/**
 * Ligação entre a escuta (`jarvis voz --wake`) e o painel, que rodam em
 * processos separados. O painel publica onde está; a escuta manda as mensagens
 * por 127.0.0.1. A conversa nunca passa pelo disco.
 */
const linkPath = () => dataPath('painel.json');

/** @param {{ port: number, eventToken: string, url: string }} link */
export function writePanelLink(link) {
  fs.mkdirSync(path.dirname(linkPath()), { recursive: true });
  fs.writeFileSync(linkPath(), JSON.stringify({ ...link, pid: process.pid }), { encoding: 'utf-8', mode: 0o600 });
}

/** @returns {{ port: number, eventToken: string, url: string, pid: number }|null} */
export function readPanelLink() {
  try {
    const link = JSON.parse(fs.readFileSync(linkPath(), 'utf-8'));
    process.kill(link.pid, 0); // lança se o processo não existe mais
    return Number.isInteger(link.port) ? link : null;
  } catch {
    return null;
  }
}

export function clearPanelLink() {
  try {
    if (JSON.parse(fs.readFileSync(linkPath(), 'utf-8')).pid === process.pid) fs.rmSync(linkPath());
  } catch { /* já não existe */ }
}

let queue = Promise.resolve();

/**
 * Manda uma mensagem ao painel, se houver um aberto. Nunca lança nem atrasa a
 * voz: sem painel, não faz nada.
 * @param {{ de: 'voce'|'jarvis'|'saida', texto: string }} message
 */
export function notifyPanel(message) {
  const link = readPanelLink();
  if (!link) return queue;
  queue = queue.then(() => fetch(`http://127.0.0.1:${link.port}/interno/mensagem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jarvis-Token': link.eventToken },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(1000),
  })).catch(() => {});
  return queue;
}
