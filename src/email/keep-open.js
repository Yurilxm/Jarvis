import fs from 'node:fs';
import { dataPath } from '../config/paths.js';
import { openThunderbird, thunderbirdRunning } from './extension-status.js';
import { listProfiles, thunderbirdRoot } from './thunderbird.js';

/**
 * Mantém o Thunderbird aberto em segundo plano enquanto o painel existe: é ele
 * que baixa os e-mails e move os que a pessoa aprova. Fechado por voz, fica
 * fechado até o painel abrir de novo.
 */
const mark = () => dataPath('thunderbird-fechado.json');
export function noteClosed(now = Date.now()) {
  try { fs.writeFileSync(mark(), JSON.stringify({ em: now })); } catch { /* sem disco, ele só reabre */ }
}
const closedAt = () => { try { return JSON.parse(fs.readFileSync(mark(), 'utf-8')).em; } catch { return 0; } };

/** @returns {() => boolean} confere uma vez; true se precisou abrir */
export function createMailKeeper({ running = thunderbirdRunning, open = openThunderbird, account = () => listProfiles(thunderbirdRoot()).length > 0, since = Date.now() } = {}) {
  return () => {
    if (closedAt() > since || !account() || running()) return false;
    return open();
  };
}
