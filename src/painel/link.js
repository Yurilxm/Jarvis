import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { codeStamp } from './version.js';

/**
 * Ligação entre a escuta (`jarvis voz --wake`) e o painel, que rodam em
 * processos separados. O painel publica onde está; a escuta manda as mensagens
 * por 127.0.0.1. A conversa nunca passa pelo disco.
 */
const linkPath = () => dataPath('painel.json');

/** @param {{ port: number, eventToken: string, url: string }} link */
export function writePanelLink(link) {
  fs.mkdirSync(path.dirname(linkPath()), { recursive: true });
  fs.writeFileSync(linkPath(), JSON.stringify({ ...link, pid: process.pid, versao: codeStamp() }), { encoding: 'utf-8', mode: 0o600 });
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

async function callPanel(route, body, timeoutMs = 1500) {
  const link = readPanelLink();
  if (!link) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${link.port}${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Token': link.eventToken }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Abre uma tela no painel, se houver uma janela dele aberta. @param {{ tela: 'comandos'|'projeto'|'readme', nome?: string }} what */
export const showInPanel = async (what) => Boolean((await callPanel('/interno/mostrar', what))?.visto);

/** "Sim" ou "não" falado para a pergunta aberta no painel. @returns {Promise<{ aceita: boolean, corrigida?: boolean }|null>} null se não há pergunta */
export const answerPanel = async (texto) => { const r = await callPanel('/interno/responder', { texto }); return r?.respondida ? { aceita: r.aceita, ...(r.corrigida ? { corrigida: true } : {}) } : null; };

/** Troca o contexto recente com o painel, que é o ponto em comum entre voz, painel e celular. @returns {Promise<{ contexto: object }|null>} null sem painel */
export const exchangeContext = (contexto, waitMs = 300) => callPanel('/interno/contexto', { contexto }, waitMs);

/** Quantas janelas do painel estão abertas. @returns {Promise<number|null>} null se não deu para saber */
export const panelWindows = async () => (await callPanel('/interno/janelas', {}))?.abertas ?? null;

/** Quantos celulares estão com o painel aberto agora. */
export const panelPhones = async () => (await callPanel('/interno/janelas', {}))?.celulares ?? 0;

/** Pede algo ao aplicativo do celular. @returns {Promise<string|null>} o que ele respondeu; null sem celular conectado */
export const askPhone = async (order) => (await callPanel('/interno/celular', order, 8000))?.fala ?? null;

/** Fecha a janela, não o painel: a escuta continua. @returns {Promise<boolean>} */
export async function closePanelWindow({ waitMs = 3000 } = {}) {
  if ((await callPanel('/interno/janelas', { fechar: true })) === null) return false;
  const limit = Date.now() + waitMs;
  while (Date.now() < limit) {
    if ((await panelWindows()) === 0) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** Código para um celular entrar. @returns {Promise<{ codigo: string, validoMs: number }|null>} null sem painel aberto */
export const pairPhone = () => callPanel('/interno/parear', {});

/** E-mail aberto agora no painel. @returns {Promise<number|null>} */
export const panelEmail = async () => (await callPanel('/interno/foco', {}))?.email ?? null;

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
