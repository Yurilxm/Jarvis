import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/**
 * Pedido ao agente já aceito por voz ou no painel. Vai por arquivo, para o
 * texto nunca passar pela linha de comando. Vale uma vez e por pouco tempo.
 */
const TTL_MS = 10 * 60 * 1000;
const ID = /^[0-9a-f]{16}$/;
const dir = () => dataPath('agente', 'pedidos');

/** @param {{ projeto: string, objetivo: string, dados?: string, tipo?: string }} request @returns {string} id */
export function saveRequest(request, now = Date.now()) {
  const id = randomBytes(8).toString('hex');
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), `${id}.json`), JSON.stringify({ ...request, em: now }), { encoding: 'utf-8', mode: 0o600 });
  return id;
}

/** Lê e apaga. @returns {{ projeto: string, objetivo: string, dados?: string, tipo?: string }} */
export function takeRequest(id, now = Date.now()) {
  if (!ID.test(id)) throw new Error('Pedido inválido.');
  const file = path.join(dir(), `${id}.json`);
  let request;
  try {
    request = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    throw new Error('Esse pedido já foi usado. Peça de novo ao Jarvis.');
  }
  fs.rmSync(file, { force: true });
  if (now - request.em > TTL_MS) throw new Error('Esse pedido venceu. Peça de novo ao Jarvis.');
  return request;
}
