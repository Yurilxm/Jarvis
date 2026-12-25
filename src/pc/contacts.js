import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { normalize } from '../voice/intentMatcher.js';

/** "Minha mãe" → o nome salvo no WhatsApp. Aprendido quando a pessoa conta; fica só neste computador. */
const file = () => dataPath('contatos.json');
const read = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf-8')); } catch { return {}; } };
const key = (s) => normalize(s).replace(/^(minha|meu) /, '');

/** @returns {string|null} */
export const nickOf = (said) => { const all = read(); return Object.hasOwn(all, key(said)) ? String(all[key(said)]) : null; };
export function rememberNick(nick, name) {
  if (key(nick) === normalize(name)) return;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ ...read(), [key(nick)]: name }), { encoding: 'utf-8', mode: 0o600 });
}
