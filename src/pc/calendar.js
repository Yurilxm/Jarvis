import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { dateOf, without } from './dates.js';
import { connectCalendar, disconnectCalendar, hasCalendar, HOW_TO, readEvents, repeats, tellAgenda } from './calendar-read.js';
import { spokenHour, timeOf } from './reminders.js';
import { setSubject, subject } from './subject.js';
import { soundKey } from '../workspace/mention.js';
import { readVoiceConfig } from '../voice/config.js';
import { forgetEvent, rememberEvent, setNotice, withOwn } from './calendar-watch.js';
import { deleteEvent, saveEvent } from './calendar-write.js';
import { openWeb } from './web.js';

/**
 * Compromissos no Google Agenda. O Jarvis não tem a senha: ele preenche a página
 * no navegador da pessoa, pergunta e, com o "sim", aperta Salvar.
 */
const PLACE = /\b(calendario|agenda)\b/;
const CREATE = /\b(acrescent\w+|adicion\w+|coloc\w+|bot[ae]\w*|marc\w+|cri[ae]\w*|agend(a|ar|e)|po[er]\w*|anot\w+|inclu\w+|registr\w+|escrev\w+)\b/;
const EVENT = /\b(reuniao|consulta|compromisso|evento|encontro|entrevista|aniversario|prova|dentista|medico|viagem)\b/;
const ERASES = /\b(apag|exclu|delet|cancel|remov|desmarc|elimin|tir[ae])\w*/;
const HINT = /\b(compromissos?|eventos?|consulta|reuniao|encontro|entrevista|aniversario|viagem|dentista|medico|prova)\b/;
/** Não ajuda a achar o compromisso. */
const EMPTY = /^(\w{1,2}|quero|queria|voce|que|para|pra|por|favor|meu|minha|uma|esse|essa|isso|dela|dele|ela|ele|esta|este|tenho|tem|agenda|calendario|google|compromissos?|eventos?|amanha|hoje|dia|feira|jarvis|pode|consegue|entao|agora|tudo|bem|sim|nao|mim|la|ali|esta|lembrete|marcad\w+|apag\w*|exclu\w*|delet\w*|cancel\w*|remov\w*|desmarc\w*|elimin\w*|tir[ae]\w*)$/;
let waiting = null;
/** Perguntou "qual deles?": entender uma frase agora gasta a pergunta. */
export const calendarWaits = () => Boolean(waiting);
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

const names = (day, t) => t.replace(day?.trecho ?? /$^/, ' ').split(' ').filter((w) => w && !EMPTY.test(w));

/** "Apaga a consulta de amanhã", "me avisa às 6 da manhã": mexe em um que já existe. */
function changeRequest(t, now) {
  const about = subject(now)?.nome === 'agenda';
  const day = dateOf(t, now);
  const span = day ? { de: day.data.getTime(), ate: later(day.data, 1) } : {};
  if (/\b(lembretes?|alarmes?|timers?|tarefas?|mensagem|notion|branch|arquivos?|pastas?)\b/.test(t)) return null;
  if (/\b(remarc|reagend|adi[ae]|mud|troc|pass|transfer|alter)\w*/.test(t) && (PLACE.test(t) || HINT.test(t) || about)) {
    const cut = t.match(/^(.*?)\s(?:para|pra|pro)\s(.+)$/);
    const to = cut && { dia: dateOf(`para ${cut[2]}`, now), hora: timeOf(/^(as?|meio|meia)\b/.test(cut[2]) || /\bas? \d|\bme(io|ia)[- ]/.test(cut[2]) ? cut[2] : `as ${cut[2]}`) };
    if (to && (to.dia || to.hora)) {
      const from = dateOf(cut[1], now);
      return { acao: 'remarcar', palavras: names(from, cut[1]).filter((w) => !/^(remarc|reagend|adi[ae]|mud|troc|pass|transfer|alter)/.test(w)), ...(from ? { de: from.data.getTime(), ate: later(from.data, 1) } : {}), novo: { ...(to.dia ? { dia: to.dia.data.getTime() } : {}), ...(to.hora ? { hora: to.hora.hora, minuto: to.hora.minuto } : {}) } };
    }
  }
  if (ERASES.test(t) && (PLACE.test(t) || HINT.test(t) || about)) {
    const palavras = names(day, t);
    // Sem falar da agenda, só o que combina com o assunto: "apaga ela"
    if (!PLACE.test(t) && !HINT.test(t) && (palavras.length || !/\b(apag|exclu|delet|remov|tir[ae])\w*/.test(t))) return null; // só "cancela" é desistir
    return { acao: 'apagar', palavras, ...span };
  }
  const before = t.match(/\b(\d{1,3}|um|uma|dois|duas|cinco|dez|quinze|vinte|trinta|meia) ?(minutos?|horas?)( e meia)? antes\b/);
  const hour = timeOf(t);
  if (/\b(avis\w*|lembr\w*)\b/.test(t) && (before || hour) && (about || PLACE.test(t) || HINT.test(t)) && !/\b(de|que|pra|para) (eu )?(?!vir\b)\w{2,}(ar|er|ir)\b/.test(t.replace(/\b(eu )?tenho que \w+/g, ''))) {
    const minutes = before && (before[1] === 'meia' ? 30 : Number({ um: 1, uma: 1, dois: 2, duas: 2, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30 }[before[1]] ?? before[1]) * (before[2].startsWith('hora') ? 60 : 1) + (before[3] ? 30 : 0));
    return { acao: 'avisar', palavras: names(day, t).filter((w) => HINT.test(w)), ...span, ...(before ? { antes: minutes } : { hora: hour.hora, minuto: hour.minuto }) };
  }
  return null;
}

/** "Às três da tarde", "não, dia 26", enquanto a pergunta está aberta. @returns {object|null} o pedido corrigido */
export function calendarCorrection(text, pedido, now = Date.now()) {
  const t = normalize(stripWakeWord(spokenHour(text)));
  if (pedido.acao !== 'agendar' || t.split(' ').length > 8 || ERASES.test(t)) return null;
  const day = dateOf(t, now)?.data;
  const hour = timeOf(t);
  if (!day && !hour) return null;
  const d = new Date(pedido.inicio);
  if (day) d.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
  if (hour) d.setHours(hour.hora, hour.minuto);
  return { ...pedido, inicio: d.getTime(), diaTodo: pedido.diaTodo && !hour };
}

/** @returns {{ acao: 'ler'|'ligar'|'desligar'|'agendar'|'agendar-falta'|'agenda', titulo?: string, inicio?: number, diaTodo?: boolean }|null} */
export function calendarRequest(text, now = Date.now()) {
  const said = stripWakeWord(spokenHour(text));
  const t = normalize(said);
  if (waiting && now - waiting.at < 6e4) {
    const { pedido, opcoes } = waiting;
    waiting = null;
    const order = t.match(/^(?:e |o |a )*(primeir|segund|terceir|quart|ultim)[oa]\b/)?.[1];
    const picked = order ? opcoes.at({ primeir: 0, segund: 1, terceir: 2, quart: 3, ultim: -1 }[order]) : t.split(' ').length <= 8 ? matching(opcoes, names(null, t), true)[0] : null;
    if (picked) return { ...pedido, evento: picked };
  }
  if (/\bnao (quero|precisa|marca|agenda|coloca)\b/.test(t) || /\b(projetos?|codigo|jira|celular|telefone|emails?|app|aplicativo|maia|telefonica)\b/.test(t)) return null;
  const change = changeRequest(t, now);
  if (change) return change;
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
  title = title.match(/(?<!\p{L})(?:acrescent|adicion|coloc|bot|marc|cri|agend|p[õo]e|anot|inclu|registr|escrev)\p{L}*\s+(.*)$/iu)?.[1] ?? title;
  for (let before = ''; before !== title;) {
    before = title;
    title = title.replace(/^[\s,:;.-]+/, '').replace(/[\s,:;.-]+$/, '').replace(/^dia \d{1,2}(?=[\s,])/iu, '').replace(/^(?:um|uma|o|a|os|as|l[áa]|a[íi]|pra mim|para mim|lembrete|evento|compromisso|anota[çc][ãa]o|que|de|do|da|para|pra|[ée]|vai ser|ser[áa]|dizendo|chamad[oa]|com o nome)(?=[\s,:]|$)\s*/iu, '')
      .replace(/[\s,;:]+(?:para mim|pra mim|por favor|a[íi]|l[áa]|que|[ée]|em|no|na|dia|para|pra)$/iu, '').trim();
  }
  // "Eu tenho que ir em uma consulta" → "Consulta"
  title = title.replace(/^(?:eu )?(?:tenho|preciso|vou)(?: que| de)?(?: ir)?(?: (?:em|n[oa]|[àa]o?|para))?(?: (?:uma?|o|a))?\s+(?=\p{L}{3})/iu, '');
  title = title.replace(/^./, (c) => c.toUpperCase()).slice(0, 120);
  if (!day || title.length < 2) return { acao: 'agendar-falta', ...(title.length > 1 ? { titulo: title } : {}) };
  const inicio = new Date(day.data);
  if (hour) inicio.setHours(hour.hora, hour.minuto);
  return { acao: 'agendar', titulo: title, inicio: inicio.getTime(), diaTodo: !hour };
}

const two = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
const stamp = (d) => `${ymd(d)}T${two(d.getHours())}${two(d.getMinutes())}00`;

export function eventUrl({ titulo, inicio, fim, diaTodo }) {
  const start = new Date(inicio);
  const end = new Date(inicio);
  if (diaTodo) end.setDate(end.getDate() + 1); else if (fim > inicio) end.setTime(fim); else end.setHours(end.getHours() + 1);
  const dates = diaTodo ? `${ymd(start)}/${ymd(end)}` : `${stamp(start)}/${stamp(end)}`;
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates })}`;
}

/** No navegador em que a conta do Google está aberta. */
const openAgenda = (url) => { const { navegadorAgenda } = readVoiceConfig(); return openWeb(url, navegadorAgenda ? { navegador: navegadorAgenda } : {}); };

const heard = (s) => normalize(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2).map((w) => soundKey(w) || w);
function matching(list, palavras, strict = false) {
  const want = heard(palavras.join(' '));
  if (!want.length) return strict ? [] : list;
  const scored = list.map((e) => { const have = heard(e.titulo); return { e, s: want.filter((w) => have.includes(w)).length / want.length }; }).filter(({ s }) => s >= 0.5);
  const best = Math.max(0, ...scored.map(({ s }) => s));
  return scored.filter(({ s }) => s === best).map(({ e }) => e);
}
const dated = (e) => `${new Date(e.inicio).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${e.diaTodo ? '' : `, às ${two(new Date(e.inicio).getHours())}:${two(new Date(e.inicio).getMinutes())}`}`;
const EDIT_PROBLEM = {
  'nao-achou': 'Abri o dia na agenda, mas não achei esse compromisso lá. Não apaguei nada.',
  repetido: 'Há mais de um compromisso igual nesse dia. Para não errar, apague o certo na página que abri.',
  'sem-botao': 'Abri o compromisso, mas ele não tem a opção de excluir. Pode ser um convite ou uma agenda de outra pessoa.',
  'nao-apagou': 'Cliquei em excluir, mas ele ainda aparece. Veja na página se o Google está perguntando algo.',
  foco: 'Outra janela ficou na frente do navegador, então parei. Peça de novo sem mexer no computador.',
};
const PROBLEM = {
  'sem-conta': 'Nenhum navegador deste computador está com a sua conta do Google aberta. Entre nela uma vez e peça de novo.',
  'sem-navegador': 'Não achei um navegador em que eu consiga salvar.',
  'nao-abriu': 'A página da agenda demorou demais. Não salvei nada. Tente de novo.',
};
/** Cria no novo horário e só depois apaga o antigo: se algo falhar no meio, sobra um a mais, nunca um a menos. */
async function reschedule(r, e, { confirmed, save, erase, remember, now }) {
  const { dia, hora, minuto } = r.novo;
  const old = new Date(e.inicio);
  const start = new Date(dia ?? e.inicio);
  if (hora !== undefined) start.setHours(hora, minuto, 0, 0); else if (!e.diaTodo) start.setHours(old.getHours(), old.getMinutes(), 0, 0);
  const diaTodo = e.diaTodo && hora === undefined;
  const moved = { titulo: e.titulo, inicio: start.getTime(), diaTodo, ...(e.fim && !e.diaTodo ? { fim: start.getTime() + (e.fim - e.inicio) } : {}) };
  if (moved.inicio === e.inicio && diaTodo === e.diaTodo) return `${e.titulo} já está marcado para ${dated(e)}.`;
  if (!diaTodo && moved.inicio <= now) return 'Esse horário já passou. Diga o dia e a hora novos.';
  if (!confirmed) return { pergunta: `Passo “${e.titulo}” de ${dated(e)} para ${dated(moved)}? Convidados e descrição não vão junto.`, pedido: { ...r, evento: { titulo: e.titulo, inicio: e.inicio, fim: e.fim, diaTodo: e.diaTodo } } };
  const { estado } = await save(eventUrl(moved), e.titulo);
  if (estado !== 'ok') return PROBLEM[estado] ?? 'Não consegui salvar no novo horário. O compromisso antigo continua na agenda. Confira a página que abri.';
  remember(moved);
  setSubject('agenda', moved, now);
  if (await erase(e) !== 'ok') return `Criei ${e.titulo} em ${dated(moved)}, mas não consegui tirar o antigo, de ${dated(e)}. Apague por lá.`;
  forgetEvent(e);
  return `Pronto. ${e.titulo} passou para ${dated(moved)}.`;
}

/** @returns {Promise<string|{ pergunta: string }>} a resposta */
export async function runCalendar(r, { confirmed = false, linked = hasCalendar, save = saveEvent, remember = rememberEvent, events = readEvents, erase = deleteEvent, now = Date.now(), open = openAgenda, connect = connectCalendar, tell = tellAgenda } = {}) {
  if (r.acao === 'ler') return tell(r);
  if (r.acao === 'apagar' || r.acao === 'avisar' || r.acao === 'remarcar') {
    let e = r.evento;
    if (!e) {
      const talked = subject(now)?.nome === 'agenda' ? subject(now).dados : null;
      if (!r.palavras.length && talked && !r.de) e = talked;
      else {
        const [de, ate] = [r.de ?? midnight(now).getTime(), r.ate ?? now + 90 * DAY];
        const list = withOwn((await events(de, ate)) ?? [], de, ate, now).sort((a, b) => a.inicio - b.inicio);
        // Se nada combina com as palavras mas o dia só tem um, é dele que se fala: a pergunta confirma
        const found = matching(list, r.palavras);
        const hits = !found.length && r.de && list.length === 1 ? list : found;
        if (!hits.length) return linked() ? `Não achei esse compromisso na sua agenda${r.de ? ' nesse dia' : ' nos próximos três meses'}.` : HOW_TO;
        if (hits.length > 1) {
          waiting = { at: now, pedido: r, opcoes: hits.slice(0, 4) };
          return `Achei ${hits.length}: ${hits.slice(0, 4).map((x) => `${x.titulo}, ${dated(x)}`).join('; ')}. Qual deles?`;
        }
        [e] = hits;
      }
    }
    setSubject('agenda', repeats(e) ? { ...e, repete: true } : e, now);
    if (r.acao === 'avisar') {
      const at = r.antes ? e.inicio - r.antes * 6e4 : new Date(e.inicio).setHours(r.hora, r.minuto);
      const hour = `às ${two(new Date(at).getHours())}:${two(new Date(at).getMinutes())}`;
      if (at <= now) return `Esse horário já passou. O compromisso é ${dated(e)}.`;
      setNotice(e, at);
      return `Certo, aviso ${new Date(at).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}, ${hour}: ${e.titulo}.`;
    }
    if (repeats(e)) { await open(HOME); return `${e.titulo} se repete em vários dias. Abri a agenda para você escolher se ${r.acao === 'remarcar' ? 'muda' : 'apaga'} só um ou todos.`; }
    if (r.acao === 'remarcar') return reschedule(r, e, { confirmed, save, erase, remember, now });
    if (!confirmed) return { pergunta: `Apago “${e.titulo}”, ${dated(e)}, da sua agenda?`, pedido: { ...r, evento: { titulo: e.titulo, inicio: e.inicio, diaTodo: e.diaTodo } } };
    const estado = await erase(e);
    if (estado !== 'ok') return EDIT_PROBLEM[estado] ?? 'Não consegui apagar pela página da agenda. Ela está aberta: apague por lá.';
    forgetEvent(e);
    setSubject('agenda', undefined, now);
    return `Apaguei da sua agenda: ${e.titulo}. Se quiser de volta, ele fica 30 dias na lixeira do Google Agenda.`;
  }
  if (r.acao === 'desligar') return disconnectCalendar() ? 'Pronto, não leio mais a sua agenda e apaguei o endereço deste computador.' : 'Eu já não estava lendo a sua agenda.';
  if (r.acao === 'ligar') {
    if (await connect()) return 'Agenda ligada. Pergunte, por exemplo: o que eu tenho amanhã?';
    if (linked()) return 'A sua agenda já está ligada. Se falta a de outra conta do Google, copie o endereço secreto dela e diga de novo: liga a minha agenda. Pergunte: o que eu tenho amanhã? Ou diga: coloca reunião na agenda amanhã às 15 horas.';
    await open(SETTINGS);
    return `Abri as configurações do Google Agenda. ${HOW_TO}`;
  }
  if (r.acao === 'agendar-falta') return r.titulo ? `Em que dia? Diga, por exemplo: coloca ${r.titulo} no calendário no dia 25.` : 'O que eu coloco no calendário, e em que dia?';
  if (r.acao === 'agenda') return (await open(HOME)) ? 'Abri o seu Google Agenda.' : 'Não consegui abrir o navegador.';
  const d = new Date(r.inicio);
  const when = `${d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}${r.diaTodo ? '' : `, às ${two(d.getHours())}:${two(d.getMinutes())}`}`;
  if (!confirmed) return { pergunta: `Coloco ${r.titulo} na sua agenda, ${when}${r.diaTodo ? ', sem horário' : ''}?` };
  const { estado } = await save(eventUrl(r), r.titulo);
  if (estado === 'ok') {
    remember(r);
    setSubject('agenda', { titulo: r.titulo, inicio: r.inicio, diaTodo: r.diaTodo }, now);
    return `Salvei na sua agenda: ${r.titulo}, ${when}. ${r.diaTodo ? 'Aviso você nesse dia, às 8 horas.' : 'Aviso você 30 e 5 minutos antes.'}`;
  }
  return PROBLEM[estado] ?? 'Preenchi o compromisso, mas não consegui salvar sozinho. A página está aberta: clique em Salvar.';
}
