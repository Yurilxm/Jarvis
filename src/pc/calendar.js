import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { dateOf, without } from './dates.js';
import { connectCalendar, disconnectCalendar, hasCalendar, HOW_TO, tellAgenda } from './calendar-read.js';
import { timeOf } from './reminders.js';
import { readVoiceConfig } from '../voice/config.js';
import { rememberEvent } from './calendar-watch.js';
import { saveEvent } from './calendar-write.js';
import { openWeb } from './web.js';

/**
 * Compromissos no Google Agenda. O Jarvis não tem a senha: ele preenche a página
 * no navegador da pessoa, pergunta e, com o "sim", aperta Salvar.
 */
const PLACE = /\b(calendario|agenda)\b/;
const CREATE = /\b(acrescent\w+|adicion\w+|coloc\w+|bot[ae]\w*|marc\w+|cri[ae]\w*|agend(a|ar|e)|po[er]\w*|anot\w+|inclu\w+|registr\w+)\b/;
const EVENT = /\b(reuniao|consulta|compromisso|evento|encontro|entrevista|aniversario|prova|dentista|medico|viagem)\b/;
const HOME = 'https://calendar.google.com/calendar/r';
const SETTINGS = 'https://calendar.google.com/calendar/r/settings';

const DAY = 864e5;
const midnight = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d; };
const later = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r.getTime(); };

/** "O que eu tenho amanhã?", "qual é meu próximo compromisso?" */
function askRequest(t, now) {
  if (/\b(tarefas?|jira|emails?|lembretes?|projetos?|branch|pull|codigo|celular)\b/.test(t)) return null;
  const noun = /\b(agenda|calendario|compromissos?|reuni(ao|oes)|eventos?)\b/.test(t);
  if (/^(?:pode )?(?:lig|conect|configur)\w* (?:a |o |com )?(?:a |o )?(?:minha |meu )?(?:agenda|calendario|google agenda)\b/.test(t)) return { acao: 'ligar' };
  if (/^(?:deslig|desconect)\w* (?:a |o )?(?:minha |meu )?(?:agenda|calendario|google agenda)\b/.test(t)) return { acao: 'desligar' };
  const today = midnight(now);
  if (/\bproxim[oa] (compromisso|reuniao|evento)\b/.test(t)) return { acao: 'ler', de: now, ate: now + 30 * DAY, quando: '', proximo: true };
  const mine = /\b(o que|que|quais|algo|alguma coisa)\b.*\b(eu )?(tenho|vou ter|vai ter|tem marcado|marcado)\b|\btenho (algo|alguma coisa|compromisso|reuniao)\b/.test(t);
  const asks = noun && /\b(o que|quais|qual|tem|tenho|como (esta|ta|vai|e)|me (fala|diz|conta|mostra)|le|leia|ver|ve|mostr\w+)\b/.test(t);
  const names = /^(a |e )?(minha )?(agenda|compromissos|reunioes) (de |da |do |para )?\w+/.test(t);
  if (!mine && !asks && !names) return null;
  if (/\b(essa|esta|nesta|nessa|da|minha) semana\b/.test(t) && !/\bque vem\b/.test(t)) return { acao: 'ler', de: today.getTime(), ate: later(today, ((7 - today.getDay()) % 7) + 1), quando: 'Até domingo' };
  if (/\bsemana que vem\b|\bproxima semana\b/.test(t)) { const monday = later(today, ((8 - today.getDay()) % 7) || 7); return { acao: 'ler', de: monday, ate: later(monday, 7), quando: 'Na semana que vem' }; }
  const day = dateOf(t, now);
  if (!day && !noun) return null;
  const when = day?.data ?? today;
  // Sem a agenda ligada, "hoje" continua sendo o resumo das tarefas
  if (when.getTime() === today.getTime()) return hasCalendar() && noun ? { acao: 'ler', de: today.getTime(), ate: later(today, 1), quando: 'Hoje' } : null;
  const quando = when.getTime() === later(today, 1) ? 'Amanhã' : when.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, (c) => c.toUpperCase());
  return { acao: 'ler', de: when.getTime(), ate: later(when, 1), quando };
}

/** @returns {{ acao: 'ler'|'ligar'|'desligar'|'agendar'|'agendar-falta'|'agenda', titulo?: string, inicio?: number, diaTodo?: boolean }|null} */
export function calendarRequest(text, now = Date.now()) {
  const said = stripWakeWord(String(text));
  const t = normalize(said);
  if (/\bnao (quero|precisa|marca|agenda|coloca)\b/.test(t) || /\b(projetos?|codigo|jira|celular|telefone|emails?|app|aplicativo|maia|telefonica)\b/.test(t)) return null;
  // "Agenda uma reunião", "marca uma consulta": o verbo já diz onde
  const schedules = /^(?:\w+ ){0,5}(agend(a|ar|e)|marc(a|ar|que)) (um|uma|o|a|minha|meu) /.test(t) && EVENT.test(t);
  const verb = t.replace(/\b(n?[oa]|minha|sua|meu|seu|para a) (google )?agenda\b/g, ' ');
  const asked = CREATE.test(verb) && !/\b(marcad\w+|criad\w+)\b/.test(verb) ? null : askRequest(t, now);
  if (asked) return asked;
  if (!PLACE.test(t) && !schedules) return null;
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

/** No navegador em que a conta do Google está aberta. */
const openAgenda = (url) => { const { navegadorAgenda } = readVoiceConfig(); return openWeb(url, navegadorAgenda ? { navegador: navegadorAgenda } : {}); };

const PROBLEM = {
  'sem-conta': 'Nenhum navegador deste computador está com a sua conta do Google aberta. Entre nela uma vez e peça de novo.',
  'sem-navegador': 'Não achei um navegador em que eu consiga salvar.',
  'nao-abriu': 'A página da agenda demorou demais. Não salvei nada. Tente de novo.',
};
/** @returns {Promise<string|{ pergunta: string }>} a resposta */
export async function runCalendar(r, { confirmed = false, linked = hasCalendar, save = saveEvent, remember = rememberEvent, open = openAgenda, connect = connectCalendar, tell = tellAgenda } = {}) {
  if (r.acao === 'ler') return tell(r);
  if (r.acao === 'desligar') return disconnectCalendar() ? 'Pronto, não leio mais a sua agenda e apaguei o endereço deste computador.' : 'Eu já não estava lendo a sua agenda.';
  if (r.acao === 'ligar') {
    if (await connect()) return 'Agenda ligada. Pergunte, por exemplo: o que eu tenho amanhã?';
    if (linked()) return 'A sua agenda já está ligada, não precisa de código. Pergunte: o que eu tenho amanhã? Ou diga: coloca reunião na agenda amanhã às 15 horas.';
    await open(SETTINGS);
    return `Abri as configurações do Google Agenda. ${HOW_TO}`;
  }
  if (r.acao === 'agendar-falta') return r.titulo ? `Em que dia? Diga, por exemplo: coloca ${r.titulo} no calendário no dia 25.` : 'O que eu coloco no calendário, e em que dia?';
  if (r.acao === 'agenda') return (await open(HOME)) ? 'Abri o seu Google Agenda.' : 'Não consegui abrir o navegador.';
  const d = new Date(r.inicio);
  const when = `${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${r.diaTodo ? '' : `, às ${two(d.getHours())}:${two(d.getMinutes())}`}`;
  if (!confirmed) return { pergunta: `Coloco ${r.titulo} na sua agenda, ${when}?` };
  const { estado } = await save(eventUrl(r), r.titulo);
  if (estado === 'ok') {
    remember(r);
    return `Salvei na sua agenda: ${r.titulo}, ${when}. ${r.diaTodo ? 'Aviso você nesse dia, às 8 horas.' : 'Aviso você 30 e 5 minutos antes.'}`;
  }
  return PROBLEM[estado] ?? 'Preenchi o compromisso, mas não consegui salvar sozinho. A página está aberta: clique em Salvar.';
}
