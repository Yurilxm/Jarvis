import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataPath } from '../config/paths.js';
import { normalize } from '../voice/intentMatcher.js';

/** Lembretes e timers. Quem avisa é o painel, que fica ligado em segundo plano. */
const file = () => dataPath('lembretes.json');
const WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60 };
const NUM = `(\\d{1,3}|${Object.keys(WORDS).join('|')})`;
const num = (s) => WORDS[s] ?? Number(s);
const UNIT = { segundo: 1e3, minuto: 6e4, hora: 36e5, dia: 864e5 };
const MAX_MS = 366 * 864e5;

export function listReminders() {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    return Array.isArray(list) ? list.sort((a, b) => a.em - b.em) : [];
  } catch {
    return [];
  }
}
const save = (list) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(list), { encoding: 'utf-8', mode: 0o600 }); };

function when(t, now) {
  if (/\bmeia hora\b/.test(t) && !/\be meia hora\b/.test(t)) return now + 30 * 6e4;
  const rel = t.match(new RegExp(`\\b(?:em|daqui a?|de|por|daqui) ${NUM} (segundo|minuto|hora|dia)s?( e meia)?\\b`));
  if (rel) return now + num(rel[1]) * UNIT[rel[2]] + (rel[3] ? UNIT[rel[2]] / 2 : 0);
  const clock = t.match(new RegExp(`\\b(?:as|a|para as|pras) ${NUM}(?:(?::| ?h ?)(\\d{2})| horas?| e (meia|${Object.keys(WORDS).join('|')}|\\d{1,2}))?(?: da (manha|tarde|noite))?\\b`));
  if (!clock) return /\bmeio dia\b/.test(t) ? at(now, 12, 0, t) : null;
  let hour = num(clock[1]);
  const minute = clock[2] ? Number(clock[2]) : clock[3] === 'meia' ? 30 : clock[3] ? num(clock[3]) : 0;
  if (hour > 23 || minute > 59) return null;
  if (/tarde|noite/.test(clock[4] ?? '') && hour < 12) hour += 12;
  return at(now, hour, minute, t, !clock[4]);
}
function at(now, hour, minute, t, guess = false) {
  const d = new Date(now);
  if (/\bamanha\b/.test(t)) d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  // "Às 3", dito às 14h, é 15h
  if (guess && d <= now && hour < 12 && !/\bamanha\b/.test(t)) d.setHours(hour + 12);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** @returns {{ acao: 'criar'|'listar'|'cancelar'|'quando', em?: number, texto?: string }|null} */
export function reminderRequest(text, now = Date.now()) {
  const t = normalize(text);
  const noun = /\b(lembretes?|timers?|temporizador|cronometro|alarmes?|despertador)\b/;
  if (noun.test(t) && /\b(cancel\w+|apag\w+|tir\w+|exclu\w+|remov\w+|deslig\w+)\b/.test(t)) return { acao: 'cancelar' };
  if (noun.test(t) && /\b(quais|qual|list\w+|meus|tem algum|tenho|quanto falta|mostr\w+)\b/.test(t) && when(t, now) === null) return { acao: 'listar' };
  const verb = /\b(me (lembr\w+|avis\w+|acord\w+)|lembr\w+ (me|de)|lembrar)\b/;
  if (!verb.test(t) && !(noun.test(t) && /\b(coloc\w+|bot\w+|cri\w+|marc\w+|poe|faz|inici\w+|program\w+|lig\w+|de|para)\b/.test(t))) return null;
  const em = when(t, now);
  const said = String(text).replace(/[.!?]+$/, '');
  // O que lembrar: depois do "de/que/para", sem a parte da hora
  const what = said.replace(/(?<!\p{L})(?:amanh[ãa]|hoje)(?!\p{L})/giu, (w, i, s) => (/\bda\s+$/i.test(s.slice(0, i)) ? w : ' ')).replace(new RegExp(`(?:\\b(?:em|daqui a?|por|de)\\s+)(?:\\d{1,3}|\\p{L}+)\\s+(?:segundo|minuto|hora|dia)s?(?:\\s+e meia)?`, 'giu'), ' ')
    .replace(/(?:^|\s)(?:daqui a |em )?meia hora(?=\s|$)/gi, ' ').replace(/(?:^|\s)(?:para )?(?:[àa]s|pras)\s+(?:\d{1,2}|\p{L}+)(?:(?::| ?h ?)\d{2}| horas?| e \p{L}+)?(?:\s+da (?:manh[ãa]|tarde|noite))?/giu, ' ')
    .match(/\b(?:lembr\p{L}*|avis\p{L}*|lembrete|alarme|timer)\b\s*(?:me\s+)?(?:de|que|para|pra|por)?\s*(.*)$/iu)?.[1]?.replace(/\s+/g, ' ').replace(/^(?:de|que|para|pra|eu)\s+/i, '').trim();
  if (em === null) return { acao: 'quando' };
  return em - now > MAX_MS ? null : { acao: 'criar', em, ...(what && what.length > 2 ? { texto: what.slice(0, 200) } : {}) };
}

const time = (ms, now) => {
  const d = new Date(ms);
  const hour = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? `às ${hour}` : `${d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}, às ${hour}`;
};

export function runReminder(r, now = Date.now()) {
  const list = listReminders();
  if (r.acao === 'quando') return 'Quando? Diga, por exemplo: me lembra em 10 minutos de tirar o bolo.';
  if (r.acao === 'criar') {
    save([...list, { id: randomBytes(4).toString('hex'), em: r.em, texto: r.texto ?? '' }]);
    const secs = Math.round((r.em - now) / 1000);
    return `Certo, aviso ${secs < 60 ? `em ${secs} segundos` : time(r.em, now)}${r.texto ? `: ${r.texto}` : ''}.`;
  }
  if (!list.length) return 'Você não tem lembretes.';
  if (r.acao === 'cancelar') { save([]); return list.length === 1 ? 'Cancelei o lembrete.' : `Cancelei os ${list.length} lembretes.`; }
  return `Você tem ${list.length} ${list.length === 1 ? 'lembrete' : 'lembretes'}: ${list.slice(0, 5).map((x) => `${time(x.em, now)}${x.texto ? `, ${x.texto}` : ''}`).join('; ')}.`;
}

/** Tira da lista os que venceram. @returns {string[]} o que dizer */
export function dueReminders(now = Date.now()) {
  const list = listReminders();
  const due = list.filter((x) => x.em <= now);
  if (due.length) save(list.filter((x) => x.em > now));
  return due.map((x) => `${x.texto ? `Lembrete: ${x.texto}` : 'Acabou o tempo'}.${now - x.em > 10 * 6e4 ? ` Era ${time(x.em, now)}.` : ''}`);
}
