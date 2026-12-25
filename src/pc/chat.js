import { matchIntent, normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { lastOpened, pcRequest } from './requests.js';
import { driveChat } from './chat-window.js';
import { nickOf, rememberNick } from './contacts.js';
import { noteFailure } from '../voice/failures.js';
import { MINUTE, spokenHour, when } from './reminders.js';
import { cancelScheduled, changeScheduled, listScheduled, schedule } from './scheduled-messages.js';

/**
 * Mensagem e ligação no WhatsApp e no Discord do computador. Nome e texto não
 * vão para a IA. Enviar e ligar sempre perguntam, com o nome achado e o texto.
 */
const NAMES = { whatsapp: 'WhatsApp', discord: 'Discord' };
const APP = /(?<!\p{L})(?:whats\s?app|whats|wpp|zap(?:\s?zap)?|discord)(?!\p{L})/iu;
const END = "(?=\\s+(?:e|é|n[oa]|pel[oa]|lá|aí|a[ií]|agora|amanh[ãa]|hoje|dia|depois|daqui|escrev\\p{L}*|escrit\\p{L}*|diz\\p{L}*|falando|desej\\p{L}*|fala|que|com|mand\\p{L}*|envi\\p{L}*|coloc\\p{L}*|bot\\p{L}*|às|à|exatamente|meia[- ]noite|meio[- ]dia|por|pra|para|pro|aqui|de (?:voz|v[ií]deo))(?!\\p{L})|\\s*[,.:;!?]|\\s*$)";
const WHO = `(?:o |a |meu |minha )?([\\p{L}](?:[\\p{L}\\d_'-]|\\.(?=\\p{L}))*(?:\\s+(?!(?:e|n[oa]|pel[oa])\\s|(?:amanh[ãa]|hoje|dia|depois|exatamente|meia|às|à)(?!\\p{L}))[\\p{L}\\d](?:[\\p{L}\\d_'-]|\\.(?=\\p{L}))*){0,3}?)${END}`;
const TO = '(?:para|pra|pro|ao|à)';
const re = (s) => new RegExp(`(?<!\\p{L})${s}`, 'iu');
const PERSON = [
  // "Manda pra minha mãe. O nome do contato é Marisa": vale o nome que veio depois
  re("nome (?:d[eo]l[ea] |d[eo] |d[eo] contato |d[eo] contato d[eo]l[ea] |que (?:est[áa]|t[áa]) salvo )?(?:l[áa] )?(?:é|e|est[áa]|t[áa])\\s+(?:como\\s+)?" + WHO),
  re("contato d[eo]l[ea],? (?:é |que é |a |o )?" + WHO),
  re(`conversa\\s+(?:que (?:eu )?(?:tenho|tem) )?(?:com|d[oae])\\s+${WHO}`),
  re(`(?:mensagem|msg|recado|texto|zap|whats\\s?app|oi|ol[áa]|ok|print|imagem|foto)\\s+(?:l[áa] )?(?:${TO}|com)\\s+${WHO}`),
  re(`(?:lig(?:a|ue|ar|ando)|telefon\\p{L}+|chamada|liga[çc][ãa]o|v[ií]deo\\s?chamada|call)(?: de (?:voz|v[ií]deo|[áa]udio))?(?: (?:no|pelo|na) (?:meu )?(?:whats\\s?app|zap|discord))?\\s+(?:${TO}|com|d[oa])\\s+${WHO}`),
  re(`(?:fala|diz|avisa|escreve|mand|envi|pergunta|responde)\\p{L}*\\s+(?:(?:l[áa] )?(?:no|pelo) (?:meu )?(?:whats\\s?app|zap|discord) )?(?:${TO}|com|o|a)\\s+${WHO}`),
];
const NOT_PERSON = /^mim\b|^(mim|ele|ela|eles|voce|gente|todos|todo mundo|computador|pc|celular|telefone|lanterna|microfone|jarvis|whats ?app|zap|discord|lixeira|agente|ia|email|e mail|projeto|branch|main|painel|som|musica|tela|minha|meu|casa|luz|agenda|calendario|base)$/;
const TEXT = [
  /["“”'‘]([^"“”]{1,1500})["“”'’]\s*(?:pr[ao]|para)?.{0,30}$/su,
  re('(?:(?:que (?:est[áa]|esteja) )?escrit[oa]|escrevendo|dizendo|falando|desejando|perguntando|avisando|com (?:o texto|a mensagem|a frase))\\s*:?\\s+(?:assim:? |que |o seguinte:? )?(.+)$'),
  /:\s*(.+)$/su,
  re("(?:fala|diz|avisa|pergunta|escreve|manda|responde)\\p{L}*\\s+(?:para|pra|pro|ao|à|o|a)\\s+.{2,60}?\\s+que\\s+(.+)$"),
  /(?:^|[.!?,]\s+)(?:e\s+)?(?:fala|fale|diz|diga|escreve|escreva)(?:\s+(?:assim|s[óo]|l[áa]|isso))?[,:]?\s+(?!(?:com|para|pra|pro|que voc)\b)([^.]+(?:\.\s*[^.]+)*)\.?$/iu,
  re('(?:mand|envi)\\p{L}*\\s+(?:um |uma )?((?!(?:uma? )?(?:mensagem|msg|recado)|isso|ess[ea])[\\p{L}]+(?:\\s+[\\p{L}]+){0,3}?)\\s+(?:para|pra|pro|ao)\\s+(?!ele|ela).+$'),
  re('(?:e\\s+)?(?:coloc\\p{L}*|escrev\\p{L}*|digit\\p{L}*|bot\\p{L}*|mand\\p{L}*|envi\\p{L}*|fal\\p{L}*|diz\\p{L}*|respond\\p{L}*)\\s+(?:um |uma )?((?!mensagem|msg|(?:para|pra|pro|ao)\\s)[^.!?]+?)\\s+(?:para|pra|pro|ao)\\s+(?:ele|ela|eles|elas)(?!\\p{L}).*$'),
];
export const PANEL_IMAGE = /\b(on ?-?board|onibord|dashboard|painel|interface|jarvis)\b/;
const CALL = /\b(lig(a|ar|ue|ando)|telefon\w+|chamada|ligacao|video ?chamada|call)\b/;
const WRITES = /\b(mensagem|msg|recado|escrev\w*|escrit\w*|mand\w*|envi\w*|diz|dizendo|fala|falando|avisa\w*|respond\w*|pergunt\w*|coloc\w*|digit\w*|bot[ae]\w*)\b/;
const WAIT_MS = 60000;

let waiting = null;
/** Última pessoa e programa: "manda outra pra ele". */
let recent = { at: 0 };
/** O recado pedido por último, enviado ou não. */
let draft = null;
const RECENT_MS = 10 * 60 * 1000;
export const forgetChat = () => { waiting = null; recent = { at: 0 }; draft = null; };
const pattern_ = /\bnome\b|\bcontato\b/i;
/** "Caramba!" depois de "Para quem?" não é o nome de ninguém. */
const EXCLAIM = /^(caramba|nossa|poxa|puxa|droga|eita|opa|uau|ue|aff|credo|meu deus|que isso|serio|legal|beleza|obrigad[oa]|valeu|calma|espera|ta|ok|hum+|ah|oi|ola|alo)( \w+)?$/;
const VAGUE = /^(uma|um|outra|alguma|algum) (certa |certo )?(pessoa|amig[oa]|contato|cara|alguem)$|^(alguem|pessoa|(certa|determinada) pessoa)$/;
/** Quem é da família raramente está salvo assim: o Jarvis pergunta uma vez e guarda. */
const FAMILY = /(?<!\p{L})(m[ãa]e|pai|irm[ãa]o?|v[óo]|av[óôo]|tia|tio|prim[oa]|espos[oa]|marido|mulher|namorad[oa]|sogr[oa]|filh[oa]|chefe)(?!\p{L})/iu;
/** "Manda a mensagem que eu falei": o texto é o de antes. */
const SAME_TEXT = /\b(que (eu )?(te )?(falei|disse|pedi|mandei)|essa mensagem|a mesma mensagem|aquela mensagem)\b/;
const SCHEDULED = /\b(mensage(m|ns)|recados?)\b.*\b(agendad|programad)\w*|\b(agendad|programad)\w* .*\bmensage(m|ns)\b/;
const PLAN = /\b(agend(a|ar|e|ando)|program(a|ar|e|ando))\b/;
const TIME = new RegExp(`(?<!\\p{L})(?:exatamente |bem )?(?:(?:[àa]s?|para as?|pras?) )?(?:(?:meia[- ]noite|meio[- ]dia)(?: e ${MINUTE})?|\\d{1,2}(?:h\\d{0,2}|:\\d{2}| horas?))(?: em ponto)?(?: da (?:manh[ãa]|tarde|noite))?(?!\\p{L})`, 'giu');
const IMAGE = /\b(print|screenshot|captura de tela|foto da (minha )?tela|imagem d[oa] (tela|painel|jarvis))\b/;
const picture = (t) => (PANEL_IMAGE.test(t.replace(/^jarvis /, '')) ? 'painel' : /\b(tir\w+|bat[ae]\w*|captur\w+|faz|fazer|agora)\b/.test(t) || !/\bultim[oa]\b/.test(t) ? 'tela' : 'ultimo');
/** "Está vendo esse 'norte zx'?" */
const POINTED = /(?:vendo|olha|ess[ea]|est[ea]|aquel[ea]|chamad[oa]|nome(?: d[eo]l[ea])? (?:é|e))\s+(?:(?:ess[ea]|est[ea]|aquel[ea]|[oa]|contato|pessoa|cara|usu[áa]rio)\s+)*["“”'‘]([^"“”'’]{2,40})["“”'’]/iu;

const tidy = (s) => String(s).replace(/\s+/g, ' ').trim()
  .replace(/[\s,]+(?:por favor|(?:l[áa] )?(?:no|pelo) (?:meu )?(?:whats\s?app|zap|discord)|(?:pra|para) (?:mim|ele|ela))[.!]?$/iu, '')
  .replace(/^(?:um|uma)\s+(?=ok\b|oi\b|ol[áa]\b)/iu, '').replace(/(?<![.])\.$/, '').trim();

/** @returns {{ acao: 'enviar'|'ligar'|'abrir'|'imagem'|'sair'|'desistir', app: 'whatsapp'|'discord', nome?: string, texto?: string, video?: boolean }|null} */
export function chatRequest(text, now = Date.now()) {
  // "Para o... pro... pra uma pessoa": quem fala procura a palavra
  const said = stripWakeWord(String(text)).trim().replace(/\b(?:(?:pro|pra|para o|para a|para|ao)\s*(?:\.{2,}|…|,)\s*)+(?=(?:pro|pra|para|ao)\b)/giu, '')
    .replace(/\b(pr[ao]|para o|ao|do|com o) (?:meu )?contato (?=\p{L})/giu, '$1 ')
    .replace(/\b(?:pra|para) mim,?\s+(?=(?:pra|para|pro|ao)\s+\p{L})/giu, '') // "manda pra mim, pra Ana"
    .replace(/\b(?:pra|para|pro) (?:ela|ele),?\s+(?=(?:pra|para|pro|ao)\s+\p{L})/giu, '')
    .replace(/\b(?:pra|para) mim mesm[oa](?: (?:l[áa] )?no meu contato(?: pessoal)?)?\b/giu, 'para eu');
  const t = normalize(said);
  if (waiting && now - waiting.at < WAIT_MS) {
    const { falta, pedido, opcoes = [], denovo } = waiting;
    // Não achou da primeira vez: a frase seguinte pode ser só o nome certo, ou já outro assunto
    const other = denovo && (/^(que|qual|quais|quem|quant\w+|quando|como|onde)\b/.test(t) || !/\bnome\b|\bsalv[oa]\b|^(e|eh) /.test(t) && (t.split(' ').length > 3 || APP.test(said) || CALL.test(t) || WRITES.test(t) || matchIntent(said).intent || pcRequest(said)));
    if (/^(nao|cancela\w*|deixa( pra la| quieto)?|esquece|nenhum\w*)\b|^para$/.test(t)) return { acao: 'desistir', app: pedido.app };
    if (falta === 'texto') return { ...pedido, texto: tidy(said) };
    if (falta === 'nome' && !other && !said.match(POINTED)) {
      const nome = tidy(said).replace(/\s+(?:é|eh|e) (?:[oa] )?(?:nome d[eo] )?(?:meu )?(?:pr[óo]prio )?contato$/iu, '').replace(/^(?:[oa] )?(?:meu )?contato (?:é|eh|e|chama|se chama)\s+/iu, '').replace(/^(?:(?:o )?nome (?:d[eo]l[ea] |d[eo] contato )?(?:[ée]|est[áa])\s+)/iu, '').replace(/^(?:(?:é|e|para|pra|pro|ao|com|o|a|manda|liga)\s+)+/iu, '').replace(/[?!.]+$/, '');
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
  if (app === 'discord' && /\b(deslog\w+|sai(r)? da (minha )?conta|troc\w+ (de |a )?conta|sair do login|desconect\w+|faz\w* logout)\b/.test(t)) return { acao: 'sair', app };
  if (app === 'discord' && /^((voce )?(consegue|pode) |(eu )?(quero|preciso) (que voce )?)?(sai|sair|saia)( (la|ai|ali|pra mim|para mim))? do( meu)? discord( (pra|para) mim)?$/.test(t)) return { acao: 'sair', app };
  if (/^(como|por ?que|o que|qual|quando|nao)\b/.test(t)) return null;
  // Só perguntou se dá: "você consegue agendar uma mensagem para uma certa pessoa?"
  if (PLAN.test(t) && /\bmensagem\b/.test(t) && /\b(consegue|pode|poderia|tem como|da para|daria)\b/.test(t) && (/\b(alguem|certa pessoa|uma pessoa)\b/.test(t) || !/\b(para|pra|pro)\b(?! mim\b)/.test(t))) return { acao: 'como-agendar', app: app ?? 'whatsapp' };
  let nome = null;
  // "Mandar exatamente meia-noite para a Ana": a hora no meio separa o verbo do nome
  for (const s of [said, said.replace(TIME, ' ').replace(/\s+/g, ' ')]) for (const pattern of PERSON) {
    const who = nome ? null : s.match(pattern)?.[1]?.trim();
    if (who && !NOT_PERSON.test(normalize(who))) nome = who;
  }
  const pronoun = /\b(para|pra|pro|com|d)\s?(ele|ela)\b/.test(t);
  const known = now - recent.at < RECENT_MS ? recent : waiting && now - waiting.at < RECENT_MS ? { app: waiting.pedido.app, texto: waiting.pedido.texto } : {};
  if (known !== recent && draft && now - draft.at < RECENT_MS) known.texto ??= draft.texto;
  const pointed = said.match(POINTED)?.[1]?.trim();
  if (!nome && pronoun && (pointed || known.nome) && (WRITES.test(t) || CALL.test(t))) nome = pointed ?? known.nome;
  if (!nome && app && IMAGE.test(t) && WRITES.test(t)) return { acao: 'imagem', app, imagem: picture(t) };
  // Pediu uma mensagem e não deu para saber de quem: pergunta aqui. A IA não envia nada, só enrolaria
  const spare = normalize(spokenHour(said)).replace(/\b(\d{1,2}) e (\d{2})\b/g, (m, h, min) => (h < 24 && min < 60 ? `as ${h}:${min}` : m));
  const later = !nome && /\bas \d+|\b(meia[- ]noite|meio[- ]dia|amanha)\b/.test(spare) ? when(spare, now) : null;
  if (!nome && /^((eu )?(quero|preciso|queria) |voce |pode |consegue |que voce )*(mand|envi)\w*\b/.test(t) && /\b(mensagem|msg|recado)\b/.test(t) && !/\b(commit|agente|erro)\b/.test(t)) return { acao: 'enviar', app: app ?? 'whatsapp', ...(/:\s*\S|\b(dizendo|falando|escrito)\b/.test(said) ? { texto: TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map(tidy)[0] } : {}), ...(later > now ? { em: later } : {}) };
  if (!nome) return null;
  const opened = lastOpened(now);
  const place = app ?? known.app ?? (/^(discord|whatsapp)$/.test(normalize(opened ?? '')) ? normalize(opened) : null);
  const chat = /\b(conversa|mensagem|msg|recado)\b/.test(t);
  const call = CALL.test(t) && !/\b(mensagem|msg|escrev\w*|mand\w*)\b/.test(t);
  const twice = /\b(?:pra|para|pro) (?:ela|ele),?\s+(?:pra|para|pro|ao)\b/i.test(String(text)); // "envia para ela, para a Ana"
  if (!app && !twice && !(/\bconversa\b/.test(t) && WRITES.test(t)) && !pointed && !IMAGE.test(t) && !(pronoun && place) && !(call && /\b(lig(a|ue|ar)|chamada|ligacao|video ?chamada) (de \w+ )?(para|pra|pro|com|o|a)\b/.test(t)) && !/\b(manda|mande|mandar|envia|envie|enviar|escreve)\b.*\b(mensagem|msg|recado)\b/.test(t)) return null;
  const base = { app: place ?? 'whatsapp', nome, ...(place ? {} : { livre: true }) };
  if (VAGUE.test(normalize(nome))) return { acao: call ? 'ligar' : 'enviar', app: base.app, ...(call ? {} : { texto: TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map(tidy)[0] }) };
  if (IMAGE.test(t)) return /\b(mand|envi|coloc|bot|compartilh|jog|pass)\w*\b/.test(t) ? { acao: 'imagem', ...base, imagem: picture(t) } : null;
  if (call) return { acao: 'ligar', ...base, video: /\bvideo\b|\bvideochamada\b/.test(t) };
  const spoken = pointed ? said.replace(POINTED, ' ') : said; // o nome entre aspas não é o recado
  // "Pra Ana feliz natal": nome com maiúscula e o recado logo depois
  const joined = nome.match(/^(\p{Lu}[\p{L}'-]*(?:\s+(?:(?:d[aeo]s?)\s+)?\p{Lu}[\p{L}'-]*)*)\s+(\p{Ll}.*)$/u);
  const family = said.match(FAMILY)?.[1];
  if (family && normalize(family) !== normalize(nome) && pattern_.test(said)) base.apelido = normalize(family);
  const texto = SAME_TEXT.test(t) ? known.texto : TEXT.map((p) => spoken.match(p)?.[1]).filter(Boolean).map(tidy).find((s) => s && normalize(s) !== normalize(nome) && !/^(l[áa]\s)?n[oa] (whats\w*|zap|discord)$/iu.test(s))
    ?? (joined && WRITES.test(t) ? tidy(said.slice(said.indexOf(joined[2]))) : undefined)
    // "Envia para a Ana. Oi, tudo bem?": o que vem depois do nome
    ?? (/\b(mand|envi)\w*/.test(t) ? tidy(said.split(new RegExp(`${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[.:,;]\\s+`, 'u'))[1] ?? '').replace(/^(?:(?:l[áa] )?(?:no|pelo) (?:whats\w*|zap|discord)|(?:mand|envi|fal|diz)\p{L}*(?: isso)?)$/iu, '') || undefined : undefined);
  if (joined && texto && said.slice(said.indexOf(joined[2])).startsWith(texto.slice(0, 5))) base.nome = joined[1];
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
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (/^(sim|pode|nao$|cancela|deixa|esquece|isso$|confirm)/.test(t) || !pedido.nome) return null;
  const novo = said.match(/^(?:n[ãa]o,?\s+)?(?:[ée]|era|eu (?:falei|disse)|quis dizer)\s+(?:para |pra |pro |com |[oa] )*([\p{L}][\p{L}\d_.'-]*(?:\s+(?!com\b|que\b|mesmo\b)[\p{L}\d][\p{L}\d_.'-]*){0,2})/iu)?.[1];
  if (novo && !NOT_PERSON.test(normalize(novo))) return similarNames([pedido.nome], novo).hits.length ? { pedido, mesmo: true } : { pedido: { ...pedido, nome: novo, certo: false } };
  const later = pedido.acao === 'enviar' && t.split(' ').length <= 10 && /\b(agend\w*|program\w*|so|meia[- ]noite|meio[- ]dia|as \d+|amanha|em \d+)\b/.test(normalize(spokenHour(said))) ? when(normalize(spokenHour(said)), now) : null;
  if (later) return { pedido: { ...pedido, em: later } };
  const texto = pedido.acao === 'enviar' && said.match(/^(?:n[ãa]o,?\s+)?(?:troca|muda|coloca|escreve|bota|p[õo]e|manda)(?:\s+(?:o texto|a mensagem))?\s+(?:para|pra|por|assim:?|s[óo])?\s*(.+)$/iu)?.[1];
  return texto ? { pedido: { ...pedido, texto: tidy(texto.replace(/["“”]/g, '')) } } : null;
}

const moment = (ms) => new Date(ms).toLocaleString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

async function captureFor(what) {
  const { lastShot, panelShot, screenShot } = await import('./captures.js');
  return what === 'painel' ? panelShot() : what === 'ultimo' ? lastShot() : screenShot();
}

const PROBLEM = {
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
  'sem-campo': (a, n) => `Não consegui abrir a conversa com ${n} no ${a}. Não enviei nada.`,
  'nao-escreveu': (a, n) => `O ${a} não aceitou o texto em segundo plano, e não passei na frente do que você está fazendo. Não enviei nada. Se quiser, diga: abre a conversa com ${n}.`,
  'tela-cheia': (a) => `Para mandar imagem, preciso abrir o ${a} na frente, e você está com algo em tela cheia. Peça de novo quando sair.`,
  'nao-colou': () => 'A imagem não entrou na conversa. Não enviei nada.',
};

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runChat(r, { confirmed = false, drive = driveChat, capture = captureFor, windows = process.platform === 'win32', now = Date.now } = {}) {
  let app = NAMES[r.app];
  waiting = null;
  if (r.acao === 'desistir') return { fala: 'Tudo bem, não enviei nada.' };
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const failed = (res) => {
    const fala = (PROBLEM[res.estado] ?? ((a) => `Não consegui mexer no ${a} agora. Não enviei nada.`))(app, r.nome);
    if (r.dito) noteFailure(r.dito, `não deu certo: ${fala}`); // aparece na auditoria
    return { fala };
  };
  if (r.acao === 'sair') {
    if (!confirmed) return { pergunta: 'Saio da conta do Discord que está aberta neste computador? Para entrar de novo, vai precisar do e-mail e da senha.', pedido: r };
    const res = await drive('discord', { op: 'sair' });
    return res.estado === 'ok' ? { fala: 'Saí da conta. A tela de entrar está aberta: é só colocar o seu e-mail e a sua senha.' } : failed(res);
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
  if (r.texto) draft = { texto: r.texto, at: now() };
  if (r.nome && !r.certo && !r.apelido) {
    const known = nickOf(r.nome);
    if (known) r = { ...r, nome: known };
    else if (FAMILY.test(r.nome) && r.nome.split(' ').length === 1) r = { ...r, apelido: normalize(r.nome) };
  }
  if (!r.nome) {
    waiting = { at: now(), falta: 'nome', pedido: r };
    return { fala: `Para quem, no ${app}? Diga o nome.` };
  }
  if (r.acao === 'enviar' && !r.texto) {
    waiting = { at: now(), falta: 'texto', pedido: r };
    return { fala: `O que eu escrevo para ${r.nome}?` };
  }
  if (!confirmed) {
    let { nome } = r;
    let unico = false;
    if (!r.certo) {
      let res = await drive(r.app, { op: 'buscar', nome, termos: [nome] });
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
      // Não disse o aplicativo: a pessoa pode estar no outro
      if (!names.length && r.livre) {
        const other = r.app === 'whatsapp' ? 'discord' : 'whatsapp';
        res = await drive(other, { op: 'buscar', nome, termos: spellings(nome) });
        if (res.estado === 'ok') ({ hits: names, best } = similarNames(res.nomes ?? [], nome));
        if (!names.length) {
          waiting = { at: now(), falta: 'nome', denovo: true, pedido: r };
          return { fala: `Não achei ${nome} no WhatsApp nem no Discord. ${r.apelido === normalize(nome) ? 'Como essa pessoa está salva? Diga só o nome, e eu guardo para a próxima.' : 'Diga o nome como está salvo lá.'}` };
        }
        r = { ...r, app: other };
        app = NAMES[other];
      }
      if (!names.length) {
        waiting = { at: now(), falta: 'nome', denovo: true, pedido: r };
        return { fala: r.apelido === normalize(nome) ? `Não achei ${nome} no ${app}. Como essa pessoa está salva lá? Diga só o nome, e eu guardo para a próxima.` : `Não achei ${nome} no ${app}. Diga o nome como está salvo lá.` };
      }
      if (names.length > 1 && !best) {
        waiting = { at: now(), falta: 'quem', pedido: r, opcoes: names };
        return { fala: `Achei ${names.length}: ${names.join('; ')}. Qual deles?` };
      }
      nome = best ?? names[0];
      if (res.repetidos?.includes(nome)) return failed({ estado: 'repetido' });
      unico = true;
    }
    const pedido = { ...r, nome, certo: true, ...(unico ? { unico } : {}) };
    if (r.acao === 'ligar') return { pergunta: `Faço uma chamada de ${r.video ? 'vídeo' : 'voz'} para ${nome} no ${app}?`, pedido };
    if (r.acao === 'imagem') return { pergunta: `Envio ${r.imagem === 'painel' ? 'a imagem do painel do Jarvis, com o que aparece nele,' : r.imagem === 'ultimo' ? 'o último print' : 'um print da tela inteira, como está agora,'} para ${nome} no ${app}?`, pedido };
    if (r.acao === 'enviar' && r.em) return { pergunta: `Agendo para ${moment(r.em)}, para ${nome} no ${app}: “${r.texto}”?`, pedido };
    if (r.acao === 'enviar') return { pergunta: `Envio para ${nome}, no ${app}: “${r.texto}”?`, pedido };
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
  recent = { at: now(), app: r.app, nome: r.nome };
  const res = await drive(r.app, { op: r.acao, nome: r.nome, ...(r.unico ? { unico: true } : {}), texto: r.texto, video: r.video, imagem });
  if (res.estado !== 'ok') return failed(res);
  if (r.acao === 'abrir') return { fala: `Abri a conversa com ${r.nome} no ${app}.` };
  if (r.acao === 'enviar') return { fala: `Enviei para ${r.nome}.` };
  if (r.acao === 'imagem') return { fala: `Enviei a imagem para ${r.nome}.` };
  return { fala: `Chamando ${r.nome}.` };
}
