import fs from 'node:fs';
import path from 'node:path';
import ICAL from 'ical.js';
import { dataPath } from '../config/paths.js';
import { readClipboard } from '../transcribe/clipboard.js';
import { listReminders } from './reminders.js';
import { setSubject } from './subject.js';

/**
 * Lê o Google Agenda pelo "endereço secreto em formato iCal". Quem tem esse
 * endereço lê a agenda: ele fica só em ~/.jarvis-dev/agenda.json, nunca em log,
 * argumento de comando ou mensagem. Os compromissos ficam na memória por
 * poucos minutos e não vão para a IA. Pode haver mais de uma agenda: cada conta do
 * Google tem o seu endereço, e um compromisso só aparece no da conta em que foi criado.
 */
const file = () => dataPath('agenda.json');
const TTL_MS = 3 * 60 * 1000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REPEATS = 20000;

const SECRET = /^https:\/\/calendar\.google\.com\/calendar\/ical\/[^\s/?#]+\/private-[\w-]+\/basic\.ics$/;
/** @returns {string[]} um endereço por conta. O arquivo antigo tinha um só, em `url`. */
export function calendarLinks() {
  try {
    const { url, urls } = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    return [...new Set([url, ...(Array.isArray(urls) ? urls : [])])].filter((u) => typeof u === 'string' && SECRET.test(u));
  } catch {
    return [];
  }
}
export const hasCalendar = () => calendarLinks().length > 0;

const cache = new Map(); // endereço → { at, text }
export const forgetCalendar = () => cache.clear();

const REPEATS = Symbol('repete');
/** Compromisso que se repete: apagar um só é com a pessoa. */
export const repeats = (e) => Boolean(e[REPEATS] || e.repete); // a marca não atravessa para o outro processo; `repete` sim

async function download(url, get) {
  let res;
  try { res = await get(url, { redirect: 'error', signal: AbortSignal.timeout(15000) }); } catch { throw new Error('Não consegui falar com o Google Agenda. Confira a internet.'); }
  if (res.status === 404 || res.status === 403) throw new Error('O Google não aceita mais o endereço da sua agenda. Copie o novo e diga: liga a minha agenda.');
  if (!res.ok) throw new Error('O Google Agenda não respondeu direito agora. Tente de novo em instantes.');
  const text = await res.text();
  if (text.length > MAX_BYTES || !text.startsWith('BEGIN:VCALENDAR')) throw new Error('A resposta do Google não é uma agenda.');
  return text;
}

/** Confere o endereço copiado e só guarda se ele abrir mesmo a agenda. O de outra conta se junta aos que já existem. */
export async function connectCalendar({ clipboard = readClipboard, get = fetch, url } = {}) {
  const link = (url ?? String(await clipboard().catch(() => ''))).trim();
  if (!SECRET.test(link)) return false;
  await download(link, get);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ urls: [...new Set([...calendarLinks(), link])] }), { encoding: 'utf-8', mode: 0o600 });
  forgetCalendar();
  return true;
}
export function disconnectCalendar() {
  const had = hasCalendar();
  fs.rmSync(file(), { force: true });
  forgetCalendar();
  return had;
}

/**
 * Compromissos entre dois instantes, com os que se repetem.
 * @returns {{ titulo: string, inicio: number, fim: number, diaTodo: boolean, local: string }[]}
 */
export function eventsBetween(ics, from, to) {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);
  const masters = [];
  const moved = new Map(); // uid → ocorrências alteradas à mão
  for (const part of root.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(part);
    if (event.isRecurrenceException()) moved.set(event.uid, [...(moved.get(event.uid) ?? []), event]);
    else masters.push(event);
  }
  const out = [];
  const add = (event, start, end, again = false) => {
    const inicio = start.toJSDate().getTime();
    const fim = Math.max(end?.toJSDate().getTime() ?? inicio, inicio + 1);
    if (inicio >= to || fim <= from || event.component.getFirstPropertyValue('status') === 'CANCELLED') return;
    out.push({ uid: String(event.uid ?? ''), titulo: String(event.summary || 'Compromisso sem título').replace(/\s+/g, ' ').slice(0, 120), inicio, fim, diaTodo: start.isDate, local: String(event.location || '').replace(/\s+/g, ' ').slice(0, 80) });
    if (again) Object.defineProperty(out.at(-1), REPEATS, { value: true });
  };
  for (const event of masters) {
    try {
      const changes = moved.get(event.uid) ?? [];
      moved.delete(event.uid);
      if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
      for (const change of changes) event.relateException(change);
      const steps = event.iterator();
      for (let i = 0, next; i < MAX_REPEATS && (next = steps.next()); i++) {
        const { item, startDate, endDate } = event.getOccurrenceDetails(next);
        if (next.toJSDate().getTime() >= to + 31 * 864e5) break; // folga: uma ocorrência adiantada à mão
        add(item, startDate, endDate, true);
      }
    } catch { /* um evento estragado não esconde os outros */ }
  }
  for (const event of [...moved.values()].flat()) add(event, event.startDate, event.endDate);
  return out.sort((a, b) => Number(b.diaTodo) - Number(a.diaTodo) || a.inicio - b.inicio);
}

/** Identificadores de todos os compromissos, para perceber os novos. Usa a cópia que readEvents baixou. */
export async function calendarUids() {
  const links = calendarLinks();
  if (!links.length || links.some((u) => !cache.has(u))) return null; // faltando uma, as dela pareceriam novas depois
  return [...new Set(links.flatMap((u) => [...cache.get(u).text.replace(/\r?\n[ \t]/g, '').matchAll(/^UID:(.+)$/gm)].map((m) => m[1].trim())))];
}

export async function readEvents(from, to, { get = fetch, now = Date.now, maxAge = TTL_MS } = {}) {
  const links = calendarLinks();
  if (!links.length) return null;
  const failed = [];
  await Promise.all(links.map(async (url) => {
    if (cache.has(url) && now() - cache.get(url).at <= maxAge) return;
    try { cache.set(url, { at: now(), text: await download(url, get) }); } catch (err) { failed.push(err); }
  }));
  if (failed.length === links.length) throw failed[0];
  // Uma que falhou não esconde as outras: vale a última cópia dela, e quem mostra avisa (`falhou`)
  const seen = new Set();
  const list = links.filter((u) => cache.has(u)).flatMap((u) => eventsBetween(cache.get(u).text, from, to))
    .filter((e) => { const k = `${e.titulo}|${e.inicio}`; return !seen.has(k) && seen.add(k); })
    .sort((a, b) => Number(b.diaTodo) - Number(a.diaTodo) || a.inicio - b.inicio);
  if (failed.length) Object.defineProperty(list, 'falhou', { value: failed[0].message });
  return list;
}

const hour = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const MAX_SPOKEN = 8;
export const HOW_TO = 'Para eu ler a sua agenda, falta ligar uma vez só. No Google Agenda pelo computador: Configurações, clique no nome da sua agenda, desça até Endereço secreto no formato iCal e copie. Depois diga: liga a minha agenda. Se você usa mais de uma conta do Google, repita em cada uma. Esse endereço dá acesso à sua agenda, então não mande para ninguém.';

/** @param {{ de: number, ate: number, quando: string, proximo?: boolean }} r @returns {Promise<string>} */
export async function tellAgenda(r, { events = readEvents, reminders = listReminders, now = Date.now() } = {}) {
  const found = await events(r.de, r.ate);
  if (!found) return HOW_TO;
  const { withOwn } = await import('./calendar-watch.js');
  const list = withOwn(found, r.de, r.ate, now).sort((a, b) => Number(b.diaTodo) - Number(a.diaTodo) || a.inicio - b.inicio);
  const several = r.ate - r.de > 26 * 36e5;
  const day = (ms) => (several ? `${new Date(ms).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric' })}, ` : '');
  setSubject('agenda', list.length === 1 ? (repeats(list[0]) ? { ...list[0], repete: true } : list[0]) : undefined, now);
  if (r.proximo) {
    const next = list.filter((e) => !e.diaTodo && e.inicio > now).sort((a, b) => a.inicio - b.inicio)[0];
    return next ? `Seu próximo compromisso é ${next.titulo}, ${new Date(next.inicio).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}, às ${hour(next.inicio)}.` : 'Não achei nenhum compromisso com horário nos próximos trinta dias.';
  }
  const notes = reminders().filter((x) => x.em >= r.de && x.em < r.ate).map((x) => ({ titulo: x.texto || 'lembrete sem texto', inicio: x.em }));
  const ordered = several ? [...list].sort((a, b) => a.inicio - b.inicio) : list;
  const say = (e) => `${day(Math.max(e.inicio, r.de))}${e.diaTodo ? 'dia todo' : `às ${hour(e.inicio)}`}, ${e.titulo}`;
  const events_ = ordered.length ? `${r.quando} você tem ${ordered.length === 1 ? 'um compromisso' : `${ordered.length} compromissos`}: ${ordered.slice(0, MAX_SPOKEN).map(say).join('; ')}${ordered.length > MAX_SPOKEN ? `; e mais ${ordered.length - MAX_SPOKEN}` : ''}.` : `${r.quando} não há nada na sua agenda.`;
  return `${events_}${found.falhou ? ` Uma das suas agendas falhou, então pode faltar algo. ${found.falhou}` : ''}${notes.length ? ` E ${notes.length === 1 ? 'um lembrete meu' : `${notes.length} lembretes meus`}: ${notes.slice(0, 4).map((x) => `${day(x.inicio)}às ${hour(x.inicio)}, ${x.titulo}`).join('; ')}.` : ''}`;
}
