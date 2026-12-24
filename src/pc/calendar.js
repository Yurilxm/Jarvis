import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { dateOf, without } from './dates.js';
import { timeOf } from './reminders.js';
import { openWeb } from './web.js';

/**
 * Compromissos no Google Agenda. O Jarvis não tem a senha: ele abre a página
 * já preenchida e quem salva é a pessoa.
 */
const PLACE = /\b(calendario|agenda)\b/;
const CREATE = /\b(acrescent\w+|adicion\w+|coloc\w+|bot[ae]\w*|marc\w+|cri[ae]\w*|agend(a|ar|e)|po[er]\w*|anot\w+|inclu\w+|registr\w+)\b/;
const EVENT = /\b(reuniao|consulta|compromisso|evento|encontro|entrevista|aniversario|prova|dentista|medico|viagem)\b/;
const HOME = 'https://calendar.google.com/calendar/r';

/** @returns {{ acao: 'agendar'|'agendar-falta'|'agenda', titulo?: string, inicio?: number, diaTodo?: boolean }|null} */
export function calendarRequest(text, now = Date.now()) {
  const said = stripWakeWord(String(text));
  const t = normalize(said);
  if (/\bnao (quero|precisa|marca|agenda|coloca)\b/.test(t) || /\b(projetos?|codigo|jira|celular|telefone|emails?|app|aplicativo|maia|telefonica)\b/.test(t)) return null;
  // "Agenda uma reunião", "marca uma consulta": o verbo já diz onde
  const schedules = /^(?:\w+ ){0,5}(agend(a|ar|e)|marc(a|ar|que)) (um|uma|o|a|minha|meu) /.test(t) && EVENT.test(t);
  if (!PLACE.test(t) && !schedules) return null;
  const verb = t.replace(/\b(n?[oa]|minha|sua|meu|seu|para a) agenda\b/g, ' ');
  if (!CREATE.test(verb)) return /\b(abr\w+|mostr\w+|entr\w+|ver|ve|olh\w+|acess\w+|tenho|tem)\b/.test(t) && (/\b(google|abr\w+|mostr\w+|entr\w+|acess\w+)\b/.test(t) || /\bcalendario\b/.test(t)) ? { acao: 'agenda' } : null;

  const day = dateOf(t, now);
  const hour = timeOf(t);
  let title = day ? without(said, day.trecho) : said;
  title = title
    .replace(/(?:^|\s)(?:para )?(?:[àa]s|pras|a partir das)\s+(?:\d{1,2}|\p{L}+)(?:(?::| ?h ?)\d{2}|h| horas?| e \p{L}+)?(?:\s+da (?:manh[ãa]|tarde|noite))?/giu, ' ')
    .replace(/(?:^|\s)(?:l[áa] |ali |a[íi] )?(?:(?:n|d)?[oa]|para [oa]|pr[oa]|em)?\s*(?:meu |minha |seu |sua )?(?:calend[áa]rio|google agenda)(?: do google)?/giu, ' ')
    .replace(/(?:^|\s)(?:l[áa] |ali |a[íi] )?(?:n[oa]|para a|pra)\s+(?:minha |sua )?agenda(?: do google)?/giu, ' ')
    .replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  title = title.match(/(?<!\p{L})(?:acrescent|adicion|coloc|bot|marc|cri|agend|p[õo]e|anot|inclu|registr)\p{L}*\s+(.*)$/iu)?.[1] ?? title;
  for (let before = ''; before !== title;) {
    before = title;
    title = title.replace(/^[\s,:;.-]+/, '').replace(/^(?:um|uma|o|a|os|as|l[áa]|a[íi]|pra mim|para mim|lembrete|evento|compromisso|anota[çc][ãa]o|que|de|do|da|para|pra|[ée]|vai ser|ser[áa]|dizendo|chamad[oa]|com o nome)(?=[\s,:]|$)\s*/iu, '')
      .replace(/[\s,;:]+(?:para mim|pra mim|por favor|a[íi]|l[áa]|que|[ée]|em|no|na|dia|para|pra)$/iu, '').trim();
  }
  title = title.replace(/^./, (c) => c.toUpperCase()).slice(0, 120);
  if (!day || title.length < 2) return { acao: 'agendar-falta', ...(title.length > 1 ? { titulo: title } : {}) };
  const inicio = new Date(day.data);
  if (hour) inicio.setHours(hour.hora, hour.minuto);
  return { acao: 'agendar', titulo: title, inicio: inicio.getTime(), diaTodo: !hour };
}

const two = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
const stamp = (d) => `${ymd(d)}T${two(d.getHours())}${two(d.getMinutes())}00`;

export function eventUrl({ titulo, inicio, diaTodo }) {
  const start = new Date(inicio);
  const end = new Date(inicio);
  if (diaTodo) end.setDate(end.getDate() + 1); else end.setHours(end.getHours() + 1);
  const dates = diaTodo ? `${ymd(start)}/${ymd(end)}` : `${stamp(start)}/${stamp(end)}`;
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates })}`;
}

/** @returns {Promise<string>} a resposta */
export async function runCalendar(r, { open = openWeb } = {}) {
  if (r.acao === 'agendar-falta') return r.titulo ? `Em que dia? Diga, por exemplo: coloca ${r.titulo} no calendário no dia 25.` : 'O que eu coloco no calendário, e em que dia?';
  if (r.acao === 'agenda') return (await open(HOME)) ? 'Abri o seu Google Agenda. Eu ainda não leio os compromissos, só abro e preencho novos.' : 'Não consegui abrir o navegador.';
  const d = new Date(r.inicio);
  const when = `${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${r.diaTodo ? '' : `, às ${two(d.getHours())}:${two(d.getMinutes())}`}`;
  return (await open(eventUrl(r))) ? `Abri o Google Agenda com ${r.titulo}, ${when}, já preenchido. Falta só você clicar em Salvar.` : 'Não consegui abrir o navegador.';
}
