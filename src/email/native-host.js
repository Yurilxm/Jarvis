import fs from 'node:fs';
import { dataPath } from '../config/paths.js';
import { handleExtensionMessage, pendingOrder } from './quarantine.js';

/**
 * Ponte com a extensão do Thunderbird (native messaging). O Thunderbird abre
 * este processo e troca mensagens por stdin/stdout: 4 bytes com o tamanho e o
 * JSON. Não abre porta de rede. Nada além do protocolo pode ir para o stdout.
 */
const MAX_MESSAGE = 4 * 1024 * 1024;
const WATCH_MS = 500;
let buffer = Buffer.alloc(0);
let sent = null; // a última ordem entregue
let watching = null;

function send(answer) {
  const body = Buffer.from(JSON.stringify(answer), 'utf-8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]));
}

/** Com a ligação permanente, a ordem é entregue assim que é aprovada. */
function watch() {
  let seen = 0;
  watching ??= setInterval(() => {
    try {
      const changed = fs.statSync(dataPath('quarentena')).mtimeMs;
      if (changed === seen) return;
      seen = changed;
      const order = pendingOrder();
      if (order && order.id !== sent) reply({ tipo: 'ligar' });
    } catch { /* pasta sendo criada: tenta na próxima */ }
  }, WATCH_MS);
}

function reply(message) {
  let answer;
  try {
    answer = handleExtensionMessage(message);
  } catch {
    answer = { ok: false };
  }
  if (answer.ordem) sent = answer.ordem.id;
  send(answer);
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const size = buffer.readUInt32LE(0);
    if (size > MAX_MESSAGE) process.exit(1);
    if (buffer.length < 4 + size) return;
    const raw = buffer.subarray(4, 4 + size).toString('utf-8');
    buffer = buffer.subarray(4 + size);
    let message = null;
    try { message = JSON.parse(raw); } catch { /* responde ok: false */ }
    reply(message);
    if (message?.tipo === 'ligar') watch();
  }
});
process.stdin.on('end', () => process.exit(0));
