import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { calendarLinks, calendarUids, hasCalendar, readEvents } from './calendar-read.js';

/**
 * Avisa dos compromissos: 30 e 5 minutos antes, os do dia inteiro às 8h, e
 * quando aparece um novo na agenda. O arquivo guarda só resumos (hash) do que
 * já foi avisado e os compromissos que o próprio Jarvis criou há pouco, porque
 * o Google demora a colocá-los no endereço de leitura.
 */
const file = () => dataPath('agenda-avisos.json');
const MIN = 6e4;
const DAY = 864e5;
const BEFORE = [30, 5];
const MORNING = 8;

const read = () => { try { const s = JSON.parse(fs.readFileSync(file(), 'utf-8')); return { criados: [], avisados: {}, apagados: {}, horas: {}, ...s }; } catch { return { criados: [], avisados: {}, apagados: {}, horas: {} }; } };
const save = (s) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(s), { encoding: 'utf-8', mode: 0o600 }); };
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const same = (a, b) => a.titulo === b.titulo && a.inicio === b.inicio;

const idOf = (e) => hash(`${e.titulo}|${e.inicio}`);

/** O Jarvis acabou de salvar este. */
export function rememberEvent({ titulo, inicio, diaTodo }, now = Date.now()) {
  const s = read();
  const { [idOf({ titulo, inicio })]: _voltou, ...apagados } = s.apagados;
  save({ ...s, apagados, criados: [...s.criados, { titulo, inicio, diaTodo, em: now }] });
}
/** Acabou de apagar: o endereço de leitura do Google ainda o mostra por horas. */
export function forgetEvent(e) {
  const s = read();
  save({ ...s, apagados: { ...s.apagados, [idOf(e)]: e.inicio }, criados: s.criados.filter((c) => !same(c, e)) });
}
/** "Me avisa às 6": no lugar das 8h nos de dia inteiro; nos outros, um aviso a mais. */
export function setNotice(e, at) {
  const s = read();
  save({ ...s, horas: { ...s.horas, [idOf(e)]: at } });
}

/** Os da agenda mais os recém-criados que ela ainda não mostra. */
export function withOwn(list, from, to, now = Date.now()) {
  const linked = hasCalendar();
  const { criados, apagados } = read();
  list = list.filter((e) => !apagados[idOf(e)]);
  const own = criados.filter((c) => c.inicio >= from && c.inicio < to && (!linked || now - c.em < DAY) && !list.some((e) => same(e, c)));
  return [...list, ...own.map((c) => ({ titulo: c.titulo, inicio: c.inicio, fim: c.inicio + (c.diaTodo ? DAY : 36e5), diaTodo: c.diaTodo, local: '' }))];
}

const hour = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const day = (ms, now) => (new Date(ms).toDateString() === new Date(now).toDateString() ? 'hoje' : new Date(ms).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));

const young = (o, now) => Object.fromEntries(Object.entries(o).filter(([, at]) => at > now - 2 * DAY));

/** @returns {Promise<{ titulo: string, texto: string }[]>} o que avisar agora */
export async function dueEvents({ now = Date.now(), events = (a, b) => readEvents(a, b, { maxAge: 10 * MIN }), uids = calendarUids } = {}) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const s = read();
  if (!hasCalendar() && !s.criados.length) return [];
  const list = withOwn((await events(midnight, now + 90 * DAY)) ?? [], midnight, now + 90 * DAY, now);
  const out = [];
  const done = { ...s.avisados };
  for (const e of list) {
    const left = e.inicio - now;
    const chosen = s.horas[idOf(e)];
    const key = (mark) => hash(`${e.titulo}|${e.inicio}|${mark}`);
    if (e.diaTodo) {
      if (e.inicio <= now && e.inicio >= midnight && (chosen ? now >= chosen : new Date(now).getHours() >= MORNING) && !done[key('dia')]) { done[key('dia')] = e.inicio; out.push({ titulo: 'Agenda de hoje', texto: `${e.titulo}.` }); }
      continue;
    }
    if (left <= -MIN) continue;
    if (chosen && now >= chosen && !done[key(chosen)]) {
      done[key(chosen)] = e.inicio;
      out.push({ titulo: 'Compromisso', texto: `${e.titulo}, ${day(e.inicio, now)}, às ${hour(e.inicio)}.` });
      continue;
    }
    const mark = BEFORE.filter((m) => left <= m * MIN).at(-1);
    if (!mark || done[key(mark)]) continue;
    for (const m of BEFORE) if (left <= m * MIN) done[key(m)] = e.inicio;
    const minutes = Math.max(0, Math.round(left / MIN));
    out.push({ titulo: 'Compromisso', texto: `${e.titulo}, ${minutes ? `em ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}` : 'agora'}, às ${hour(e.inicio)}${e.local ? `, em ${e.local}` : ''}.` });
  }
  // Novos na agenda: a primeira leitura só anota os que já existem
  const now_ = (await uids()) ?? null;
  const contas = hash(calendarLinks().join('|')); // ligou outra conta: os dela não são novos
  let vistos = s.contas === contas ? s.vistos : undefined;
  if (now_) {
    if (vistos) {
      const known = new Set(vistos);
      for (const e of list) {
        if (e.uid && e.inicio > now && !known.has(hash(e.uid)) && !s.criados.some((c) => same(c, e))) {
          known.add(hash(e.uid)); // um que se repete avisa uma vez
          out.push({ titulo: 'Novo na sua agenda', texto: `${e.titulo}, ${day(e.inicio, now)}${e.diaTodo ? '' : `, às ${hour(e.inicio)}`}.` });
        }
      }
    }
    vistos = now_.map(hash);
  }
  const next = { criados: s.criados.filter((c) => c.inicio > now - DAY), avisados: Object.fromEntries(Object.entries(done).filter(([, at]) => at > now - 2 * DAY)), apagados: young(s.apagados, now), horas: young(s.horas, now), ...(vistos ? { vistos, contas } : {}) };
  if (JSON.stringify(next) !== JSON.stringify(s)) save(next);
  return out;
}
