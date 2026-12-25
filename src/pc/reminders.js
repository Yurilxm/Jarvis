import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataPath } from '../config/paths.js';
import { normalize } from '../voice/intentMatcher.js';
import { dateOf, without } from './dates.js';

/** Lembretes e timers. Quem avisa é o painel, que fica ligado em segundo plano. */
const file = () => dataPath('lembretes.json');
const WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60 };
const NUM = `(\\d{1,3}|${Object.keys(WORDS).join('|')})`;
const num = (s) => WORDS[s] ?? Number(s);
/** Minutos falados: "onze", "vinte e cinco", "meia". */
export const MINUTE = `(?:(?:vinte|trinta|quarenta|cinquenta) e (?:um|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove)|meia|\\d{1,2}|${Object.keys(WORDS).filter((w) => WORDS[w] < 60).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\d])`;
const minutes = (s) => (s === 'meia' ? 30 : s.split(' e ').reduce((n, w) => n + num(w), 0));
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

/** "Me avisa 6 horas da manhã", "o aviso de seis horas da manhã" → "às 6 da manhã". */
export const spokenHour = (said) => String(said).replace(/(?<!\p{L})(?:(?:de|umas|para as|pras|[àa]s|[àa]|l[áa] pelas)\s+)?(\d{1,2}|\p{L}+)\s+horas?(\s+e\s+(?:meia|\d{1,2}|\p{L}+))?\s+(da\s+(?:manh[ãa]|tarde|noite))(?!\p{L})/giu, (all, h, half, part) => (/^\d+$/.test(h) || WORDS[normalize(h)] ? `às ${h}${half ?? ' horas'} ${part}` : all));

/** "Às 15h30", "às nove da manhã". @returns {{ hora: number, minuto: number, vago: boolean }|null} */
export function timeOf(t) {
  const clock = t.match(new RegExp(`\\b(?:as|a|para as|pras) ${NUM}(?:(?::| ?h ?)(\\d{2})| ?h\\b| horas?| e (meia|${Object.keys(WORDS).join('|')}|\\d{1,2}))?(?: da (manha|tarde|noite))?\\b`));
  if (!clock) {
    const named = t.match(new RegExp(`\\b(meia[- ]noite|meio[- ]dia)\\b(?: e (${MINUTE}))?`, 'u'));
    const minuto = named?.[2] ? minutes(named[2]) : 0;
    return named && minuto < 60 ? { hora: named[1].startsWith('meia') ? 0 : 12, minuto, vago: false } : null;
  }
  let hora = num(clock[1]);
  const minuto = clock[2] ? Number(clock[2]) : clock[3] === 'meia' ? 30 : clock[3] ? num(clock[3]) : 0;
  if (hora > 23 || minuto > 59) return null;
  if (/tarde|noite/.test(clock[4] ?? '') && hora < 12) hora += 12;
  return { hora, minuto, vago: !clock[4] };
}

const MORNING = 9; // "me lembra dia 25", sem hora

export function when(t, now) {
  if (/\bmeia hora\b/.test(t) && !/\be meia hora\b/.test(t)) return now + 30 * 6e4;
  const rel = t.match(new RegExp(`\\b(?:em|daqui a?|de|por|daqui) ${NUM} (segundo|minuto|hora|dia)s?( e meia)?\\b`));
  if (rel) return now + num(rel[1]) * UNIT[rel[2]] + (rel[3] ? UNIT[rel[2]] / 2 : 0);
  const time = timeOf(t);
  const day = dateOf(t, now)?.data;
  if (day && day.toDateString() !== new Date(now).toDateString()) return day.setHours(time?.hora ?? MORNING, time?.minuto ?? 0);
  // "Dia 25" dito no próprio dia 25: às 9h ou, se já passou, daqui a uma hora
  if (day && !time) {
    const morning = new Date(now).setHours(MORNING, 0, 0, 0);
    return morning > now ? morning : now + UNIT.hora;
  }
  return time && at(now, time.hora, time.minuto, time.vago);
}
function at(now, hour, minute, guess) {
  const d = new Date(now);
  d.setHours(hour, minute, 0, 0);
  // "Às 3", dito às 14h, é 15h
  if (guess && d <= now && hour < 12) d.setHours(hour + 12);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** @returns {{ acao: 'criar'|'listar'|'cancelar'|'quando', em?: number, texto?: string }|null} */
export function reminderRequest(text, now = Date.now()) {
  text = spokenHour(text);
  const t = normalize(text);
  const noun = /\b(lembretes?|timers?|temporizador|cronometro|alarmes?|despertador)\b/;
  if (noun.test(t) && /\b(cancel\w+|apag\w+|tir\w+|exclu\w+|remov\w+|deslig\w+)\b/.test(t)) return { acao: 'cancelar' };
  if (noun.test(t) && /\b(quais|qual|list\w+|meus|tem algum|tenho|quanto falta|mostr\w+)\b/.test(t) && when(t, now) === null) return { acao: 'listar' };
  const verb = /\b(me (lembr\w+|avis\w+|acord\w+)|lembr\w+ (me|de)|lembrar)\b/;
  if (!verb.test(t) && !(noun.test(t) && /\b(coloc\w+|bot\w+|cri\w+|marc\w+|poe|faz|inici\w+|program\w+|lig\w+|de|para)\b/.test(t))) return null;
  const em = when(t, now);
  const day = dateOf(t, now);
  const plain = String(text).replace(/[.!?]+$/, '');
  const said = day && !/^(hoje|amanha)$/.test(day.trecho) ? without(plain, day.trecho) : plain;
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
