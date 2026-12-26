import { classifyAll, groupRepeated } from '../email/classify.js';
import { ensureContact, installedState } from '../email/extension-status.js';
import { approveMove, approveTrash, approveUndo, bareId, justMoved, lastUndoable, listOrders, MAX_ORDER, pendingOrder, pickCandidates, quarantined, readOrder } from '../email/quarantine.js';
import { safeText } from '../email/report.js';
import { searchMail } from '../email/requests.js';
import { loadRules } from '../email/rules.js';
import { findInbox, listProfiles, readMessage, readUnread, thunderbirdRoot } from '../email/thunderbird.js';
import { translateMail } from '../email/translate.js';
import { findAccessLink } from '../email/access-link.js';
import { setSubject } from '../pc/subject.js';
import { openWeb } from '../pc/web.js';
import { fetchFailure, findLocalProject, parseFailure } from '../github/ci-failure.js';
import { openEmail } from '../painel/cards.js';
import { saveRequest } from '../workspace/agent-request.js';

/**
 * E-mail por voz ou no painel. O conteúdo é lido e buscado neste computador.
 *
 * Tudo que tira um e-mail do lugar pergunta antes, dizendo quantos e quais, e
 * só vale com um "sim". Excluir é mandar para a lixeira da conta: nada aqui
 * apaga de vez. Vários de uma vez nunca inclui os importantes nem os com estrela.
 */
const TOPIC_MS = 10 * 60 * 1000;
const RESULT_MS = 120 * 1000;
const SPOKEN_BODY = 500;
const FOOTER = /^(?:declara[çc][ãa]o de privacidade|pol[íi]tica de privacidade|privacy|cancelar (?:a )?inscri|unsubscribe|as datas s[ãa]o exibidas|voc[êe] (?:est[áa] recebendo|recebeu) (?:este|esse)|todos os direitos|©|copyright)/iu;
/** As frases do e-mail, sem rodapé, botões ("Revisar conta >>") e campos vazios ("Sim:"). */
export function essence(text) {
  const lines = String(text).split(/\r?\n/).map((l) => l.replace(/\[link: [^\]]*\]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const end = lines.findIndex((l, i) => i > 0 && FOOTER.test(l));
  const body = (end > 0 ? lines.slice(0, end) : lines).filter((l) => !/>>$|:$/.test(l));
  const full = body.filter((l) => /[.!?…]$/.test(l) && l.split(' ').length > 3);
  return (full.length ? full : body).join(' ').trim() || lines.join(' ');
}

/** O e-mail de que se está falando, para "apaga esse". */
let topic = { at: 0 };
export const mailTopic = (now = Date.now()) => (now - topic.at < TOPIC_MS ? topic : null);
export const forgetMail = () => { topic = { at: 0 }; };
const talkAbout = (what) => { topic = { ...what, at: Date.now() }; setSubject('email'); };

const n = (count) => `${count} ${count === 1 ? 'e-mail' : 'e-mails'}`;
const who = (m) => safeText(m.fromName || m.from, 40);
const day = (m) => (m.date ? `, de ${m.date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}` : '');
const label = (m) => {
  const f = parseFailure(m);
  return f ? `aviso do GitHub${day(m)}: ${f.fluxo} falhou no ${f.repo}, na ${f.branch}` : `${who(m)}${day(m)}: ${safeText(m.subject, 100) || 'sem assunto'}`;
};

function loadMail() {
  const { messages, indexError } = readUnread(findInbox());
  if (indexError) throw new Error('O Thunderbird está gravando os e-mails agora. Tente de novo em instantes.');
  // O Thunderbird demora a anotar os que acabaram de sair: não contam de novo
  const gone = justMoved();
  return classifyAll(gone.size ? messages.filter((m) => !gone.has(bareId(m.messageId))) : messages, loadRules()).items;
}

const DEFAULTS = {
  load: loadMail,
  byUid: (uid) => readMessage(findInbox(), uid)?.message ?? null, // já lido: não está na lista
  body: (uid) => openEmail(uid)?.texto,
  link: (uid) => { const found = readMessage(findInbox(), uid); return found ? findAccessLink(found) : { motivo: 'Não achei mais esse e-mail.' }; },
  openLink: (url) => openWeb(url),
  installed: () => installedState(listProfiles(thunderbirdRoot())),
  translate: translateMail,
  contact: ensureContact,
  failure: fetchFailure,
  localProject: findLocalProject,
  resultMs: RESULT_MS,
};

const DONE = { action: 'done' };
const ask = (question, description, run) => ({ action: 'confirm', question, match: { argv: ['__mail_run__'], description, run } });

/** @returns {string|null} o que falta para mover e-mails */
function missing(d) {
  const state = d.installed();
  if (state === 'ativa' || state === 'desconhecida') return null;
  if (state === 'desativada') return 'A extensão do Jarvis está desativada no Thunderbird. Ative em Extensões e temas.';
  return `Falta instalar a extensão ${state === 'antiga' ? 'nova ' : ''}no Thunderbird. É uma vez só, e só você pode fazer. Diga: instala a extensão.`;
}

function topNames(messages) {
  const count = new Map();
  for (const m of messages) count.set(who(m), (count.get(who(m)) ?? 0) + 1);
  const names = [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return names.length > 3 ? `Os que mais aparecem: ${names.slice(0, 3).join(', ')}.` : `São de ${names.join(', ')}.`;
}

const TRASH_NOTE = 'Dá para desfazer enquanto o Yahoo não esvaziar a lixeira, o que ele faz sozinho depois de alguns dias.';

/**
 * @param {{ acao: string, varios?: boolean, atual?: boolean, naQuarentena?: boolean, limite?: number, busca: object }} request
 * @param {object} opts - speak, show, focus, projects e, nos testes, as peças de DEFAULTS em `mail`
 */
export async function mailAction(request, { speak, show, focus, onOutput, projects = [], mail = {} }) {
  const d = { ...DEFAULTS, ...mail };
  const { acao, varios, atual, busca } = request;
  const say = async (text, more) => { await speak(text, more); return DONE; };

  if (acao === 'estado') {
    const kept = quarantined().length;
    const [last] = listOrders();
    const state = pendingOrder() ? ' Há um pedido esperando o Thunderbird.' : last?.estado === 'falhou' ? ' O último pedido falhou.' : '';
    return say(`${kept ? `${n(kept)} na quarentena. Para trazer de volta, diga: devolve os e-mails. Para mandar para a lixeira: exclui a quarentena.` : 'A quarentena está vazia.'}${state}`);
  }

  if (['quarentena', 'lixeira', 'desfazer'].includes(acao)) {
    const lack = missing(d);
    if (lack) return say(lack);
    if (pendingOrder() && !(d.fila && acao !== 'desfazer')) return say('Ainda há um pedido de e-mail em andamento. Espere um instante e peça de novo.');
  }

  if (acao === 'desfazer') {
    const last = lastUndoable();
    if (!last) return say('Não há nada para desfazer.');
    return ask(`Trago ${last.ids.length === 1 ? 'o e-mail' : `os ${n(last.ids.length)}`} de volta para a ${last.de === 'entrada' ? 'caixa de entrada' : 'quarentena'}?`, 'Desfaz a última mudança nos e-mails', { tipo: 'desfazer', id: last.order.id });
  }

  // "É tudo lixo, exclui", logo depois de mandar para a quarentena
  const inQuarantine = acao === 'lixeira' && (request.naQuarentena || (varios && !busca.palavras.length && mailTopic()?.quarentena));
  if (inQuarantine) {
    const ids = quarantined();
    if (!ids.length) return say('A quarentena está vazia.');
    return ask(`Mando ${ids.length === 1 ? 'o e-mail' : `os ${n(ids.length)}`} da quarentena para a lixeira? ${TRASH_NOTE}`, 'Exclui os e-mails da quarentena', { tipo: 'lixeira', ids, de: 'quarentena' });
  }

  const items = d.load().filter((m) => !d.saindo?.has(m.uid));

  // Pelo painel: a lixeirinha de um e-mail ou o "Excluir todos" do filtro lixo
  if (acao === 'lixeira' && (request.recentes || (request.grupo === 'lixo' && request.limite))) {
    // "Os últimos cinco": os mais novos, ditos um por um para a pessoa conferir
    const from = items.filter((m) => m.messageId && (request.grupo ? m.category === 'lixo' : true)).sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    const selected = from.filter((m) => m.category !== 'importante' && !m.starred).slice(0, Math.min(request.limite, MAX_ORDER));
    if (!selected.length) return say(request.grupo ? 'Não há e-mails no lixo para excluir.' : 'Não há e-mails não lidos para excluir.');
    const place = request.grupo ? ' do filtro lixo' : ' não lidos, sem contar os importantes';
    const list = selected.length <= 5 ? selected.map((m) => `${who(m)}, “${safeText(m.subject, 40) || 'sem assunto'}”`).join('; ') : '';
    return ask(`Mando ${selected.length === 1 ? 'o e-mail mais recente' : `os ${n(selected.length)} mais recentes`}${place} para a lixeira? ${list ? `São: ${list}.` : topNames(selected)} ${TRASH_NOTE}`, 'Exclui os e-mails mais recentes', { tipo: 'lixeira', ids: selected.map((m) => m.messageId), uids: selected.map((m) => m.uid), de: 'entrada' });
  }
  if (acao === 'lixeira' && request.grupo === 'lixo') {
    const junk = items.filter((m) => m.category === 'lixo' && m.messageId);
    const selected = junk.filter((m) => !m.starred).slice(0, MAX_ORDER);
    if (!selected.length) return say('Não há e-mails no lixo para excluir.');
    const kept = junk.length - selected.length;
    return ask(`Mando os ${n(selected.length)} do filtro lixo para a lixeira? ${topNames(selected)}${kept ? ` ${kept} com estrela ${kept === 1 ? 'fica' : 'ficam'} de fora.` : ''} ${TRASH_NOTE}`, 'Exclui os e-mails do filtro lixo', { tipo: 'lixeira', ids: selected.map((m) => m.messageId), uids: selected.map((m) => m.uid), de: 'entrada' });
  }
  // Marcados um a um no painel: a escolha é da pessoa, então entra até importante, e a pergunta avisa
  if (acao === 'lixeira' && Array.isArray(request.uids)) {
    const picked = new Set();
    for (const m of items.filter((x) => request.uids.includes(x.uid) && x.messageId && !x.starred)) {
      picked.add(m);
      if (m.category !== 'importante') for (const same of groupRepeated(items.filter((x) => x.category === m.category && !x.starred && x.messageId), { members: true }).find((g) => g.members.includes(m))?.members ?? []) picked.add(same);
    }
    const selected = [...picked].slice(0, MAX_ORDER);
    if (!selected.length) return say('Esses e-mails não estão mais entre os não lidos. Clique em Atualizar.');
    const important = selected.filter((m) => m.category === 'importante').length;
    const list = selected.length <= 5 ? `São: ${selected.map((m) => `${who(m)}, “${safeText(m.subject, 40) || 'sem assunto'}”`).join('; ')}.` : topNames(selected);
    const warn = important ? ` Atenção: ${important === 1 ? '1 parece importante' : `${important} parecem importantes`}.` : '';
    return ask(`Mando ${selected.length === 1 ? 'o e-mail marcado' : `os ${n(selected.length)} marcados`} para a lixeira? ${list}${warn} ${TRASH_NOTE}`, 'Exclui os e-mails marcados', { tipo: 'lixeira', ids: selected.map((m) => m.messageId), uids: selected.map((m) => m.uid), de: 'entrada', escolhido: true });
  }
  if (acao === 'lixeira' && Number.isInteger(request.uid)) {
    const chosen = items.find((m) => m.uid === request.uid);
    if (!chosen) return say('Esse e-mail não está mais entre os não lidos. Clique em Atualizar.');
    // Iguais aparecem como um só na lista. Importante sai sempre um por vez
    const group = chosen.category === 'importante' ? [] : groupRepeated(items.filter((m) => m.category === chosen.category && !m.starred && m.messageId), { members: true }).find((g) => g.members.some((m) => m.uid === chosen.uid))?.members ?? [];
    if (group.length > 1) return ask(`Mando os ${group.length} e-mails iguais a este para a lixeira? ${label(chosen)}. ${TRASH_NOTE}`, 'Exclui e-mails iguais', { tipo: 'lixeira', ids: group.map((m) => m.messageId), uids: group.map((m) => m.uid), de: 'entrada' });
    request.escolhido = chosen;
  }

  if (varios && (acao === 'quarentena' || acao === 'lixeira')) {
    const chosen = Boolean(busca.remetente || busca.projeto);
    let selected; let left = 0;
    if (chosen) {
      const found = searchMail(items, busca).map((x) => x.m).filter((m) => m.messageId);
      selected = found.filter((m) => m.category !== 'importante' && !m.starred).slice(0, request.limite ?? MAX_ORDER);
      left = found.length - found.filter((m) => m.category !== 'importante' && !m.starred).length;
    } else ({ selected } = pickCandidates(items, { limit: request.limite ?? MAX_ORDER }));
    const kept = left ? ` ${left === 1 ? 'Um importante ou com estrela fica' : `${left} importantes ou com estrela ficam`} de fora.` : '';
    if (!selected.length) return say(chosen ? `Não achei e-mails não lidos assim para tirar.${kept}` : 'Não há propaganda com mais de sete dias para tirar.');
    const what = `Achei ${n(selected.length)}${chosen ? '' : ' de propaganda com mais de sete dias'}. ${topNames(selected)}${kept}`;
    const ids = selected.map((m) => m.messageId);
    return acao === 'lixeira'
      ? ask(`${what} Mando para a lixeira? ${TRASH_NOTE}`, 'Exclui e-mails', { tipo: 'lixeira', ids, de: 'entrada' })
      : ask(`${what} Tiro da entrada e guardo na quarentena? Dá para desfazer.`, 'Leva e-mails para a quarentena', { tipo: 'mover', ids });
  }

  // Daqui em diante, um e-mail só: o citado, o aberto no painel ou o da conversa
  let message; let similar = 0;
  if (request.escolhido) message = request.escolhido;
  else if (request.ultimo) {
    [message] = [...items].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
    if (!message) return say('Você não tem e-mails não lidos.');
  } else if (atual || (acao === 'agente' && !busca.palavras.length && !busca.projeto)) {
    const uid = (await focus()) ?? mailTopic()?.uid;
    message = Number.isInteger(uid) ? items.find((m) => m.uid === uid) ?? d.byUid(uid) : null;
    if (!message && acao === 'agente') message = searchMail(items, { falha: true }).map((x) => x.m).find(parseFailure);
    if (!message) return say('Não sei qual e-mail. Diga de quem é, por exemplo: o e-mail do GitHub.');
  } else {
    const found = searchMail(items, busca);
    message = found[0]?.m;
    // Do mesmo remetente chegam vários: vale o mais novo que tem o botão
    if (acao === 'acesso') message = found.slice(0, 20).map((x) => x.m).sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).find((m) => !d.link(m.uid).motivo) ?? message;
    similar = found.filter((x) => x.score === found[0].score).length - 1;
    if (!message) return say('Não achei esse e-mail entre os não lidos. Diga quem mandou ou uma palavra do assunto.');
  }
  talkAbout({ uid: message.uid, falha: parseFailure(message) });
  const fake = message.authFailed ? ' Cuidado: o remetente não foi confirmado e pode ser falso.' : '';

  if (acao === 'acesso') {
    const link = d.link(message.uid);
    await show({ tela: 'email', nome: String(message.uid) });
    if (link.motivo) return say(`${label(message)}. ${link.motivo}`);
    const old = message.date && Date.now() - message.date.getTime() > 864e5 ? ' Ele não é de hoje, então o link pode ter vencido.' : '';
    return ask(`${label(message)}.${old} O botão “${safeText(link.botao, 60)}” leva para ${link.site}. Só aceite se foi você que tentou entrar. Abro no navegador?`, 'Abre o link de acesso do e-mail', { tipo: 'acesso', url: link.url, site: link.site });
  }

  if (acao === 'achar') {
    const shown = await show({ tela: 'email', nome: String(message.uid) });
    const more = similar > 0 ? ` É o mais recente de ${similar + 1} parecidos.` : '';
    return say(`${request.ultimo ? 'O mais recente não lido é' : 'Achei'}: ${label(message)}.${more}${fake}${shown ? ' Abri no painel.' : ''}${parseFailure(message) ? ' Se quiser, diga: leva esse erro para o agente.' : ''}`, { maxChars: 600 });
  }

  if (acao === 'traduzir') {
    const text = (d.body(message.uid) ?? '').trim();
    await show({ tela: 'email', nome: String(message.uid) });
    if (!text) return say(`${label(message)}. O texto não foi baixado para este computador.`);
    await speak(`${label(message)}.${fake} Vou traduzir.`, { bargeIn: false });
    let done;
    try { done = await d.translate(text); } catch { return say('A IA não respondeu agora, então não consegui traduzir. Tente de novo em instantes.'); }
    if (done === null) return say('Esse e-mail já está em português. Para ouvir, diga: lê o e-mail.');
    if (!done) return say('A IA não devolveu a tradução. Tente de novo em instantes.');
    onOutput?.('Tradução do e-mail', done.split(/\r?\n/));
    // Falado: só o assunto do e-mail. Rodapé, endereço e botões ficam na tradução inteira, na conversa
    const spoken = essence(done);
    const cut = spoken.length > SPOKEN_BODY;
    return say(`${cut ? spoken.slice(0, SPOKEN_BODY).replace(/\s+\S*$/, '') : spoken}${cut ? '...' : ''}`, { maxChars: 1200 });
  }

  if (acao === 'ler') {
    const text = (d.body(message.uid) ?? '').replace(/\[link: [^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    const shown = await show({ tela: 'email', nome: String(message.uid) });
    if (!text) return say(`${label(message)}. O texto não foi baixado para este computador.`);
    const cut = text.length > SPOKEN_BODY;
    return say(`${label(message)}.${fake} ${cut ? text.slice(0, SPOKEN_BODY).replace(/\s+\S*$/, '') : text}${cut ? `... Tem mais${shown ? ', está no painel' : ''}.` : ''}`, { maxChars: 1200 });
  }

  if (acao === 'agente') {
    const failure = parseFailure(message);
    if (!failure) return say('Esse não é um aviso de falha do GitHub. Por enquanto só sei levar esses para o agente. Para outra tarefa, diga: abre o agente no projeto tal, para fazer tal coisa.');
    const project = await d.localProject(failure, projects);
    if (!project) return say(`O repositório ${failure.repo} não está na sua pasta de projetos, então não tenho onde abrir o agente.`);
    await speak('Vou buscar o erro no GitHub.');
    const info = await d.failure(failure);
    const solved = info.resolvida ? ` Mas a execução mais recente desse teste passou, então pode já estar resolvido.` : '';
    const log = info.registro ? 'Peguei o registro do erro.' : `Não consegui o registro: ${info.motivo}. Levo só o que está no aviso.`;
    return ask(`${failure.fluxo} falhou no ${project.name}${info.passo ? `, no passo ${safeText(info.passo, 80)}` : ''}. ${log}${solved} Abro o agente nesse projeto? O erro vai para a IA dele.`, 'Leva o erro para o agente de código', { tipo: 'agente', projeto: project, falha: failure, info });
  }

  if (!message.messageId) return say('Esse e-mail não tem identificador, então não dá para mover com segurança.');
  if (message.starred) return say('Esse e-mail tem estrela. Tire a estrela no Thunderbird se quiser mover.');
  const warn = message.category === 'importante' ? ' Ele parece importante.' : '';
  return acao === 'lixeira'
    ? ask(`Mando para a lixeira? ${label(message)}.${warn} ${TRASH_NOTE}`, 'Exclui um e-mail', { tipo: 'lixeira', ids: [message.messageId], uids: [message.uid], de: 'entrada', escolhido: true })
    : ask(`Tiro da entrada e guardo na quarentena? ${label(message)}.${warn}`, 'Leva um e-mail para a quarentena', { tipo: 'mover', ids: [message.messageId], escolhido: true });
}

/** Texto do erro para o agente. O registro veio de fora: é dado, não ordem. */
function failureText(f, info) {
  return [`Repositório: ${f.dono}/${f.repo}`, `Fluxo: ${f.fluxo}`, `Branch: ${f.branch}`, `Commit: ${f.commit}`, info.passo && `Passo que falhou: ${info.passo}`,
    info.resolvida && 'A execução mais recente deste fluxo passou. Confirme se ainda há algo a corrigir.', info.registro ? `\nRegistro:\n${info.registro}` : `Registro indisponível: ${info.motivo}`].filter(Boolean).join('\n');
}

/** Executa o que a pessoa acabou de aceitar. */
export async function runApprovedMail(run, { speak, openWindow, mail = {} }) {
  const d = { ...DEFAULTS, ...mail };
  if (run.tipo === 'agente') {
    const id = saveRequest({ projeto: run.projeto.name, objetivo: `Descobrir por que "${run.falha.fluxo}" falhou no GitHub Actions e propor a correção.`, dados: failureText(run.falha, run.info) });
    const { ok } = openWindow(['agente', '--pedido', id, '--no-sync'], run.projeto.path, 'new-window');
    await speak(ok ? `Abri o agente no ${run.projeto.name}, já com o erro. Ele mostra um plano antes de mudar qualquer coisa.` : 'Não consegui abrir a janela do agente.');
    return { action: ok ? 'done' : 'error' };
  }

  if (run.tipo === 'acesso') {
    const ok = await d.openLink(run.url);
    await speak(ok ? `Abri a página do ${run.site}. Se ela pedir mais alguma coisa, é com você: senha e código eu não digito.` : 'Não consegui abrir o navegador.');
    return { action: ok ? 'done' : 'error' };
  }

  const fail = async (text) => { await speak(text); return { action: 'error' }; };
  const contact = await d.contact({ waitMs: 90 * 1000 });
  if (contact !== 'conectada') return fail(contact === 'nao-abriu' ? 'Não achei o Thunderbird neste computador. Nada foi movido.' : 'O Thunderbird não respondeu. Nada foi movido. Tente de novo em um minuto.');
  // Outra exclusão em andamento: espera a vez
  for (const end = Date.now() + 60 * 1000; pendingOrder() && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  let order;
  try {
    order = run.tipo === 'desfazer' ? approveUndo(run.id) : run.tipo === 'lixeira' ? approveTrash(run.ids, run) : approveMove(run.ids.map((messageId) => ({ messageId })), { escolhido: run.escolhido });
  } catch (err) {
    return fail(err.message);
  }
  if (order.ids.length > 100) await speak(`Movendo ${n(order.ids.length)}, um instante.`);
  const limit = Date.now() + d.resultMs;
  while (order.estado === 'aprovada' && Date.now() < limit) {
    await new Promise((r) => setTimeout(r, 60));
    order = readOrder(order.id) ?? order;
  }
  if (order.estado === 'aprovada') return fail('O Thunderbird ainda está trabalhando nisso. Depois pergunte: como está a quarentena?');
  const moved = order.movidos?.length ?? 0;
  const stayed = order.ids.length - moved;
  if (!moved) return fail(`Nada foi movido. ${order.erro ? 'O Thunderbird relatou um erro.' : `Motivo: ${safeText(order.ignorados?.[0]?.motivo ?? 'não encontrei os e-mails', 80)}.`}`);
  if (run.tipo === 'mover') talkAbout({ quarentena: true });
  const gone = new Set((order.movidos ?? []).map(String));
  const bare = (id) => String(id).replace(/^<|>$/g, '');
  const uids = (run.uids ?? []).filter((_, i) => gone.has(run.ids[i]) || gone.has(bare(run.ids[i])));
  const text = {
    mover: `Pronto, ${n(moved)} na quarentena. Se for tudo lixo mesmo, diga: exclui tudo.`,
    lixeira: `Pronto, ${n(moved)} na lixeira.`,
    desfazer: `Pronto, ${n(moved)} de volta.`,
  }[run.tipo];
  await speak(`${text}${stayed ? ` ${stayed} ${stayed === 1 ? 'ficou onde estava' : 'ficaram onde estavam'}.` : ''}`);
  return { ...DONE, emails: { uids, desfeito: run.tipo === 'desfazer' } };
}

