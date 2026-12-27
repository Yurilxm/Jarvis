import { editDistance, matchIntent, normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { lastOpened, pcRequest } from './requests.js';
import { driveChat } from './chat-window.js';
import { doubled, FAMILY, nickKey, nickOf, plainPerson, rememberNick, senderOf, shownNick, spelled, teachRequest } from './contacts.js';
import { findPerson } from './who.js';
import { readChat } from './read-chat.js';
import { noteFailure } from '../voice/failures.js';
import { cutOrder, joinOrder, LITERAL, looksLikeOrderText, punctuate, writeMessage } from './message-text.js';
import { MINUTE, spokenHour, when } from './reminders.js';
import { cancelScheduled, changeScheduled, listScheduled, schedule } from './scheduled-messages.js';
import { drop, peek, put as keep, recall } from '../voice/context.js';

/**
 * Mensagem e ligação no WhatsApp e no Discord do computador. Nome e texto não
 * vão para a IA. Nada sai sem um "sim" dado depois de ver para quem, em qual
 * programa e o texto final (pedido do usuário: um pedido já foi enviado como recado).
 */
const NAMES = { whatsapp: 'WhatsApp', discord: 'Discord' };
const APP = /(?<!\p{L})(?:whats\s?app|whats|wpp|zap(?:\s?zap)?|discord)(?!\p{L})/iu;
const END = "(?=\\s+(?:e|é|n[oa]|pel[oa]|lá|aí|a[ií]|agora|amanh[ãa]|hoje|dia|depois|daqui|escrev\\p{L}*|escrit\\p{L}*|diz\\p{L}*|falando|pergunt\\p{L}*|avisando|se|como|quando|onde|qual|quais|quant[oa]s?|desej\\p{L}*|fala|que|com|mand\\p{L}*|envi\\p{L}*|coloc\\p{L}*|bot\\p{L}*|às|à|exatamente|meia[- ]noite|meio[- ]dia|por|pra|para|pro|aqui|de (?:voz|v[ií]deo))(?!\\p{L})|\\s*[,.:;!?]|\\s*$)";
const WHO = `(?:o |a |meu |minha )?([\\p{L}](?:[\\p{L}\\d_'-]|\\.(?=\\p{L}))*(?:\\s+(?!(?:e|n[oa]|pel[oa])\\s|(?:amanh[ãa]|hoje|dia|depois|exatamente|meia|às|à)(?!\\p{L}))[\\p{L}\\d](?:[\\p{L}\\d_'-]|\\.(?=\\p{L}))*){0,3}?)${END}`;
const TO = '(?:para|pra|pro|ao|à)';
const re = (s) => new RegExp(`(?<!\\p{L})${s}`, 'iu');
const HELLO = '(?:oi+|ol[áa]|opa|e a[íi]|bom dia|boa (?:tarde|noite)|tudo (?:bem|bom)(?: com voc[êe])?\\??|feliz \\p{L}+|parab[ée]ns|beij\\p{L}+|abra[çc]\\p{L}+|obrigad[oa]|valeu|saudades?|te amo)(?!\\p{L})';
const PERSON = [
  // "Manda pra minha mãe. O nome do contato é Marisa": vale o nome que veio depois
  re("nome (?:d[eo]l[ea] |d[eo] |d[eo] contato |d[eo] contato d[eo]l[ea] |que (?:est[áa]|t[áa]) salvo )?(?:l[áa] )?(?:é|e|est[áa]|t[áa])\\s+(?:como\\s+)?" + WHO),
  re("contato d[eo]l[ea],? (?:é |que é |a |o )?" + WHO),
  re(`conversa\\s+(?:que (?:eu )?(?:tenho|tem) )?(?:com|d[oae])\\s+${WHO}`),
  re(`(?:mensagem|msg|recado|texto|coisa|zap|whats\\s?app|oi|ol[áa]|ok|print|imagem|foto)\\s+(?:(?:l[áa]|agora|tamb[ée]m) )*(?:${TO}|com)\\s+${WHO}`),
  re(`(?:lig(?:a|ue|ar|ando)|telefon\\p{L}+|chamada|liga[çc][ãa]o|v[ií]deo\\s?chamada|call)(?: de (?:voz|v[ií]deo|[áa]udio))?(?: (?:no|pelo|na) (?:meu )?(?:whats\\s?app|zap|discord))?\\s+(?:${TO}|com|d[oa])\\s+${WHO}`),
  re(`${HELLO},?\\s+(?:l[áa] |a[íi] )?${TO}\\s+${WHO}`),
  re(`(?:fala|diz|avisa|escreve|mand|envi|pergunta|responde)\\p{L}*\\s+(?:l[áa] |a[íi] |tamb[ée]m )?(?:(?:no|pelo) (?:meu )?(?:whats\\s?app|zap|discord) )?(?:(?:${TO}|com|o|a)\\s+|(?=(?:minha|meu)\\s))${WHO}`),
];
const NOT_PERSON = /^mim\b|^(mim|ele|ela|eles|voce|gente|todos|todo mundo|computador|pc|celular|telefone|lanterna|microfone|jarvis|whats ?app|zap|discord|lixeira|agente|ia|email|e mail|projeto|branch|main|painel|som|musica|tela|minha|meu|casa|luz|agenda|calendario|base)$/;
const TEXT = [
  /["“”'‘]([^"“”]{1,1500})["“”'’]\s*(?:pr[ao]|para)?.{0,30}$/su,
  re('(?:(?:que (?:est[áa]|esteja) )?escrit[oa]|escrevendo|dizendo|falando|desejando|perguntando|avisando|com (?:o texto|a mensagem|a frase))\\s*:?\\s+(?:assim:? |que |o seguinte:? )?(.+)$'),
  /:\s*(.+)$/su,
  re("(?:fala|diz|avisa|pergunta|escreve|manda|responde)\\p{L}*\\s+(?:para|pra|pro|ao|à|o|a|(?=(?:minha|meu)\\s))\\s*.{2,60}?\\s+que\\s+(.+)$"),
  /(?:^|[.!?,]\s+|\s+(?=e\s))(?:e\s+)?(?:fala|fale|diz|diga|escreve|escreva)(?:\s+(?:assim|s[óo]|l[áa]|isso|que(?!\s+voc)))?[,:]?\s+(?!(?:com|para|pra|pro|que voc)\b)([^.]+(?:\.\s*[^.]+)*)\.?$/iu,
  // "Pergunta pro meu irmão se ele vem"
  re('pergunt\\p{L}*\\s+(?:l[áa] )?(?:para|pra|pro|ao|à|o|a)\\s+[^.?!]{2,40}?\\s+((?:se|como|quando|onde|que horas?|que dia|qual|quais|quant[oa]s?|por ?qu[eê]|o qu[eê]|quem)\\s.+)$'),
  re('(?:mand|envi)\\p{L}*\\s+(?:l[áa] )?((?!(?:uma? )?(?:mensagem|msg|recado)|isso|ess[ea]|l[áa]\\s)[\\p{L}]+(?:\\s+[\\p{L}]+){0,3}?)\\s+(?:l[áa] |a[íi] )?(?:para|pra|pro|ao)\\s+(?!ele|ela|mim).+$'),
  re('(?:e\\s+)?(?:coloc\\p{L}*|escrev\\p{L}*|digit\\p{L}*|bot\\p{L}*|mand\\p{L}*|envi\\p{L}*|fal\\p{L}*|diz\\p{L}*|respond\\p{L}*)\\s+((?!(?:uma? )?(?:mensagem|msg)|(?:l[áa] )?(?:para|pra|pro|ao)\\s)[^.!?]+?)\\s+(?:l[áa] |a[íi] )?(?:para|pra|pro|ao)\\s+(?:ele|ela|eles|elas)(?!\\p{L}).*$'),
  // "Manda lá pra ela um tudo bem com você? Tô aqui"
  re('(?:mand|envi)\\p{L}*\\s+(?:l[áa] |a[íi] )?(?:para|pra|pro) (?:ele|ela|mim)\\s+(?!(?:uma? )?(?:mensagem|msg|recado)|(?:para|pra|pro|no|na|que|l[áa]|a[íi]|por|agora)(?!\\p{L}))(.+)$'),
];
// "Agora manda lá pra ele. Você é um bundão."
TEXT.splice(-1, 0, re('(?:mand|envi)\\p{L}*\\s+(?:l[áa] |a[íi] )?(?:para|pra|pro) (?:ele|ela)\\s*[.:;!]\\s+(.+)$'));
export const PANEL_IMAGE = /\b(on ?-?board|onibord|dashboard|painel|interface|jarvis)\b/;
const CALL = /\b(lig(a|ar|ue|ando)|telefon\w+|chamada|ligacao|video ?chamada|call)\b/;
const WRITES = /\b(mensagem|msg|recado|escrev\w*|escrit\w*|mand\w*|envi\w*|diz|dizendo|fala|falando|avisa\w*|respond\w*|pergunt\w*|coloc\w*|digit\w*|bot[ae]\w*)\b/;
const WAIT_MS = 60000;

let waiting = null;
/** Última pessoa e programa: "manda outra pra ele". */
const spoke = () => peek('pessoa');
/** O recado pedido por último, enviado ou não. */
let draft = null;
const RECENT_MS = 10 * 60 * 1000;
/** O mesmo recado para a mesma pessoa logo em seguida costuma ser eco ou engano. */
const REPEAT_MS = 5 * 60 * 1000;
/** O último envio pedido, confirmado ou não: "você não enviou" fala dele. */
const lastSent = () => { const l = peek('envio'); return l.pedido ? l : null; };
/** Falou-se desta pessoa em outro lugar, como nas notificações do celular: "agora visualiza" é dela. */
export const noteChatPerson = (nome, app = 'whatsapp', now = Date.now()) => keep('pessoa', { app, nome }, now);
export const forgetChat = () => { waiting = null; draft = null; drop('pessoa', 'envio', 'enviada', 'reacao'); };
const flat = (s) => normalize(String(s ?? '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clock = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** O microfone ouviu "Stone" no lugar de "Estou on": o mesmo recado, com um pedaço do meio trocado por algo de som parecido. */
export function noisyCopy(sent, heard) {
  const a = flat(sent).split(' '); const b = flat(heard).split(' ');
  let start = 0; while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  let end = 0; while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [x, y] = [a, b].map((l) => l.slice(start, l.length - end).join(''));
  if (!x && !y) return true;
  if (/\d/.test(x + y) || start + end < 3 || start + end < Math.max(a.length, b.length) - start - end) return false;
  const [kx, ky] = [x, y].map(soundKey);
  const size = Math.max(kx.length, ky.length);
  return Math.min(kx.length, ky.length) >= 4 && editDistance(kx, ky) / size < 0.45;
}
const pattern_ = /\bnome\b|\bcontato\b/i;
/** "Caramba!" depois de "Para quem?" não é o nome de ninguém. */
const EXCLAIM = /^(caramba|nossa|poxa|puxa|droga|eita|opa|uau|ue|aff|credo|meu deus|que isso|serio|legal|beleza|obrigad[oa]|valeu|calma|espera|ta|ok|hum+|ah|oi|ola|alo)( \w+)?$/;
/** "O Bruno, ele me mandou mensagem, manda pra ele…": quem escreveu é quem recebe. */
const WROTE = /(?<!\p{L})(?:(?:[oa]|meu|minha)\s+)?(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)*|pai|m[ãa]e|irm[ãa]o?|v[óô]|av[óô]|ti[oa]|prim[oa]),?\s+(?:(?:ele|ela),?\s+)?(?:acabou de )?me (?:mand|envi|escrev|respond)\p{L}*/u;
const VAGUE = /^(uma|um|outra|alguma|algum) (certa |certo )?(pessoa|amig[oa]|contato|cara|alguem)$|^(alguem|pessoa|(certa|determinada) pessoa)$/;
/** "Manda a mensagem que eu falei": o texto é o de antes. */
const SAME_TEXT = /\b(que (eu )?(te )?(falei|disse|pedi|mandei)|ess[ea] (mensagem|recado|texto)|(ess[ea] )?mesm[oa] (mensagem|recado|texto|coisa)|aquela mensagem)\b|\b(mand|envi)\w* (isso |ela |ele )?tambem (para|pra|pro) |\b(mand|envi)\w* (isso |ela |ele )?(para|pra|pro) .{2,40} tambem$/;
/** O texto de antes, letra por letra: o que ainda não saiu, se é mais novo; senão, o último enviado. */
function sameText(known, now) {
  const sent = recall('enviada', now);
  const open = draft && !draft.enviado && now - draft.at < RECENT_MS && draft.at > (sent?.at ?? 0) ? draft : null;
  const texto = known.texto ?? open?.texto ?? sent?.texto;
  return texto ? { texto, literal: true, ...(texto === sent?.texto && sent.partes ? { partes: sent.partes } : {}) } : {};
}
const SCHEDULED = /\b(mensage(m|ns)|recados?)\b.*\b(agendad|programad)\w*|\b(agendad|programad)\w* .*\bmensage(m|ns)\b/;
const PLAN = /\b(agend(a|ar|e|ando)|program(a|ar|e|ando))\b/;
const TIME = new RegExp(`(?<!\\p{L})(?:exatamente |bem )?(?:(?:[àa]s?|para as?|pras?) )?(?:(?:meia[- ]noite|meio[- ]dia)(?: e ${MINUTE})?|\\d{1,2}(?:h\\d{0,2}|:\\d{2}| horas?))(?: em ponto)?(?: da (?:manh[ãa]|tarde|noite))?(?!\\p{L})`, 'giu');
const IMAGE = /\b(print|screenshot|captura de tela|foto da (minha )?tela|imagem d[oa] (tela|painel|jarvis))\b/;
const picture = (t) => (PANEL_IMAGE.test(t.replace(/^jarvis /, '')) ? 'painel' : /\b(tir\w+|bat[ae]\w*|captur\w+|faz|fazer|agora)\b/.test(t) || !/\bultim[oa]\b/.test(t) ? 'tela' : 'ultimo');
/** "Está vendo esse 'norte zx'?" */
const POINTED = /(?:vendo|olha|ess[ea]|est[ea]|aquel[ea]|chamad[oa]|nome(?: d[eo]l[ea])? (?:é|e))\s+(?:(?:ess[ea]|est[ea]|aquel[ea]|[oa]|contato|pessoa|cara|usu[áa]rio)\s+)*["“”'‘]([^"“”'’]{2,40})["“”'’]/iu;

const tidy = (s) => String(s).replace(/\s+/g, ' ').trim()
  .replace(/[\s,]+(?:por favor|(?:l[áa] )?(?:no|pelo) (?:meu )?(?:whats\s?app|zap|discord)|(?:pra|para) (?:mim|ele|ela))[.!]?$/iu, '')
  .replace(/^(?:um|uma)\s+(?=(?:ok|oi|ol[áa]|tudo|bom|boa|feliz|opa|e a[íi])(?!\p{L}))/iu, '').replace(/,?\s+p[áa][.!]?$/iu, '').replace(/(?<![.])\.$/, '').trim();

const GREETS = re(HELLO);
/** "Manda um oi lá" → "oi". Só quando é claramente uma ordem ao Jarvis, e não o próprio recado. */
const ORDER = new RegExp(`^(?:e\\s+|ent[ãa]o\\s+)*(?:(?:mand|envi|escrev|coloc|bot|fal|diz|dig)\\p{L}*)\\s+(?:((?:(?:l[áa]|a[íi]|s[óo]|assim|que|(?:para|pra) (?:ela|ele|mim))\\s+)+)|(?=(?:uma?\\s+)?${HELLO}))(.+)$`, 'iu');
const bare = (s) => { const m = String(s).match(ORDER); return m ? tidy(m[2].replace(/\s+(?:l[áa]|a[íi])?(?:\s*(?:pra|para) (?:ela|ele))?[.!]?$/iu, '')) : s; };
/** "Ué, você não enviou não", "não chegou", "mandou mesmo?" */
const DOUBT = /\b(nao (foi )?(enviou|mandou|chegou|apareceu|saiu|enviada|foi)|nao (ta|esta) (la|aparecendo)|(enviou|mandou|chegou) mesmo|^(voce |ja )*(enviou|mandou)( (a|essa|minha) mensagem)?( (pra|para) (ela|ele))?$)\b/;
const DOUBT_MS = 15 * 60 * 1000;
/** "Verifica se realmente você respondeu", "vê se a mensagem foi enviada", "você respondeu o Rafael?". */
const SENT_IT = '(?:respondeu|enviou|mandou|escreveu)';
const SURE = '(?:realmente |mesmo |ja |de fato |de verdade )*';
const VERIFY = new RegExp(`\\b(?:verifi\\w+|confer\\w+|confirm\\w+|chec\\w+|ve|ver|veja|olh\\w+)(?: (?:ai|la|pra mim|para mim))* se ${SURE}(?:(?:voce|vc|ce) ${SURE}${SENT_IT}\\b(?! (?:o |a |um |uma )?(?:e ?mail|commit|print|foto))|(?:a |essa |minha |aquela |sua )*(?:ultima )?(?:mensagem|resposta) ${SURE}(?:foi|chegou|saiu)\\b|(?:foi|ta|esta) ${SURE}(?:enviad|mandad)[oa]\\b)|^(?:voce|vc|ce) ${SURE}${SENT_IT}(?: mesmo| de verdade)?(?: (?:pra|para|pro|[oa]) [\\p{L} ]{2,40})?$|^qual (?:foi |e )?a ultima (?:mensagem|resposta) que (?:voce|vc) ${SENT_IT}\\b`, 'u');
/** "Ele já leu?", "vê se ele visualizou a mensagem". */
const WAS_READ = /^(?:(?:verific|confer|ve|veja|sabe|olha)\w* (?:pra mim |para mim )?se )?(?:ele|ela|[oa] \p{L}+) (?:ja )?(?:leu|visualizou|viu)(?: (?:a |minha |essa )*(?:mensagem|recado))?$/u;
const UNSEND = /\b(?:apag|exclu|delet|desfa[zc]|remov)\w* (?:(?:[oa]|ess[ea]|est[ea]|aquel[ea]|ultim[oa]|minha) )*(?:mensagem|recado|envio)\b/;
const NEWS = /\bnotificac\w+\b|\b(mensage(m|ns)|recados?)\b.*\b(pendente|nao lida|chegou|chegaram)\w*|\b(tem|chegou|recebi)\b.*\bmensage(m|ns)\b/;
const OTHER = /\b(e ?mails?|commit\w*|branch|main|projetos?|arquivos?|relatorio|tarefas?|issue|notion|agenda|lembrete|quarentena|lixeira|agente|codigo|merge|pr)\b/;

/** "Só abre a conversa dela que eu mesmo vou escrever": é ordem ao Jarvis, nunca recado. */
const MYSELF = /\b(?:so|apenas|somente) (?:(?:quero|preciso) (?:que (?:voce )?)?)?abr\w*\b|\babr\w* (?:so |apenas )?(?:a |essa )?conversa\b.*\beu\b|\beu (?:mesm[oa] )?(?:que )?(?:vou |quero )?(?:escrev\w+|digit\w+)\b|\b(?:deixa|deixe) (?:que )?eu (?:escrev|digit|mand)\w*|\bnao (?:precisa |e pra |e para )?(?:mand|envi|escrev)\w* nada\b/;
const SHOW_CHAT = /\b(?:coloc|bot|mostr|abr)\w* (?:so |ai |la )*(?:a |essa )?conversa\b/;
/** A pessoa mostrou onde o recado começa: aspas, dois-pontos, "dizendo", "fala que"; ou quase: vírgula, um cumprimento, "manda cheguei pra Ana". @returns {'certo'|'quase'|''} */
function marked(text, texto) {
  const said = String(text);
  if (/["“”]/.test(said)) return 'certo';
  const at = said.toLowerCase().indexOf(texto.toLowerCase().replace(/[.!?]+$/, '').slice(0, 12));
  const head = at < 0 ? said : said.slice(0, at);
  if (/:\s*$|(?<!\p{L})(?:dizendo|falando|escrevendo|perguntando|avisando|desejando|escrit[oa])(?!\p{L})[^.!?]*$/iu.test(head)) return 'certo';
  if (/(?<!\p{L})(?:fal[ae]|diz|diga|avis[ae]|pergunt[ae]|escrev[ae]|respond[ae]|mand[ae])(?!\p{L})[^.!?]*(?<!\p{L})que\s*$/iu.test(head)) return 'certo';
  const tail = at < 0 ? '' : said.slice(at + texto.replace(/[.!?]+$/, '').length);
  return new RegExp(`^${HELLO}`, 'iu').test(texto) || /,\s*$/.test(head) || /^[\s,]+(?:l[áa] |a[íi] )?(?:para|pra|pro|ao)(?!\p{L})/iu.test(tail) ? 'quase' : '';
}

/** @returns {{ acao: 'enviar'|'ligar'|'abrir'|'imagem'|'sair'|'desistir', app: 'whatsapp'|'discord', nome?: string, texto?: string, video?: boolean }|null} */
export function chatRequest(text, now = Date.now()) {
  // Do cartão "Mensagens": o nome já é o do contato, letra por letra
  const card = String(text).match(/^abre a conversa com “([^“”]{1,80})” no (WhatsApp|Discord)$/);
  if (card) return { acao: 'abrir', app: card[2].toLowerCase(), nome: card[1], exato: true };
  const answered = waiting?.pedido.texto;
  const r = understand(text, now);
  if (r?.literal) return r;
  if (r?.acao === 'enviar' && (!r.texto || r.texto !== answered)) {
    const how = r.texto ? marked(text, r.texto) : '';
    const said = normalize(String(text));
    if (how !== 'certo' && (MYSELF.test(said) || (!r.texto && SHOW_CHAT.test(said)))) return { acao: 'abrir', app: r.app, ...(r.nome ? { nome: r.nome } : {}), ...(r.livre ? { livre: true } : {}), ...(r.apelido ? { apelido: r.apelido } : {}) };
    if (r.texto && !how) r.fraco = true; // antes de mandar, a IA lê a frase inteira
  }
  // O recado que já estava pronto (só faltava o nome) não é escrito de novo
  if (!r?.texto || r.acao !== 'enviar' || r.texto === answered) return r;
  if (!LITERAL.test(String(text))) r.texto = cutOrder(r.texto, marked(text, r.texto) === 'certo');
  const sent = recall('enviada', now);
  // Repetiu para outra pessoa o que acabou de mandar, e o microfone errou um pedaço: vale o texto que já estava certo
  if (sent && !LITERAL.test(String(text)) && !similarNames([sent.nome], r.nome ?? '').hits.length && noisyCopy(sent.texto, r.texto)) return { ...r, texto: sent.texto, partes: sent.partes, fraco: undefined, duvida: r.duvida || flat(sent.texto) !== flat(r.texto) };
  const w = writeMessage(r.texto, { dito: String(text), nome: r.nome, apelido: r.apelido });
  return { ...r, ...w };
}

/** O microfone ouve "Fala e aí, mano" como "Fala aí, aí, mano" ou "Fala I aí". */
const greeted = (s) => s.replace(/(?<!\p{L})(fal[ae]|diz|diga|escreve|manda)[\s,]+["“']?(?:e|é|i|a[íi])[\s,]+a[íi](?!\p{L})[\s,]*/giu, '$1 e aí, ');

/** "Você esqueceu o 'e aí'. Fala 'e aí, mano'", logo depois de enviar. */
function forgotten(text, now) {
  const last = lastSent();
  if (!last?.enviado || now - last.at > 5 * 60 * 1000) return null;
  const said = stripWakeWord(String(text)).trim();
  if (!/(?<!\p{L})(?:esqueceu|faltou|esqueceste)(?!\p{L})/iu.test(said) || /\b(e-?mail|agenda|lembrete)\b/i.test(said)) return null;
  const texto = said.match(/(?<!\p{L})(?:fal[ae]|diz|diga|manda|escreve|coloca|bota)\s+["“']([^"”']{1,300})["”']/iu)?.[1] ?? said.match(/(?:esqueceu|faltou)\s+(?:de\s+(?:falar|mandar|colocar|escrever|dizer|botar)\s+)?(?:[oa]\s+)?["“']([^"”']{1,300})["”']/iu)?.[1]
    ?? said.match(/(?:esqueceu|faltou)\s+(?:de\s+(?:falar|mandar|colocar|escrever|dizer|botar)\s+)(?:[oa]\s+)?([^.?!]{2,200})/iu)?.[1];
  return texto ? { acao: 'enviar', app: last.pedido.app, nome: last.pedido.nome, certo: true, texto: punctuate(texto.replace(/[,.\s]+$/, '')), duvida: true } : null;
}

/** "Abre a conversa com a Ana e liga o áudio pra eu gravar": o Jarvis só aperta o botão; quem fala e envia é a pessoa. */
function audioRequest(text, now) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  const place = APP.test(said) || /\b(conversa|contato)\b/.test(t);
  const voice = /\b(audios?|(mensagem|recado) de voz)\b/.test(t);
  if (!(voice && /\b(grav\w*|mand[aeo]r?|envi[aeo]r?|envie|(lig|abr|inici|comec)\w* (o |um )?audio)\b/.test(t)) && !(place && /\bgrav(ar|a|e)\b/.test(t))) return null;
  if (/\b(me (mand|envi)(ou|aram)|mandou|enviou|transcrev\w*|ouv\w*|escut\w*|tela|video|volume|celular|telefone|dizendo|falando|escrito|agente|tarefas?|e-?mails?)\b|^nao\b/.test(t) || /:\s*\S/.test(said)) return null;
  const app = /discord/.test(t) ? 'discord' : 'whatsapp';
  // Os moldes de nome conhecem "mensagem para fulano"
  const plain = said.replace(/(?<!\p{L})(?:mensagem|recado) de voz|(?<!\p{L})[áa]udios?(?!\p{L})/giu, 'mensagem').replace(/(?<!\p{L})grav(?:ar|a|e)(?!\p{L})/giu, 'manda').replace(/\s+(?:l[áa] )?(?:n[oa]|pel[oa]) (?:meu )?(?:whats\s?app|whats|zap|discord)(?!\p{L})/iu, '');
  let nome;
  for (const p of PERSON) { const who = plain.match(p)?.[1]?.trim(); if (!nome && who && !NOT_PERSON.test(normalize(who)) && !/^(eu|voce|alguem|uma?)\b|\b(mand|mensagem)/.test(normalize(who))) nome = who; }
  if (!nome && /\b(consegue|pode|poderia|tem como|da para|se eu pedir)\b/.test(t)) return { acao: 'como-gravar', app };
  return { acao: 'gravar', app, ...(nome ? { nome } : {}) };
}

/**
 * "Pra minha avó, no contato dela tá salvado Ana": o destino é a Ana, e o Jarvis
 * aprende quem é "avó". Só antes do recado: "falando que o nome dele tá escrito errado" é texto.
 */
const SAVED_AS = /((?:para|pra|pro|ao|à)\s+(?:(?:a|o)\s+)?)(minha|meu)?\s*(\p{L}[\p{L}' ]{1,30}?)\s*[,.;]?\s+(?:(?:e|que)\s+)?(?:(?:n?[oa]|l[áa])\s+)?(?:(?:nome|contato)\s+)?(?:(?:d[eo]l[ea]|d[eo]|ela|ele)\s+)?(?:(?:contato|nome)\s+)?(?:d[eo]l[ea]\s+)?(?:l[áa]\s+)?(?:que\s+)?(?:est[áa]|t[áa]|[ée]|ficou)\s+(?:(?:salv(?:o|a|ad[oa])|escrit[oa]|gravad[oa]|registrad[oa]|cadastrad[oa]|anotad[oa])(?:\s+(?:como|com o nome(?: de)?|por))?|como|com o nome(?: de)?)\s+(?:[oa]\s+)?["“']?(\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2})["”']?(?!\p{L})/iu;
function savedAs(said) {
  const m = said.match(SAVED_AS);
  if (!m || !/^\p{Lu}/u.test(m[4]) || /(?<!\p{L})(?:dizendo|falando|que|fala|diz)(?!\p{L})|:/iu.test(said.slice(0, m.index))) return null;
  // "Ana Manda": a palavra seguinte pode ser a ordem, com maiúscula depois do ponto
  const nome = m[4].replace(/\s+(?:Fala|Manda|Diz|Escreve|Envia|Oi|Ol[áa])$/u, '');
  const rest = said.slice(m.index + m[0].length - (m[4].length - nome.length));
  return { said: `${said.slice(0, m.index)}${m[1]}${nome}${rest}`, quem: m[3].match(FAMILY)?.[1] };
}
/** "Pra Ana. Fala. Oi, vó" e "pra Ana, manda... manda... Oi, vó": o recado começa depois. */
const stutter = (said) => said.replace(/((?:para|pra|pro|ao)\s+(?:(?:minha|meu|a|o)\s+)?\p{L}[\p{L}' ]{1,40}?)\s*[.,…?!]+\s*(?:(?:e\s+)?(?:quero que (?:voc[êe] )?)?(?:manda|mande|fala|fale|diz|diga|escreve|escreva)(?:\s+(?:assim|s[óo]|l[áa]|(?:pra|para) (?:ela|ele)))*\s*[.…,:]+\s*)+(?=\S)/iu, '$1: ');

/** "Visualiza a mensagem da minha mãe": entra na conversa e sai, só para tirar a marca de não lida. */
const VIEW = /\b(?:[vt]i[sz]ualiz\w*|marc\w* (?:.{1,40} )?(?:como|de) (?:lid|vist|visualizad)\w*)\b/;
function viewRequest(text, now) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (!VIEW.test(t) || /^nao\b|\bnao (?:e para |e pra )?(?:visualiz|marc)|\b(?:e ?mails?|projetos?|arquivos?|tela|imagem|foto|pdf|site|agenda|tarefas?|commits?|notificac\w+|readme|codigo|branch|como (?:eu )?visualiz\w*)\b/.test(t)) return null;
  const app = /discord/.test(t) ? 'discord' : 'whatsapp';
  const nome = senderOf(said);
  if (nome) return { acao: 'ver', app, nome };
  const recent = spoke();
  const fresh = recent.nome && now - recent.at < 5 * 60 * 1000;
  if (fresh) return { acao: 'ver', app: recent.app ?? app, nome: recent.nome };
  return /\b(?:mensage(?:m|ns)|conversa|recados?|whats\w*|zap|discord)\b/.test(t) ? { acao: 'ver', app } : null;
}

/** "Curte a última mensagem do Bruno, coloca um coraçãozinho": reage à última mensagem recebida. */
const REACTIONS = [[/\bcora[cç]\w*|\bamei\b|\bama\b/, '❤️'], [/\bris[oa]\w*|\brindo\b|\brir\b|\bk{2,}\b|\b(?:ha){2,}\b|\bengracad\w*/, '😂'], [/\bsurpres\w*|\buau\b|\bespant\w*|\btrist\w*|\bchor\w*|\brez\w*|\bamem\b|\borac\w*|\bmaos? junt\w*/, null], [/\bjoinha\b|\bmaozinha\b|\bcurt\w*|\bpositiv\w*|\blike\b/, '👍']];
const FACE = '(?:cora[cç]\\w*|joinha|maozinha|ris\\w*|carinha|like|curtida|reac\\w+)';
export function reactRequest(text, now) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (/["“”:]/.test(said) || /^nao\b|\bnao (?:e para |e pra )?(?:curt|reag)|^(?:como|por ?que)\b|\b(?:youtube|video|instagram|post|filme|musica|e ?mails?|discord|curtiu|reagiu|tv|televisao)\b/.test(t)) return null;
  const onMessage = /\b(?:mensage(?:m|ns)|recado|audio|foto|figurinha)\b/.test(t);
  const verb = /\b(?:curt(?:e|ir|a)|reag(?:e|ir|a))\b/.test(t);
  const put = new RegExp(`\\b(?:coloc|bot|deix|poe|por|mand|troc|mud|d[ae])\\w* (?:la |ai |pra mim |agora )*(?:para |pra |por )?(?:um |uma |o |a )?${FACE}\\b`).test(t);
  const known = REACTIONS.find(([re]) => re.test(t));
  const emoji = known ? known[1] : '👍';
  // "Agora bota um coraçãozinho", logo depois de reagir: é na mesma mensagem
  const reacted = peek('reacao');
  const recent = spoke();
  const again = now - reacted.at < 5 * 60 * 1000 && t.split(' ').length <= 12 && (put || verb) && !/\b(?:para|pra|pro) (?!mim\b)(?:[oa] |minha |meu )?(?!cora|joinha|ris|maozinha|carinha)\p{L}+/u.test(t);
  if (!verb && !(put && onMessage && /\bn[ao]s?\b/.test(t)) && !again) return null;
  const who = senderOf(said) ?? said.match(/(?<!\p{L})(?:mensagem|recado|[áa]udio|foto|figurinha)\s+(?:que\s+)?d[aeo]\s+((?:(?:minha|meu)\s+)?[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]*){0,2})/u)?.[1]
    ?? said.match(/(?<!\p{L})que\s+(?:[oa]\s+)?((?:(?:minha|meu)\s+)?[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]*){0,2})\s+(?:(?:me|j[áa]|tinha|acabou de|tem)\s+)*(?:mand|envi|escrev)/u)?.[1]?.replace(/^(?:minha|meu)\s+/i, '');
  if (who && !/^(?:ele|ela|dele|dela|eu)$/i.test(who)) return { acao: 'reagir', app: 'whatsapp', nome: who, emoji };
  if (again) return { acao: 'reagir', app: 'whatsapp', nome: reacted.nome, emoji };
  if (!onMessage) return null;
  return { acao: 'reagir', app: 'whatsapp', emoji, ...(recent.nome && recent.app !== 'discord' && now - recent.at < 5 * 60 * 1000 ? { nome: recent.nome } : {}) };
}

/** "Acha um parceiro meu chamado Bruno no WhatsApp". */
function seek(text, now) {
  const said = stripWakeWord(String(text)).trim();
  const plain = plainPerson(said);
  const nome = (plain.match(/(?<!\p{L})[Aa]br\p{L}*\s+(?:(?:pra|para) mim\s+)?(?:l[áa]\s+)?(?:a\s+)?conversa\s+(?:com|d[aeo])\s+(?:[oa]\s+)?((?:(?:minha|meu)\s+)?(?:\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2}|pai|m[ãa]e|irm[ãa]o?|av[óô]|ti[oa]))(?=\s*[.,!?]|\s+(?:n[oa]|l[áa]|pra|para|a[íi])(?!\p{L})|$)/u)
    ?? plain.match(/(?:[Aa]ch|[Pp]rocur|[Ee]ncontr)\p{L}*\s+(?:(?:pra|para) mim\s+)?(?:meu,?\s+)?(?:[oa]\s+)?(?:(?:contato|conversa)\s+(?:d[aeo]\s+|com\s+)?(?:[oa]\s+)?)?(\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2})(?=\s*[.,!?]|\s+(?:n[oa]|l[áa]|pra|para|a[íi])(?!\p{L})|$)/u))?.[1];
  const t = normalize(said);
  if (!nome || /\b(?:\w*gpt|gemini|claude|ia)\b/.test(normalize(nome)) || NOT_PERSON.test(normalize(nome)) || WRITES.test(t) || !(APP.test(said) || plain !== said || /\b(?:contato|conversa)\b/.test(t)) || /\b(?:google|youtube|site|e ?mails?|projeto|arquivo|pasta|tv|televisao|filme|serie)\b/.test(t)) return null;
  const app = /discord/.test(t) ? 'discord' : 'whatsapp';
  return { acao: 'abrir', app, nome, ...(APP.test(said) ? {} : { livre: true }) };
}

function understand(text, now) {
  const found = reactRequest(text, now) ?? viewRequest(text, now) ?? seek(text, now);
  if (found) return found;
  text = plainPerson(text);
  const audio = audioRequest(text, now);
  if (audio) return audio;
  const saved = savedAs(stripWakeWord(String(text)).trim());
  if (saved) {
    const r = understand(saved.said, now);
    return r?.nome && saved.quem ? { ...r, apelido: nickKey(saved.quem) } : r;
  }
  text = stutter(/["“”]/.test(String(text)) ? String(text) : joinOrder(text));
  const missed = forgotten(text, now);
  if (missed) return missed;
  // "Para o... pro... pra uma pessoa": quem fala procura a palavra
  const said = placed(doubled(greeted(stripWakeWord(String(text)).trim()))).replace(/\b(?:(?:pro|pra|para o|para a|para|ao)\s*(?:\.{2,}|…|,)\s*)+(?=(?:pro|pra|para|ao)\b)/giu, '')
    .replace(/\b(pr[ao]|para o|ao|do|com o) (?:meu )?contato (?=\p{L})/giu, '$1 ')
    .replace(/\b(?:pra|para) mim,?\s+(?:l[áa]\s+)?(?=(?:pra|para|pro|ao)\s+\p{L})/giu, '') // "manda pra mim, pra Ana"
    .replace(/\b(?:pra|para|pro) (?:ela|ele),?\s+(?:l[áa]\s+)?(?=(?:pra|para|pro|ao)\s+\p{L})/giu, '')
    .replace(/\b(?:pra|para) mim mesm[oa](?: (?:l[áa] )?no meu contato(?: pessoal)?)?\b/giu, 'para eu');
  const t = normalize(said);
  const taught = teachRequest(text);
  // Respondendo "como essa pessoa está salva?", continua o recado
  if (taught?.length === 1 && waiting?.falta === 'nome' && now - waiting.at < WAIT_MS) return { ...waiting.pedido, nome: taught[0][1], apelido: taught[0][0] };
  if (taught) return { acao: 'aprender', app: 'whatsapp', pares: taught };
  const last = lastSent();
  if (last && now - last.at < DOUBT_MS && DOUBT.test(t) && !/\b(isso|esse|essa|email|e mail)\b(?! mensagem)/.test(t) && t.split(' ').length <= 12) return { acao: 'conferir', app: last.pedido.app };
  if (!OTHER.test(t) && t.split(' ').length <= 16) {
    const ask = t.replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (VERIFY.test(ask) && !/\b(?:agendad|celular|telefone)\w*/.test(ask)) {
      const quem = said.match(new RegExp(`(?<!\\p{L})(?:respondeu|enviou|mandou|escreveu)\\s+(?:mesmo\\s+)?(?:(?:pra|para|pro|ao)\\s+)?(?:[oa]\\s+)?(\\p{Lu}[\\p{L}'-]*(?:\\s+\\p{Lu}[\\p{L}'-]*){0,2}|(?:minha |meu )?${FAMILY.source})`, 'u'))?.[1];
      return { acao: 'conferir', app: last?.pedido.app ?? 'whatsapp', ...(quem ? { nome: quem } : {}) };
    }
    const out = recall('enviada', now);
    if (out && WAS_READ.test(ask)) return { acao: 'lida', app: out.app };
    if ((out || /\b(?:voce|vc) (?:enviou|mandou)\b|\b(?:whats\w*|zap|discord)\b/.test(ask)) && UNSEND.test(ask) && !SCHEDULED.test(ask) && !/^nao\b/.test(ask)) return { acao: 'apagar', app: out?.app ?? 'whatsapp' };
  }
  if (waiting && now - waiting.at < WAIT_MS) {
    const { falta, pedido, opcoes = [], denovo } = waiting;
    // Não achou da primeira vez: a frase seguinte pode ser só o nome certo, ou já outro assunto
    const other = denovo && (/^(que|qual|quais|quem|quant\w+|quando|como|onde)\b/.test(t) || !/\bnome\b|\bsalv[oa]\b|^(e|eh) /.test(t) && (t.split(' ').length > 3 || APP.test(said) || CALL.test(t) || WRITES.test(t) || matchIntent(said).intent || pcRequest(said)));
    // "Nenhum desses três, é o Felipe com dois L's": é outra pessoa, e o recado é o mesmo
    const another = opcoes.length && spelled(said).match(/^(?:[Nn]enhum\p{L}*|[Nn][ãa]o)(?!\p{L}).*?(?<!\p{L})(?:[éeÉE]|[Qq]uero|[Ss]eria|[Pp]rocuro)\s+(?:para |pra |pro |[oa] )*(\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2})[.!]?$/u)?.[1];
    if (another) return { ...pedido, nome: another, certo: false };
    if (/^(nao|cancela\w*|deixa( pra la| quieto)?|esquece|nenhum\w*)\b|^para$/.test(t)) return { acao: 'desistir', app: pedido.app };
    if (falta === 'texto') return { ...pedido, limpo: true, texto: bare(tidy(TEXT.at(-1).test(said) ? said.match(TEXT.at(-1))[1] : said)) };
    if (falta === 'nome' && !other && !said.match(POINTED)) {
      const nome = tidy(spelled(plainPerson(`com ${said}`).replace(/^com /, ''))).replace(/\s+(?:é|eh|e) (?:[oa] )?(?:nome d[eo] )?(?:meu )?(?:pr[óo]prio )?contato$/iu, '').replace(/^(?:[oa] )?(?:meu )?contato (?:é|eh|e|chama|se chama)\s+/iu, '').replace(/^(?:(?:o )?nome (?:d[eo]l[ea] |d[eo] contato )?(?:[ée]|est[áa])\s+)/iu, '').replace(/^(?:(?:é|e|para|pra|pro|ao|com|o|a|d[aeo]|manda|liga)\s+)+/iu, '').replace(/[?!.]+$/, '');
      if (nome && !EXCLAIM.test(normalize(nome)) && nome.split(' ').length <= 4 && !NOT_PERSON.test(normalize(nome))) return { ...pedido, nome };
    }
    const order = t.match(/^(?:e |o |a )*(primeir|segund|terceir|quart|ultim)[oa]\b/)?.[1];
    const picked = order ? opcoes.at({ primeir: 0, segund: 1, terceir: 2, quart: 3, ultim: -1 }[order]) : opcoes.find((n) => normalize(n) === t.replace(/^(e )?(o|a|com o|com a|para o|para a) /, '')) ?? closest(opcoes, t);
    if (picked) return { ...pedido, nome: picked, certo: true };
  }
  if (SCHEDULED.test(t)) {
    const quem = said.match(/[Aa]gendad\p{L}*\s+(?:para|pra|pro|d[aeo])\s+(?:[ao]\s+)?(\p{L}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)*)/u)?.[1];
    const nome = quem && !/^(as|hoje|amanha|dia|meia|meio|depois|segunda|terca|quarta|quinta|sexta|sabado|domingo|mim|whats\w*)\b/.test(normalize(quem)) ? { nome: quem } : {};
    if (/\b(cancel|apag|exclu|tir|remov|desmarc)\w*/.test(t)) return { acao: 'desmarcar', app: 'whatsapp', ...nome, ...(/\b(todas|tudo)\b/.test(t) ? { todas: true } : {}) };
    if (/\b(mud|troc|alter|remarc|pass|adi|edit|corrig)\w*/.test(t)) {
      const novo = (quem ? said.replace(new RegExp(`\\s+(?:para|pra|pro|d[aeo])\\s+(?:[ao]\\s+)?${quem}`, 'u'), '') : said).match(/\b(?:texto|dizendo|para dizer)\b.*?(?:\s(?:para|pra|por)\s|:\s*|dizendo\s+|dizer\s+)(.+)$/iu)?.[1];
      const em = novo ? null : when(normalize(spokenHour(quem ? said.replace(quem, ' ') : said)), now);
      return { acao: 'mudar-agendada', app: 'whatsapp', ...nome, ...(novo ? { texto: tidy(novo) } : {}), ...(em > now ? { em } : {}) };
    }
    return { acao: 'agendadas', app: 'whatsapp' };
  }
  const app = said.match(APP)?.[0].toLowerCase().startsWith('discord') ? 'discord' : APP.test(said) ? 'whatsapp' : null;
  if (/\b(celular|telefone)\b|\bme (lembr|avis)\w*/.test(t) || (/\b(emails?|print|foto|imagem)\b/.test(t) && !IMAGE.test(t))) return null;
  // "Desligar da minha conta", "encerra a sessão", "log off": com "conta", "sessão" ou "login"; "desliga o Discord" é fechar
  if (app === 'discord' && !/\bnao (?:e para |e pra |quero )?(?:que )?(?:deslog|deslig|sa[ií]|desconect|troc|encerr|fech|fa[zc])\w*/.test(t) && (/\b(deslog\w*|desloga\w*|troc\w+ (de |a )?conta|desconect\w+|log ?(out|off)|sign ?out)\b/.test(t)
    || /\b(sai|sair|saia|saio|deslig\w+|encerr\w+|fech\w+|finaliz\w+|tir\w+|remov\w+) (?:(?:d?[oa]|n[oa]|de|minha|meu|essa|esse|dessa|desse|atual) )*(conta|sessao|login|perfil|usuario)\b/.test(t))) return { acao: 'sair', app };
  if (app === 'discord' && /^((voce )?(consegue|pode) |(eu )?(quero|preciso) (que voce )?)?(sai|sair|saia)( (la|ai|ali|pra mim|para mim))? do( meu)? discord( (pra|para) mim)?$/.test(t)) return { acao: 'sair', app };
  if (/^(como|por ?que|o que|qual|quando|nao)\b/.test(t)) return null;
  if (NEWS.test(t) && !/\b(mand|envi|escrev|diz|dig|fal|agend|program)\w*/.test(t)) return null; // perguntou se chegou algo
  // Só perguntou se dá: "você consegue agendar uma mensagem para uma certa pessoa?"
  if (PLAN.test(t) && /\bmensagem\b/.test(t) && /\b(consegue|pode|poderia|tem como|da para|daria)\b/.test(t) && (/\b(alguem|certa pessoa|uma pessoa)\b/.test(t) || !/\b(para|pra|pro)\b(?! mim\b)/.test(t))) return { acao: 'como-agendar', app: app ?? 'whatsapp' };
  let nome = null;
  // "Mandar exatamente meia-noite para a Ana": a hora no meio separa o verbo do nome
  // "Manda mensagem no Discord pro Bruno": o programa também pode vir no meio
  const away = said.replace(/\s+(?:l[áa] )?(?:n[oa]|pel[oa]) (?:meu )?(?:whats\s?app|whats|zap|discord)(?=\s+(?:para|pra|pro|ao|à|com)(?!\p{L}))/iu, '');
  for (const s of [said, away, said.replace(TIME, ' ').replace(/\s+/g, ' ')]) for (const pattern of PERSON) {
    const hit = nome ? null : s.match(pattern);
    // "Falando que o nome dele tá errado": isso já é o recado
    const told = s.search(/(?<!\p{L})(?:falando|dizendo|avisando|escrevendo) que(?!\p{L})/iu);
    const who = hit && !(told >= 0 && hit.index > told) ? hit[1]?.trim() : null;
    if (who && !NOT_PERSON.test(normalize(who))) nome = who;
  }
  const pronoun = /\b(para|pra|pro|com|d)\s?(ele|ela)\b/.test(t);
  const orders = /\b(mand|envi)\w*\b/.test(t) && !/\bme (mand|envi)/.test(t) && !OTHER.test(t);
  const recent = spoke();
  const known = now - recent.at < RECENT_MS ? recent : waiting && now - waiting.at < RECENT_MS ? { app: waiting.pedido.app, texto: waiting.pedido.texto } : {};
  if (known !== recent && draft && now - draft.at < RECENT_MS) known.texto ??= draft.texto;
  const pointed = said.match(POINTED)?.[1]?.trim();
  const wrote = pronoun ? said.match(WROTE)?.[1] : undefined;
  if (!nome && pronoun && (pointed || wrote || known.nome) && (WRITES.test(t) || CALL.test(t))) nome = pointed ?? wrote ?? known.nome;
  // "Tem como você mandar que ele é um bundão?", logo depois de falar dele
  const told = !nome && !pronoun && known.nome && now - known.at < 3 * 60 * 1000 && !APP.test(said) && !/\bme mand/.test(t) ? said.match(/(?<!\p{L})(?:mand|envi)\p{L}*\s+(?:l[áa] |a[íi] )?(?:dizendo |falando )?que\s+(.{3,300}?)[?.!]*$/iu)?.[1] : null;
  // Quem recebe é a mesma pessoa: "ele é" vira "você é". Como mexe no texto, pergunta antes
  if (told) return { acao: 'enviar', app: known.app ?? 'whatsapp', nome: known.nome, texto: tidy(told.replace(/^(?:ele|ela)\s+(?=(?:é|est[áa]|foi|tem|vai|precisa|pode)(?!\p{L}))/iu, 'você ')).replace(/^./u, (c) => c.toUpperCase()), duvida: true };
  // "Manda só um oi", logo depois de falar da Marisa
  if (!nome && orders && GREETS.test(said) && !IMAGE.test(t) && !/\b(mim|eu)\b/.test(t) && known.nome && now - known.at < 3 * 60 * 1000 && !/\b(alguem|pessoa)\b/.test(t)) nome = known.nome;
  if (!nome && app && IMAGE.test(t) && WRITES.test(t)) return { acao: 'imagem', app, imagem: picture(t) };
  // Pediu uma mensagem e não deu para saber de quem: pergunta aqui. A IA não envia nada, só enrolaria
  const spare = normalize(spokenHour(said)).replace(/\b(\d{1,2}) e (\d{2})\b/g, (m, h, min) => (h < 24 && min < 60 ? `as ${h}:${min}` : m));
  const later = !nome && /\bas \d+|\b(meia[- ]noite|meio[- ]dia|amanha)\b/.test(spare) ? when(spare, now) : null;
  const again = SAME_TEXT.test(t) && !/["“”:]/.test(said) ? sameText(known, now) : {};
  if (!nome && again.texto && orders && !IMAGE.test(t) && /\b(mensagem|msg|recado|texto)\b/.test(t)) return { acao: 'enviar', app: app ?? 'whatsapp', ...again };
  if (!nome && /^((eu )?(quero|preciso|queria) |voce |pode |consegue |que voce )*(mand|envi)\w*\b/.test(t) && /\b(mensagem|msg|recado)\b/.test(t) && !/\b(commit|agente|erro)\b/.test(t)) return { acao: 'enviar', app: app ?? 'whatsapp', ...(/:\s*\S|\b(dizendo|falando|escrito)\b/.test(said) ? { texto: TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map(tidy)[0] } : {}), ...(later > now ? { em: later } : {}) };
  if (!nome && orders && GREETS.test(said) && !IMAGE.test(t)) return { acao: 'enviar', app: app ?? 'whatsapp', texto: textOf(said, '') ?? bare(tidy(said)), ...(later > now ? { em: later } : {}) };
  if (!nome) return null;
  const opened = lastOpened(now);
  const place = app ?? known.app ?? (/^(discord|whatsapp)$/.test(normalize(opened ?? '')) ? normalize(opened) : null);
  const chat = /\b(conversa|mensagem|msg|recado)\b/.test(t);
  const call = CALL.test(t) && !/\b(mensagem|msg|escrev\w*|mand\w*)\b/.test(t);
  const twice = /\b(?:pra|para|pro) (?:ela|ele),?\s+(?:pra|para|pro|ao)\b/i.test(String(text)); // "envia para ela, para a Ana"
  // Pessoa conhecida ou nome próprio, com um recado: não precisa dizer WhatsApp nem "mensagem"
  const someone = /^\p{Lu}/u.test(nome) || FAMILY.test(nome) || nickOf(nome) || normalize(nome) === normalize(known.nome ?? '');
  const recadoDito = someone ? textOf(said, nome) : null;
  const natural = someone && !OTHER.test(normalize(recadoDito ? said.replace(recadoDito, ' ') : said)) && !/^(me|fala|diz) (o|a|os|as) /.test(t) && /\b(mand|envi|fal[ae]|diz|diga|avis|escrev|pergunt)\w*/.test(t) && (GREETS.test(said) || /\bpergunt/.test(t) || /\bque\b|:/.test(said) && Boolean(recadoDito));
  if (!app && !twice && !natural && !(again.texto && someone && orders) && !(/\bconversa\b/.test(t) && WRITES.test(t)) && !pointed && !IMAGE.test(t) && !(pronoun && place) && !(call && /\b(lig(a|ue|ar)|chamada|ligacao|video ?chamada) (de \w+ )?(para|pra|pro|com|o|a)\b/.test(t)) && !/\b(manda|mande|mandar|envia|envie|enviar|escreve)\b.*\b(mensagem|msg|recado)\b/.test(t)) return null;
  const base = { app: place ?? 'whatsapp', nome, ...(place ? {} : { livre: true }) };
  if (VAGUE.test(normalize(nome))) return { acao: call ? 'ligar' : 'enviar', app: base.app, ...(call ? {} : { texto: TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map(tidy)[0] }) };
  if (again.texto && WRITES.test(t) && !IMAGE.test(t) && !call) return { acao: 'enviar', ...base, nome: nome.replace(/\s+tamb[ée]m$/iu, ''), ...again };
  if (IMAGE.test(t)) return /\b(mand|envi|coloc|bot|compartilh|jog|pass)\w*\b/.test(t) ? { acao: 'imagem', ...base, imagem: picture(t) } : null;
  if (call) return { acao: 'ligar', ...base, video: /\bvideo\b|\bvideochamada\b/.test(t) };
  const spoken = pointed ? said.replace(POINTED, ' ') : said; // o nome entre aspas não é o recado
  // "Pra Ana feliz natal": nome com maiúscula e o recado logo depois
  const joined = nome.match(/^(\p{Lu}[\p{L}'-]*(?:\s+(?:(?:d[aeo]s?)\s+)?\p{Lu}[\p{L}'-]*)*)\s+(\p{Ll}.*)$/u) ?? nome.match(new RegExp(`^(${FAMILY.source})\\s+(\\p{Ll}.*)$`, 'iu'))?.toSpliced(1, 1);
  const family = said.match(FAMILY)?.[1];
  if (family && normalize(family) !== normalize(nome) && pattern_.test(said)) base.apelido = nickKey(family);
  const texto = SAME_TEXT.test(t) && !/["“”:]/.test(said) ? undefined : textOf(spoken, nome)
    ?? (joined && WRITES.test(t) ? tidy(said.slice(said.indexOf(joined[2]))) : undefined)
    // "Envia para a Ana. Oi, tudo bem?": o que vem depois do nome
    ?? (/\b(mand|envi)\w*/.test(t) ? tidy(said.split(new RegExp(`${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[.:,;]\\s+`, 'u'))[1] ?? '').replace(/^(?:(?:l[áa] )?(?:no|pelo) (?:whats\w*|zap|discord)|(?:mand|envi|fal|diz)\p{L}*(?: isso)?)$/iu, '') || undefined : undefined)?.replace(/^.*$/su, bare);
  if (joined && texto && tidy(said.slice(said.indexOf(joined[2]))).startsWith(texto.slice(0, 5))) base.nome = joined[1];
  if (texto) {
    // "Desejando feliz natal e fala essa é do Jarvis": são duas frases do mesmo recado
    const parts = texto.split(/\s+e\s+(?:fala|diz|escreve|coloca)(?:\s+(?:que|assim))?[,:]?\s+(?!(?:com|para|pra|pro)\b)/iu);
    const recado = parts.length > 1 ? parts.map((p) => p.replace(/^./u, (c) => c.toUpperCase())).join('. ') : texto;
    // A hora pode estar no próprio recado ("chego às 9"): só vale a que está fora dele
    const outside = normalize(spokenHour(said.replace(texto, ' ')));
    const em = PLAN.test(outside) || /\b(meia[- ]noite|meio[- ]dia|amanha|hoje as|mais tarde|dia \d+|as \d+|daqui a?|em \d+ (minutos?|horas?))\b/.test(outside) ? when(outside, now) : null;
    return { acao: 'enviar', ...base, texto: recado.slice(0, 1500), ...(em > now ? { em } : {}) };
  }
  if (!chat && !WRITES.test(t)) return null;
  return { acao: WRITES.test(t) ? 'enviar' : 'abrir', ...base };
}

/** O recado dentro da frase, sem o resto do pedido. */
function textOf(said, nome) {
  // "Fala oi pra minha mãe": o destino vem depois e não é recado
  const tail = nome ? new RegExp(`\\s+(?:l[áa] |a[íi] )?${TO}\\s+(?:[oa] )?(?:minha |meu )?${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.!]?$`, 'iu') : /$^/;
  return TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map((s) => bare(tidy(s.replace(tail, '')))).find((s) => s && normalize(s) !== normalize(nome) && !/^(l[áa]\s)?n[oa] (whats\w*|zap|discord)$/iu.test(s));
}

/** "Manda lá no telefone pra Marisa": o lugar não importa, a mensagem é a mesma. */
function placed(said) {
  const other = said.replace(/[\s,]+(?:l[áa] )?(?:n|pel)[oa] (?:meu )?(?:telefone|celular)(?=[\s,.!?]|$)/iu, '');
  return other !== said && /\b(mand|envi)\w*/i.test(said) && new RegExp(`(?<!\\p{L})(?:[Pp]ara|[Pp]ra|[Pp]ro|[Aa]o)\\s+(?:[oa] )?(?:\\p{Lu}|(?:minha|meu) ${FAMILY.source})`, 'u').test(other) ? other : said;
}

function closest(options, said) {
  const words = said.split(' ').filter((w) => w.length > 2);
  const hits = options.filter((o) => words.length && words.every((w) => normalize(o).split(' ').includes(w)));
  return hits.length === 1 ? hits[0] : null;
}

/** "Felipe" falado pode ser Fellipe, Filipe ou Phelipe: compara pelo som, palavra por palavra. */
const sounds = (name) => normalize(name).split(' ').map((w) => soundKey(w).replace(/i/g, 'e').replace(/k(?=t)/g, '')).filter(Boolean);
const bones = (name) => sounds(name).join('').replace(/[aeiou]/g, '');
export function similarNames(names, said) {
  const want = sounds(said);
  const hits = [...new Set(names)].filter((n) => {
    const words = sounds(n);
    return want.length && words.some((_, i) => want.every((w, k) => words[i + k] === w));
  });
  // Apelido escrito junto: "norte zx" é nortezx
  if (!hits.length && bones(said).length >= 3) hits.push(...new Set(names.filter((n) => bones(n) === bones(said))));
  const best = [(n) => normalize(n) === normalize(said), (n) => sounds(n).join(' ') === want.join(' ')].map((ok) => hits.filter(ok)).find((l) => l.length);
  return { hits: hits.slice(0, 6), best: best?.length === 1 ? best[0] : null };
}
/** O programa só busca pela escrita: começos curtos trazem as outras grafias. */
const ALSO = { f: 'ph', c: 'k', k: 'c', v: 'w', w: 'v', i: 'y', y: 'i', t: 'th', s: 'z', z: 's', j: 'g', g: 'j', e: 'he', h: '' };
export function spellings(name) {
  const [first] = name.trim().split(/\s+/);
  const start = first.slice(0, 2);
  const other = ALSO[normalize(first)[0]];
  return [start, ...(other === undefined ? [] : [other + first.slice(1, 2)])];
}

/** "É Fellipe com dois L", "não, é a Ana", "escreve oi sumido": corrige a pergunta em aberto. @returns {{ pedido: object }|null} */
export function chatCorrection(text, pedido, now = Date.now()) {
  const r = correction(text, pedido, now);
  const novo = r?.pedido.texto;
  if (!novo || novo === pedido.texto) return r;
  return { ...r, pedido: { ...r.pedido, limpo: true, partes: undefined, texto: LITERAL.test(String(text)) ? novo : punctuate(novo) } };
}

function correction(text, pedido, now) {
  let said = stripWakeWord(String(text)).trim();
  for (let cut; (cut = said.replace(/^(?:n[ãa]o|u[ée]|ah|opa|calma|pera[íi]?|espera|na verdade)\s*[,.!…]+\s*(?=\S)/iu, '')) !== said;) said = cut;
  said = said.replace(/^deixa (?=s[óo]\s)/iu, '');
  const t = normalize(said);
  if (/^(sim|pode|nao\b(?! (e|era) )|cancela|deixa|esquece|isso$|confirm|obrigad|valeu|para$|pare$)/.test(t) || !pedido.nome) return null;
  if (DOUBT.test(normalize(text))) return null;
  // "Não, é pro meu pai"
  const quem = said.match(/^(?:(?:[ée]|era|manda|mande|envia)\s+)?(?:para|pra|pro)\s+(?:[oa]\s+)?((?:(?:minha|meu)\s+)?[\p{L}][\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*){0,2})[.!]?$/u)?.[1];
  if (quem && !NOT_PERSON.test(normalize(quem)) && !/^(amanha|hoje|depois|meia|meio)\b/.test(normalize(quem))) return { pedido: { ...pedido, nome: quem, certo: false, unico: undefined, apelido: undefined } };
  // "É o Felipe com dois L", com a pergunta aberta para outro Felipe
  const wrote = spelled(said);
  const outra = wrote !== said && wrote.match(/(?:[ée]|era|nome|contato)\s+(?:para |pra |pro |[oa] )*(\p{Lu}[\p{L}'-]*)[.!]?$/u)?.[1];
  if (outra && !` ${normalize(pedido.nome)} `.includes(` ${normalize(outra)} `)) return { pedido: { ...pedido, nome: outra, certo: false, unico: undefined, apelido: undefined, dito: said } };
  const novo = said.match(/^(?:n[ãa]o,?\s+)?(?:[ée]|era|eu (?:falei|disse)|quis dizer)\s+(?:para |pra |pro |com |[oa] )*(?!s[óo]\s)([\p{L}][\p{L}\d_.'-]*(?:\s+(?!com\b|que\b|mesmo\b)[\p{L}\d][\p{L}\d_.'-]*){0,2})/iu)?.[1];
  if (novo && !NOT_PERSON.test(normalize(novo))) return similarNames([pedido.nome], novo).hits.length ? { pedido, mesmo: true } : { pedido: { ...pedido, nome: novo, certo: false } };
  const later = pedido.acao === 'enviar' && t.split(' ').length <= 10 && /\b(agend\w*|program\w*|so|meia[- ]noite|meio[- ]dia|as \d+|amanha|em \d+)\b/.test(normalize(spokenHour(said))) ? when(normalize(spokenHour(said)), now) : null;
  if (later) return { pedido: { ...pedido, em: later } };
  if (pedido.acao !== 'enviar') return null;
  // "Manda uma mensagem pro Rafael dizendo…", com nome e tudo: é outro pedido, e não o texto novo deste
  const whole = understand(text, now);
  if (/^(enviar|abrir|ligar|gravar|imagem)$/.test(whole?.acao) && whole.nome && ` ${flat(said)} `.includes(` ${flat(whole.nome)} `)) return null;
  const swap = said.match(/^(?:troca|muda|substitui)\p{L}*\s+(?:[oa]\s+)?["“]?(.+?)["”]?\s+(?:por|para|pra)\s+["“]?(.+?)["”]?[.!]?$/iu);
  const spot = swap ? pedido.texto?.toLowerCase().indexOf(swap[1].toLowerCase()) ?? -1 : -1;
  if (spot >= 0) return { pedido: { ...pedido, texto: pedido.texto.slice(0, spot) + swap[2] + pedido.texto.slice(spot + swap[1].length) } };
  const only = said.match(/^(?:(?:[ée]|quero|manda|escreve|coloca|fala)\s+)?s[óo]\s+(?!isso\b)(?:[oa]\s+)?(.+?)(?:\s+mesmo)?[.!]?$/iu)?.[1];
  const off = said.match(/^(?:tira|remove)\s+(?:[oa]\s+)?["“]?(.+?)["”]?[.!]?$/iu)?.[1];
  if (off) { const at = pedido.texto?.toLowerCase().indexOf(off.toLowerCase()) ?? -1; return at < 0 ? null : { pedido: { ...pedido, texto: tidy(pedido.texto.slice(0, at) + pedido.texto.slice(at + off.length)).replace(/^[,.\s]+|[,\s]+$/g, '') } }; }
  const texto = only ?? said.match(/^(?:troca|muda|coloca|escreve|bota|p[õo]e|manda|envia|fala|diz)(?:\s+(?:o texto|a mensagem))?\s+(?:(?:para|pra) (?:ela|ele)\s+)?(?:para|pra|por|assim:?|que|s[óo])?\s*(.+)$/iu)?.[1];
  const novoTexto = texto && tidy(texto.replace(/["“”]/g, '').replace(/\s+(?:l[áa]\s+)?(?:para|pra) (?:ela|ele)[.!]?$/iu, '').replace(new RegExp(`^((?:uma? )?${HELLO})\\s+(?:l[áa]|a[íi])[.!]?$`, 'iu'), '$1'));
  // O Whisper põe maiúscula em "Só o Oi": vale a grafia que já estava na pergunta
  const same = novoTexto && pedido.texto?.toLowerCase().indexOf(novoTexto.toLowerCase());
  return novoTexto ? { pedido: { ...pedido, texto: same >= 0 ? pedido.texto.slice(same, same + novoTexto.length) : novoTexto } } : null;
}

/** A pessoa disse onde o recado começa, ou já respondeu "o que eu escrevo?". */
const isMarked = (r) => Boolean(r.limpo || r.literal || !r.dito || LITERAL.test(r.dito) || marked(r.dito, r.texto) === 'certo');
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0]);
/** A prévia: destinatário exato, programa e o texto como vai sair. */
function preview(p) {
  const others = p.outros?.length ? `Há também ${listed(p.outros.slice(0, 4))}. ` : '';
  const near = p.falado ? `Não achei “${p.falado}” escrito assim; o mais parecido é ${p.nome}. ` : '';
  return `${near}${others}Envio para ${p.nome}, no ${NAMES[p.app]}: “${p.partes?.join(' ') === p.texto ? p.partes.join('” e “') : p.texto}”?`;
}
/** Com "Há também Ana Lima" na pergunta, "quero a Ana Lima" troca a pessoa. Nunca pode valer como "sim". @returns {{ pergunta: string, pedido: object }|null} */
export function otherPerson(text, pedido) {
  if (pedido?.acao !== 'enviar' || !pedido.outros?.length) return null;
  const said = ` ${flat(text)} `;
  const hits = pedido.outros.filter((n) => said.includes(` ${flat(n)} `)).sort((a, b) => b.length - a.length);
  // "A Lima": só o sobrenome, se ele separa um dos outros
  const own = new Set(flat(pedido.nome).split(' '));
  const byWord = hits.length ? [] : pedido.outros.filter((n) => flat(n).split(' ').some((w) => w.length > 2 && !own.has(w) && said.includes(` ${w} `)));
  const nome = hits[0] ?? (byWord.length === 1 ? byWord[0] : null);
  if (!nome) return null;
  const novo = { ...pedido, nome, falado: undefined, unico: undefined, apelido: undefined, outros: [pedido.nome, ...pedido.outros].filter((n) => n !== nome) };
  return { pergunta: preview(novo), pedido: novo };
}

const moment = (ms) => new Date(ms).toLocaleString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

async function captureFor(what) {
  const { lastShot, panelShot, screenShot } = await import('./captures.js');
  return what === 'painel' ? panelShot() : what === 'ultimo' ? lastShot() : screenShot();
}

const PROBLEM = {
  parado: (a) => `O ${a} não respondeu a tempo. Não enviei nada. Veja se ele abre normalmente e peça de novo.`,
  'sem-programa': (a) => `O ${a} não está instalado neste computador.`,
  'nao-abriu': (a) => `O ${a} demorou para abrir. Peça de novo em instantes.`,
  'sem-login': (a) => `O ${a} abriu, mas não achei suas conversas. Veja se ele está conectado à sua conta.`,
  foco: (a) => `Outra janela ficou na frente do ${a}, então parei para não escrever no lugar errado. Peça de novo sem mexer no computador.`,
  'outra-conversa': () => 'A conversa que abriu não é a que você pediu, então não fiz nada.',
  repetido: (a, n) => `Há mais de uma conversa chamada ${n}. Para não errar, abra a certa você.`,
  rascunho: (a, n) => `Já há um texto começado na conversa com ${n}. Não mexi nele e não enviei nada.`,
  'nao-confirmou': (a, n) => `Mandei para ${n}, mas não consegui confirmar se saiu. Dê uma olhada na conversa.`,
  sumiu: () => 'Não achei mais essa conversa. Peça de novo.',
  'nao-achou': (a, n) => `Não achei ${n} no ${a}.`,
  'sem-botao': (a, n) => (n ? `Abri a conversa com ${n}, mas não achei o botão de ligar. Chamada de vídeo só aparece com uma câmera ligada.` : 'Abri as configurações, mas não achei o botão Sair.'),
  'nao-saiu': () => 'Cliquei em Sair, mas a conta ainda aparece aberta. Dê uma olhada no Discord.',
  'sem-gravar': (a, n) => `Abri a conversa com ${n}, mas não achei o botão de gravar.`,
  'sem-campo': (a, n) => `Não consegui abrir a conversa com ${n} no ${a}. Não enviei nada.`,
  'nao-escreveu': (a, n) => `O ${a} não aceitou o texto em segundo plano, e não passei na frente do que você está fazendo. Não enviei nada. Se quiser, diga: abre a conversa com ${n}.`,
  'tela-cheia': (a) => `Para mandar imagem, preciso abrir o ${a} na frente, e você está com algo em tela cheia. Peça de novo quando sair.`,
  'nao-colou': () => 'A imagem não entrou na conversa. Não enviei nada.',
};

const OVER = (nome, acao = 'gravar') => `Você está com algo em tela cheia. Abro o WhatsApp por cima${acao === 'gravar' ? ` e ligo a gravação para ${nome}? Assim que abrir, pode falar.` : `, na conversa com ${nome}?`}`;

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runChat(r, { confirmed = false, drive = driveChat, capture = captureFor, windows = process.platform === 'win32', now = Date.now, fromAI = false, person = findPerson, read = readChat } = {}) {
  const opts = { drive, capture, windows, now, fromAI, person, read };
  let app = NAMES[r.app];
  const saidName = r.nome;
  waiting = null;
  if (r.acao === 'desistir') return { fala: 'Tudo bem, não enviei nada.' };
  if (r.acao === 'aprender') {
    r.pares.forEach(([nick, name]) => rememberNick(nick, name));
    return { fala: `Guardei: ${r.pares.map(([nick, name]) => `${shownNick(nick)} é ${name}`).join(', ')}.` };
  }
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  if (r.acao === 'reagir' && !r.emoji) return { fala: 'Reajo com joinha, coração ou riso. Diga, por exemplo: coloca um coração na mensagem da Ana.' };
  // Um programa que não respondeu não pode derrubar o pedido inteiro
  const reach = drive;
  drive = (which, order) => reach(which, order).catch(() => ({ estado: 'parado' }));
  const failed = (res) => {
    const fala = (PROBLEM[res.estado] ?? ((a) => `Não consegui mexer no ${a} agora. Não enviei nada.`))(app, r.nome);
    if (r.dito) noteFailure(r.dito, `não deu certo: ${fala}`); // aparece na auditoria
    return { fala };
  };
  if (r.acao === 'conferir') {
    const last = lastSent();
    if (!last) return { fala: 'Não enviei nenhuma mensagem agora há pouco. Me diga para quem e o quê.' };
    const { pedido, enviado, em } = last;
    app = NAMES[pedido.app];
    if (r.nome && !similarNames([pedido.nome], nickOf(r.nome) ?? r.nome).hits.length) return { fala: `Não enviei nada para ${r.nome} agora há pouco. ${enviado ? `O último recado foi para ${pedido.nome}, às ${clock(em)}: “${pedido.texto}”.` : 'Me diga o que escrever.'}` };
    const ask = `Envio para ${pedido.nome}, no ${NAMES[pedido.app]}: “${pedido.texto}”?`;
    if (!enviado) return { pergunta: `Ainda não enviei, faltava você confirmar. ${ask}`, pedido };
    const hour = clock(em);
    // No Discord não há lista com a última mensagem: oferecer o reenvio só convidaria a repetir
    if (pedido.app === 'discord') return { fala: `Mandei “${pedido.texto}” para ${pedido.nome} às ${hour}. No Discord eu não consigo conferir se ela aparece; dê uma olhada na conversa.` };
    const seen = pedido.app === 'whatsapp' ? await drive('whatsapp', { op: 'conferir', nome: pedido.nome, texto: pedido.texto }) : {};
    if (seen.visto) return { fala: `Enviei sim, às ${hour}. É a última mensagem da conversa com ${pedido.nome}, no ${app}: “${pedido.texto}”.` };
    if (seen.achou === false) return { fala: `Mandei “${pedido.texto}” para ${pedido.nome} às ${hour}, mas a conversa não está à vista na lista do WhatsApp, então não consigo conferir agora. Dê uma olhada antes de mandar de novo.` };
    return { pergunta: `Mandei às ${hour}, mas não consigo confirmar daqui: ela não é a última mensagem da conversa com ${pedido.nome}. Pode ter chegado outra depois. Envio de novo “${pedido.texto}”?`, pedido };
  }
  if (r.acao === 'lida') { const out = recall('enviada', now()); return { fala: `Isso eu não consigo ver: se foi lida só aparece dentro da conversa, e eu não leio conversas.${out ? ` O que eu sei é que o recado para ${out.nome} saiu às ${clock(out.em)}.` : ''}` }; }
  if (r.acao === 'apagar') { const out = recall('enviada', now()); return { fala: `Eu não apago mensagens já enviadas. No ${app}, clique com o botão direito nela e escolha Apagar.${out ? ` Para abrir, diga: abre a conversa com ${out.nome}.` : ''}` }; }
  if (r.acao === 'sair') {
    if (!confirmed) return { pergunta: 'Saio da conta do Discord que está aberta neste computador? Para entrar de novo, vai precisar do e-mail e da senha.', pedido: r };
    const res = await drive('discord', { op: 'sair' });
    return res.estado === 'ok' ? { fala: 'Saí da conta. A tela de entrar está aberta: é só colocar o seu e-mail e a sua senha.' } : failed(res);
  }
  if (r.acao === 'como-gravar' || r.acao === 'gravar') {
    if (r.app === 'discord') return { fala: 'O Discord do computador não grava áudio, só o do celular. No WhatsApp eu consigo ligar a gravação para você.' };
    if (!r.nome) {
      waiting = { at: now(), falta: 'nome', denovo: true, pedido: { acao: 'gravar', app: r.app } };
      return { fala: r.acao === 'gravar' ? 'Gravar para quem? Diga o nome.' : 'Consigo. Abro a conversa no WhatsApp e ligo a gravação; você fala e clica em enviar. Para quem? Diga o nome.' };
    }
  }
  if (r.acao === 'como-agendar') return { fala: 'Consigo. Diga, por exemplo: agenda uma mensagem no WhatsApp para a Ana à meia-noite dizendo feliz natal. O computador precisa estar ligado e desbloqueado na hora.' };
  if (r.acao === 'agendadas') { const l = listScheduled(); return { fala: l.length ? `${l.length === 1 ? 'Uma mensagem agendada' : `${l.length} mensagens agendadas`}: ${l.slice(0, 5).map((m) => `para ${m.nome}, ${moment(m.em)}`).join('; ')}.` : 'Não há mensagens agendadas.' }; }
  if (r.acao === 'desmarcar' || r.acao === 'mudar-agendada') {
    const all = listScheduled().filter((m) => !m.enviando);
    const mine = r.id ? all.filter((m) => m.id === r.id) : r.nome ? all.filter((m) => similarNames([m.nome], r.nome).hits.length) : all;
    if (!all.length) return { fala: 'Não há mensagens agendadas.' };
    if (!mine.length) return { fala: r.id ? 'Essa mensagem já saiu ou foi cancelada.' : `Não há mensagem agendada para ${r.nome}. Tenho para ${all.map((m) => m.nome).join(', ')}.` };
    if (mine.length > 1 && !(r.todas && r.acao === 'desmarcar')) return { fala: `São ${mine.length}: ${mine.slice(0, 5).map((m) => `para ${m.nome}, ${moment(m.em)}`).join('; ')}. ${r.nome ? 'Cancele e agende de novo a que quer mudar.' : `Diga o nome: ${r.acao === 'desmarcar' ? 'cancela' : 'muda'} a mensagem agendada para ${mine[0].nome}${r.acao === 'desmarcar' ? '. Ou: cancela todas as mensagens agendadas' : ''}.`}` };
    if (r.acao === 'desmarcar') { const n = cancelScheduled(mine.map((m) => m.id)); return { fala: n === 1 ? `Cancelei a mensagem agendada para ${mine[0].nome}.` : `Cancelei as ${n} mensagens agendadas.` }; }
    const [m] = mine;
    if (!r.em && !r.texto) return { fala: `O que eu mudo? Diga, por exemplo: muda a mensagem agendada para ${m.nome} para amanhã às 9.` };
    if (!confirmed) return { pergunta: `Mudo a mensagem agendada para ${m.nome}: ${moment(r.em ?? m.em)}, “${r.texto ?? m.texto}”?`, pedido: { ...r, id: m.id } };
    return { fala: changeScheduled(m.id, { ...(r.em ? { em: r.em } : {}), ...(r.texto ? { texto: r.texto } : {}) }) ? `Mudei. Vai ${moment(r.em ?? m.em)}, para ${m.nome}.` : 'Essa mensagem já saiu ou foi cancelada.' };
  }
  // Repetiu o pedido sem o recado, logo depois de não achar a pessoa: vale o que já foi dito, com pergunta
  if (r.acao === 'enviar' && r.nome && !r.texto && draft && !draft.enviado && draft.nome && now() - draft.at < 3 * 60 * 1000 && similarNames([draft.nome], r.nome).hits.length) r = { ...r, texto: draft.texto, duvida: true };
  // O que veio da IA ou de outro caminho também passa pela limpeza
  if (r.acao === 'enviar' && r.texto && !confirmed && !isMarked(r)) { const texto = cutOrder(r.texto); if (texto !== r.texto) r = { ...r, texto, partes: undefined }; }
  if (r.acao === 'enviar' && (r.fraco || r.texto && !isMarked(r) && looksLikeOrderText(r.texto)) && r.texto && r.dito && !confirmed) {
    const seen = await read(r.dito);
    const rest = { ...r, fraco: false };
    if (/^(abrir|gravar|ver)$/.test(seen?.acao)) return runChat({ ...rest, acao: seen.acao, texto: undefined, partes: undefined, em: undefined }, opts);
    if (seen?.acao === 'enviar' && !seen.recado) return runChat({ ...rest, texto: undefined, partes: undefined }, opts);
    const same = seen?.acao === 'enviar' && normalize(seen.recado) === normalize(r.texto);
    // Sem a IA, ou se ela entendeu outra coisa: mostra o recado e pergunta
    r = { ...rest, ...(seen?.recado && !same ? { texto: punctuate(seen.recado), partes: undefined } : {}) };
  }
  // Última conferência, também depois do "sim": pedido ao Jarvis nunca sai como recado
  if (r.acao === 'enviar' && r.texto && !r.literal && !LITERAL.test(r.dito ?? '') && looksLikeOrderText(r.texto, isMarked(r))) {
    waiting = { at: now(), falta: r.nome ? 'texto' : 'nome', pedido: { ...r, texto: undefined, partes: undefined } };
    return { fala: r.nome ? `Não enviei nada: “${r.texto}” parece ter um pedaço do seu pedido. Diga só o recado para ${r.nome}.` : `Não enviei nada: “${r.texto}” parece ter um pedaço do seu pedido. Para quem é? Diga o nome.` };
  }
  const written = r.dito && spelled(r.dito) !== r.dito ? normalize(r.nome ?? '') : '';
  if (r.texto) draft = { texto: r.texto, nome: r.nome, at: now() };
  if (r.nome && !r.certo && !r.apelido && !r.exato) {
    // "Ana" é a Ana Exemplo e "minha avó" está salva como Ana: em "manda outra pra ela", vale quem já era o assunto
    const recent = spoke();
    const same = recent.nome && now() - recent.at < RECENT_MS && normalize(recent.nome) === normalize(r.nome) && r.dito && !` ${normalize(r.dito).replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${normalize(r.nome)} `);
    const known = same ? null : nickOf(r.nome);
    if (known) r = { ...r, nome: known };
    else if (FAMILY.test(r.nome) && r.nome.split(' ').length === 1) r = { ...r, apelido: nickKey(r.nome) };
  }
  if (!r.nome) {
    waiting = { at: now(), falta: 'nome', pedido: r };
    return { fala: /^(ver|reagir)$/.test(r.acao) ? 'De quem é a mensagem? Diga o nome.' : `Para quem, no ${app}? Diga o nome.` };
  }
  if (r.acao === 'enviar' && !r.texto) {
    waiting = { at: now(), falta: 'texto', pedido: r };
    noteChatPerson(r.nome, r.app, now());
    return { fala: `O que eu escrevo para ${r.nome}?` };
  }
  if (!confirmed) {
    let { nome } = r;
    let unico = false;
    let ocupado = false;
    let { outros, falado } = r;
    const knownNick = Boolean(r.apelido || nickOf(saidName ?? ''));
    const recent = spoke();
    const justSpoke = recent.nome && now() - recent.at < RECENT_MS && normalize(recent.nome) === normalize(nome);
    if (!r.certo) {
      let res = await drive(r.app, { op: 'buscar', nome, termos: [nome], ...(/^(ver|reagir)$/.test(r.acao) ? { lista: true } : {}) });
      if (res.estado !== 'ok') return failed(res);
      let { hits: names, best } = similarNames(res.nomes ?? [], nome);
      if (!names.length && r.app === 'whatsapp') {
        res = await drive(r.app, { op: 'buscar', nome, termos: spellings(nome) });
        if (res.estado !== 'ok') return failed(res);
        ({ hits: names, best } = similarNames(res.nomes ?? [], nome));
      }
      // "Para mim mesmo": o contato "Eu" ou, sem ele, a conversa que o WhatsApp marca com "(você)"
      if (!names.length && normalize(nome) === 'eu' && r.app === 'whatsapp') {
        res = await drive(r.app, { op: 'buscar', nome, termos: ['você'] });
        names = (res.nomes ?? []).filter((n) => /\((voc[êe]|you)\)$/i.test(n));
      }
      // "Um cara lá do trampo, o tal do Bruno": as regras não acharam, a IA diz qual é o nome
      if (!names.length && r.dito && !r.apelido && !r.tentou && (nome.includes(' ') || !/^\p{Lu}/u.test(nome))) {
        const who = await person(r.texto ? r.dito.replace(r.texto, ' ') : r.dito);
        if (who && normalize(who) !== normalize(nome)) return runChat({ ...r, nome: who, tentou: true, duvida: true }, opts);
      }
      // Não disse o aplicativo: a pessoa pode estar no outro
      if (!names.length && r.livre) {
        const other = r.app === 'whatsapp' ? 'discord' : 'whatsapp';
        res = await drive(other, { op: 'buscar', nome, termos: spellings(nome) });
        if (res.estado === 'ok') ({ hits: names, best } = similarNames(res.nomes ?? [], nome));
        if (!names.length) {
          waiting = { at: now(), falta: 'nome', denovo: true, pedido: r };
          return { fala: `Não achei ${nome} no WhatsApp nem no Discord. ${r.apelido === nickKey(nome) ? 'Como essa pessoa está salva? Diga só o nome, e eu guardo para a próxima.' : 'Diga o nome como está salvo lá.'}` };
        }
        r = { ...r, app: other };
        app = NAMES[other];
      }
      if (!names.length) {
        waiting = { at: now(), falta: 'nome', denovo: true, pedido: r };
        return { fala: r.apelido === nickKey(nome) ? `Não achei ${nome} no ${app}. Como essa pessoa está salva lá? Diga só o nome, e eu guardo para a próxima.` : `Não achei ${nome} no ${app}. Diga o nome como está salvo lá.` };
      }
      // Disse como se escreve: grafia diferente é outra pessoa
      const exact = written ? names.filter((n) => ` ${normalize(n)} `.includes(` ${written} `)) : [];
      if (exact.length) { names = exact; best = exact.length === 1 ? exact[0] : best; }
      if (names.length > 1 && !best) {
        waiting = { at: now(), falta: 'quem', pedido: r, opcoes: names };
        return { fala: `Achei ${names.length}: ${names.join('; ')}. Qual deles? Se não for nenhum, diga como se escreve.` };
      }
      nome = best ?? names[0];
      outros = names.filter((n) => n !== nome);
      const wanted = normalize(r.nome).split(' ');
      falado = !r.apelido && !knownNick && !r.tentou && normalize(r.nome) !== 'eu' && flat(r.nome).replace(/ /g, '') !== flat(nome).replace(/ /g, '') && !wanted.every((w) => normalize(nome).split(/[^\p{L}\p{N}]+/u).includes(w)) ? r.nome : undefined;
      if (res.repetidos?.includes(nome)) return failed({ estado: 'repetido' });
      unico = true;
      ocupado = res.ocupado === true;
    }
    const pedido = { ...r, nome, certo: true, ...(unico ? { unico, outros, falado } : {}) };
    if (r.acao === 'gravar' && ocupado && !r.porCima) return { pergunta: OVER(nome), pedido: { ...pedido, porCima: true } };
    // Abrir não altera nada. A gravação só começa depois de o Jarvis se calar, para a voz dele não entrar no áudio
    if (r.acao === 'gravar') return { fala: `Vou ligar a gravação para ${nome}. Pode falar assim que eu me calar, e depois clique em enviar.`, gravar: pedido };
    // A reação aparece para a outra pessoa: com nome só parecido, confere antes
    if (r.acao === 'reagir' && (fromAI || !(r.certo || knownNick || justSpoke || normalize(nome) === normalize(saidName)))) return { pergunta: `Coloco ${r.emoji} na última mensagem de ${nome}, no ${app}?`, pedido };
    if (r.acao === 'ligar') return { pergunta: `Faço uma chamada de ${r.video ? 'vídeo' : 'voz'} para ${nome} no ${app}?`, pedido };
    if (r.acao === 'imagem') return { pergunta: `Envio ${r.imagem === 'painel' ? 'a imagem do painel do Jarvis, com o que aparece nele,' : r.imagem === 'ultimo' ? 'o último print' : 'um print da tela inteira, como está agora,'} para ${nome} no ${app}?`, pedido };
    if (r.acao === 'enviar' && r.em) return { pergunta: `Agendo para ${moment(r.em)}, para ${nome} no ${app}: “${r.texto}”?`, pedido };
    if (r.acao === 'enviar') {
      // Mesmo que a resposta seja "não", a próxima fala pode continuar daqui: "manda só um oi pra ela"
      noteChatPerson(nome, r.app, now());
      const out = recall('enviada', now(), REPEAT_MS);
      const repeated = out && out.app === r.app && out.nome === nome && flat(out.texto) === flat(r.texto);
      // O que já saiu continua guardado como enviado: um "não" aqui não apaga isso
      if (repeated) return { pergunta: `Já enviei “${out.texto}” para ${nome}, no ${app}, às ${clock(out.em)}. Envio de novo?`, pedido: { ...pedido, limpo: true } };
      keep('envio', { pedido, enviado: false }, now());
      return { pergunta: preview(pedido), pedido: { ...pedido, limpo: true } };
    }
    r = pedido;
  }
  if (r.apelido) rememberNick(r.apelido, r.nome);
  if (r.acao === 'enviar' && r.em) {
    schedule({ em: r.em, app: r.app, nome: r.nome, texto: r.texto });
    return { fala: `Agendado: ${moment(r.em)}, para ${r.nome}. Deixe o computador ligado e desbloqueado. Para desistir, diga: cancela a mensagem agendada.` };
  }
  let imagem;
  if (r.acao === 'imagem') {
    imagem = await capture(r.imagem).catch(() => null);
    if (!imagem) return { fala: r.imagem === 'painel' ? 'Não consegui tirar a imagem do painel. Peça: abre a interface, e tente de novo.' : 'Não consegui tirar o print.' };
  }
  noteChatPerson(r.nome, r.app, now());
  // Duas perguntas vão como duas mensagens, como uma pessoa escreveria
  const parts = r.acao === 'enviar' && r.partes?.join(' ') === r.texto ? r.partes : [r.texto];
  let res;
  for (const [i, texto] of parts.entries()) {
    res = await drive(r.app, { op: r.acao, nome: r.nome, ...(r.unico ? { unico: true } : {}), texto, video: r.video, imagem, ...(r.emoji ? { emoji: r.emoji } : {}), ...(r.porCima ? { porCima: true } : {}) });
    if (res.estado === 'ok' || i === 0) continue;
    keep('envio', { em: now(), pedido: { ...r, texto, partes: undefined }, enviado: false }, now());
    keep('enviada', { em: now(), app: r.app, nome: r.nome, texto: parts.slice(0, i).join(' ') }, now());
    return { fala: `Enviei para ${r.nome}: “${parts.slice(0, i).join('” e “')}”. Mas “${texto}” eu não consegui confirmar.` };
  }
  if (r.acao === 'enviar' && /^(ok|nao-confirmou)$/.test(res.estado)) { keep('envio', { em: now(), pedido: { ...r, texto: parts.at(-1), partes: undefined }, enviado: true }, now()); keep('enviada', { em: now(), app: r.app, nome: r.nome, texto: r.texto, partes: r.partes, visto: res.visto === true }, now()); if (draft) draft.enviado = true; }
  if (/^(gravar|abrir)$/.test(r.acao) && res.estado === 'tela-cheia') return { pergunta: OVER(r.nome, r.acao), pedido: { ...r, porCima: true } };
  if (r.acao === 'reagir') {
    if (/^(ok|ja-reagiu|nao-reagiu)$/.test(res.estado)) keep('reacao', { nome: r.nome }, now());
    const said = { ok: `Pronto, coloquei ${r.emoji} na última mensagem de ${r.nome}.`, 'ja-reagiu': `A última mensagem de ${r.nome} já tem ${r.emoji}.`, 'sem-mensagem': `Não achei mensagem recebida de ${r.nome} para reagir.`, 'nao-reagiu': `Toquei no ${r.emoji}, mas não consegui confirmar se apareceu na mensagem de ${r.nome}. Confira no WhatsApp.`, 'sem-reacao': 'O WhatsApp não mostrou as reações agora, então não fiz nada. Tente de novo.' }[res.estado];
    if (said) return { fala: said };
  }
  if (res.estado !== 'ok') return failed(res);
  if (r.acao === 'ver') return { fala: res.depois === true ? `Entrei na conversa com ${r.nome}, mas o ${app} ainda mostra mensagem não lida.` : res.antes === false ? `Entrei na conversa com ${r.nome}, mas não havia mensagem nova.` : `Pronto, visualizei a mensagem de ${r.nome} e saí da conversa.` };
  if (r.acao === 'gravar') return { fala: '' };
  if (r.acao === 'abrir') return { fala: `Abri a conversa com ${r.nome} no ${app}.` };
  if (r.acao === 'enviar') return { fala: `Enviei para ${r.nome}.` };
  if (r.acao === 'imagem') return { fala: `Enviei a imagem para ${r.nome}.` };
  return { fala: `Chamando ${r.nome}.` };
}
