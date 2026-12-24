import { handleExtensionMessage } from './quarantine.js';

/**
 * Ponte com a extensão do Thunderbird (native messaging). O Thunderbird abre
 * este processo e troca mensagens por stdin/stdout: 4 bytes com o tamanho e o
 * JSON. Não abre porta de rede. Nada além do protocolo pode ir para o stdout.
 */
const MAX_MESSAGE = 4 * 1024 * 1024;
let buffer = Buffer.alloc(0);

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const size = buffer.readUInt32LE(0);
    if (size > MAX_MESSAGE) process.exit(1);
    if (buffer.length < 4 + size) return;
    const raw = buffer.subarray(4, 4 + size).toString('utf-8');
    buffer = buffer.subarray(4 + size);
    let answer;
    try {
      answer = handleExtensionMessage(JSON.parse(raw));
    } catch {
      answer = { ok: false };
    }
    const body = Buffer.from(JSON.stringify(answer), 'utf-8');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([head, body]));
  }
});
process.stdin.on('end', () => process.exit(0));
