import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../', import.meta.url));

/**
 * Marca da versão do código em disco. A página é lida do disco a cada pedido,
 * mas o servidor fica na memória: sem esta conferência, um painel aberto antes
 * de uma atualização mostra a tela nova com respostas antigas.
 */
export function codeStamp(dir = SRC) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) newest = Math.max(newest, fs.statSync(path.join(entry.parentPath ?? entry.path, entry.name)).mtimeMs);
  }
  return Math.round(newest);
}
