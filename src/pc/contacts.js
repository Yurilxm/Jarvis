import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';

/** "Minha mãe" → o nome salvo no WhatsApp. Aprendido quando a pessoa conta; fica só neste computador. */
const file = () => dataPath('contatos.json');
const read = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf-8')); } catch { return {}; } };
const SAME = new Map(Object.entries({ mamae: 'mae', mainha: 'mae', papai: 'pai', painho: 'pai', mano: 'irmao', mana: 'irma' }));
const SHOWN = { mae: 'mãe', irmao: 'irmão', irma: 'irmã', vo: 'vó', avo: 'avó' };
/** "Avó" e "avô" só diferem no acento: aqui ele fica, senão o recado iria para a pessoa errada. */
const GRAND = /^(?:(?:o |a )?(?:minha|meu) )?(?:vov|av|v)([óôÓÔ])$/iu;
export const nickKey = (s) => { const g = String(s).trim().normalize('NFC').match(GRAND)?.[1].toLowerCase(); if (g) return `av${g}`; const k = normalize(s).replace(/^(o |a )?(minha|meu) /, ''); return SAME.get(k) ?? k; };
const key = nickKey;
export const shownNick = (k) => SHOWN[k] ?? k;
/** Quem é da família raramente está salvo assim. */
export const FAMILY = /(?<!\p{L})(m[ãa]e|mam[ãa]e|mainha|pai|papai|painho|man[oa]|irm[ãa]o?|v[óo]|av[óôo]|tia|tio|prim[oa]|espos[oa]|marido|mulher|namorad[oa]|sogr[oa]|filh[oa]|chefe)(?!\p{L})/iu;

/** @returns {string|null} */
export const nickOf = (said) => { const all = read(); const k = key(said); return Object.hasOwn(all, k) ? String(all[k]) : null; };
export function rememberNick(nick, name) {
  if (key(nick) === normalize(name)) return;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ ...read(), [key(nick)]: name }), { encoding: 'utf-8', mode: 0o600 });
}

/** "Ivo, Y V O": o que foi soletrado é a grafia certa. */
const LETTER = { l: 'l', ele: 'l', n: 'n', ene: 'n', t: 't', te: 't', s: 's', esse: 's', r: 'r', erre: 'r', m: 'm', eme: 'm', p: 'p', pe: 'p', f: 'f', efe: 'f', c: 'c', ce: 'c', b: 'b', be: 'b', d: 'd', de: 'd', a: 'a', e: 'e', i: 'i', o: 'o', z: 'z' };
const SWAP = { y: /i/i, ph: /f/i, k: /c|qu/i, w: /v/i, th: /t(?!h)/i, z: /s/i };
const sameCase = (from, to) => (from === from.toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);
/** "Felipe com dois L's" é Fellipe; "Felipe com PH" é Phelipe. */
export const doubled = (text) => String(text)
  .replace(/(\p{L}{3,}),?\s+(?:se escreve |escrito |[ée] )?com\s+(?:dois|duas|2)\s+(\p{L}{1,4}?)(?:['’]?s)?(?!\p{L})/giu, (all, name, said) => { const l = LETTER[normalize(said)]; const at = l ? name.toLowerCase().indexOf(l, 1) : -1; return at < 0 || name.toLowerCase()[at + 1] === l ? (at < 0 ? all : name) : name.slice(0, at) + l + name.slice(at); })
  .replace(/(\p{Lu}\p{L}{2,}),?\s+(?:se escreve |escrito |[ée] )?com\s+(Y|PH|K|W|TH|Z)(?!\p{L})/gu, (all, name, l) => { const re = SWAP[l.toLowerCase()]; return re.test(name) ? name.replace(re, (x) => sameCase(x[0], l.toLowerCase())) : name.toLowerCase().includes(l.toLowerCase()) ? name : all; });

export const spelled = (text) => doubled(text).replace(/(?:\p{L}+[\s,]+(?:com |soletrando:? |[ée] )?)?(?<!\p{L})(\p{Lu}(?:[\s.-]+\p{Lu}){2,})(?!\p{L})\.?/gu, (_, l) => { const w = l.replace(/[^\p{L}]/gu, ''); return w[0] + w.slice(1).toLowerCase(); });

const PART = /[,;.]\s*(?=(?:e\s+)?(?:[oa]\s+)?(?:minha|meu)\s)|\s+e\s+(?=(?:[oa]\s+)?(?:minha|meu)\s)/iu;
const NAME = "(\\p{Lu}[\\p{L}'-]*(?:\\s+\\p{Lu}[\\p{L}'-]*){0,2})[.!]?$";
const LINK = new RegExp(`(?:(?<!\\p{L})(?:[ée]|est[áa]|t[áa]|chama|salv[oa]|como|contato|nome)\\s+(?:[oa]\\s+)?(?:contato\\s+)?)${NAME}`, 'u');
/** "Minha mãe é a Marisa, e meu pai está salvo como Carlos". @returns {[string, string][]|null} */
export function teachRequest(text) {
  const said = spelled(stripWakeWord(String(text)).trim());
  if (/\?\s*$/.test(said) || /\b(mand|envi|lig|escrev|avis|respond|abr|agend)\w*/.test(normalize(said))) return null;
  const pairs = said.split(PART).map((part) => {
    const who = part.match(FAMILY)?.[1];
    if (!who || !/(?<!\p{L})(minha|meu|quando eu)(?!\p{L})/iu.test(part)) return null;
    const name = part.slice(part.indexOf(who) + who.length).match(LINK)?.[1];
    return name ? [key(who), name] : null;
  });
  return pairs.length && pairs.every(Boolean) ? pairs : null;
}
