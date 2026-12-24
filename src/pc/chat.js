import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { driveChat } from './chat-window.js';

/**
 * Mensagem e ligação no WhatsApp e no Discord do computador. Nome e texto não
 * vão para a IA. Enviar e ligar sempre perguntam, com o nome achado e o texto.
 */
const NAMES = { whatsapp: 'WhatsApp', discord: 'Discord' };
const APP = /(?<!\p{L})(?:whats\s?app|whats|wpp|zap(?:\s?zap)?|discord)(?!\p{L})/iu;
const END = "(?=\\s+(?:e|é|n[oa]|pel[oa]|lá|aí|a[ií]|agora|escrev\\p{L}*|escrit\\p{L}*|diz\\p{L}*|falando|fala|que|com|mand\\p{L}*|envi\\p{L}*|coloc\\p{L}*|bot\\p{L}*|às|por|pra|para|pro|aqui|de (?:voz|v[ií]deo))(?!\\p{L})|\\s*[,.:;!?]|\\s*$)";
const WHO = `(?:o |a |meu |minha )?([\\p{L}][\\p{L}\\d_.'-]*(?:\\s+(?!(?:e|n[oa]|pel[oa])\\s)[\\p{L}\\d][\\p{L}\\d_.'-]*){0,3}?)${END}`;
const TO = '(?:para|pra|pro|ao|à)';
const re = (s) => new RegExp(`(?<!\\p{L})${s}`, 'iu');
const PERSON = [
  re(`conversa\\s+(?:que (?:eu )?(?:tenho|tem) )?(?:com|d[oae])\\s+${WHO}`),
  re(`(?:mensagem|msg|recado|texto|zap|whats\\s?app|oi|ok)\\s+(?:l[áa] )?(?:${TO}|com)\\s+${WHO}`),
  re(`(?:lig(?:a|ue|ar|ando)|telefon\\p{L}+|chamada|liga[çc][ãa]o|v[ií]deo\\s?chamada|call)(?: de (?:voz|v[ií]deo|[áa]udio))?(?: (?:no|pelo|na) (?:meu )?(?:whats\\s?app|zap|discord))?\\s+(?:${TO}|com|d[oa])\\s+${WHO}`),
  re(`(?:fala|diz|avisa|escreve|manda|envia|pergunta|responde)\\p{L}*\\s+(?:(?:l[áa] )?(?:no|pelo) (?:meu )?(?:whats\\s?app|zap|discord) )?(?:${TO}|com|o|a)\\s+${WHO}`),
];
const NOT_PERSON = /^mim\b|^(mim|ele|ela|eles|voce|gente|todos|todo mundo|computador|pc|celular|telefone|lanterna|microfone|jarvis|whats ?app|zap|discord|lixeira|agente|ia|email|e mail|projeto|branch|main|painel|som|musica|tela|minha|meu|casa|luz|agenda|calendario|base)$/;
const TEXT = [
  /["“”'‘]([^"“”]{1,1500})["“”'’]\s*(?:pr[ao]|para)?.{0,30}$/su,
  re('(?:(?:que (?:est[áa]|esteja) )?escrit[oa]|escrevendo|dizendo|falando|perguntando|avisando|com (?:o texto|a mensagem|a frase))\\s*:?\\s+(?:assim:? |que |o seguinte:? )?(.+)$'),
  /:\s*(.+)$/su,
  re("(?:fala|diz|avisa|pergunta|escreve|manda|responde)\\p{L}*\\s+(?:para|pra|pro|ao|à|o|a)\\s+.{2,60}?\\s+que\\s+(.+)$"),
  re('(?:mand|envi)\\p{L}*\\s+(?:um |uma )?((?!mensagem|msg|recado|isso|ess[ea])[\\p{L}]+(?:\\s+[\\p{L}]+){0,3}?)\\s+(?:para|pra|pro|ao)\\s+(?!ele|ela).+$'),
  re('(?:e\\s+)?(?:coloc\\p{L}*|escrev\\p{L}*|digit\\p{L}*|bot\\p{L}*|mand\\p{L}*|envi\\p{L}*|fal\\p{L}*|diz\\p{L}*|respond\\p{L}*)\\s+(?:um |uma )?((?!mensagem|msg|(?:para|pra|pro|ao)\\s).+?)\\s+(?:para|pra|pro|ao)\\s+(?:ele|ela|eles|elas)(?!\\p{L}).*$'),
];
const CALL = /\b(lig(a|ar|ue|ando)|telefon\w+|chamada|ligacao|video ?chamada|call)\b/;
const WRITES = /\b(mensagem|msg|recado|escrev\w*|escrit\w*|mand\w*|envi\w*|diz|dizendo|fala|falando|avisa\w*|respond\w*|pergunt\w*|coloc\w*|digit\w*|bot[ae]\w*)\b/;
const WAIT_MS = 60000;

let waiting = null;
export const forgetChat = () => { waiting = null; };

const tidy = (s) => String(s).replace(/\s+/g, ' ').trim()
  .replace(/[\s,]+(?:por favor|(?:l[áa] )?(?:no|pelo) (?:meu )?(?:whats\s?app|zap|discord)|(?:pra|para) (?:mim|ele|ela))[.!]?$/iu, '')
  .replace(/^(?:um|uma)\s+(?=ok\b|oi\b|ol[áa]\b)/iu, '').replace(/(?<![.])\.$/, '').trim();

/** @returns {{ acao: 'enviar'|'ligar'|'abrir'|'sair'|'desistir', app: 'whatsapp'|'discord', nome?: string, texto?: string, video?: boolean }|null} */
export function chatRequest(text, now = Date.now()) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (waiting && now - waiting.at < WAIT_MS) {
    const { falta, pedido, opcoes = [] } = waiting;
    if (/^(nao|cancela\w*|deixa( pra la| quieto)?|esquece|nenhum\w*|para)\b/.test(t)) return { acao: 'desistir', app: pedido.app };
    if (falta === 'texto') return { ...pedido, texto: tidy(said) };
    const order = t.match(/^(?:e |o |a )*(primeir|segund|terceir|quart|ultim)[oa]\b/)?.[1];
    const picked = order ? opcoes.at({ primeir: 0, segund: 1, terceir: 2, quart: 3, ultim: -1 }[order]) : opcoes.find((n) => normalize(n) === t.replace(/^(e )?(o|a|com o|com a|para o|para a) /, '')) ?? closest(opcoes, t);
    if (picked) return { ...pedido, nome: picked, certo: true };
  }
  const app = said.match(APP)?.[0].toLowerCase().startsWith('discord') ? 'discord' : APP.test(said) ? 'whatsapp' : null;
  if (/\b(celular|telefone)\b|\bme (lembr|avis)\w*/.test(t) || /\b(emails?|print|foto|imagem)\b/.test(t)) return null;
  if (app === 'discord' && /\b(deslog\w+|sai(r)? da (minha )?conta|troc\w+ (de |a )?conta|sair do login|faz\w* logout)\b/.test(t)) return { acao: 'sair', app };
  if (/^(como|por ?que|o que|qual|quando|nao)\b/.test(t)) return null;
  let nome = null;
  for (const pattern of PERSON) {
    const who = said.match(pattern)?.[1]?.trim();
    if (who && !NOT_PERSON.test(normalize(who))) { nome = who; break; }
  }
  if (!nome) return null;
  const chat = /\b(conversa|mensagem|msg|recado)\b/.test(t);
  const call = CALL.test(t) && !/\b(mensagem|msg|escrev\w*|mand\w*)\b/.test(t);
  if (!app && !(call && /\b(lig(a|ue|ar)|chamada|ligacao|video ?chamada) (de \w+ )?(para|pra|pro|com|o|a)\b/.test(t)) && !/\b(manda|mande|mandar|envia|envie|enviar|escreve)\b.*\b(mensagem|msg|recado)\b/.test(t)) return null;
  const base = { app: app ?? 'whatsapp', nome };
  if (call) return { acao: 'ligar', ...base, video: /\bvideo\b|\bvideochamada\b/.test(t) };
  const texto = TEXT.map((p) => said.match(p)?.[1]).filter(Boolean).map(tidy).find((s) => s && normalize(s) !== normalize(nome));
  if (texto) return { acao: 'enviar', ...base, texto: texto.slice(0, 1500) };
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
export function similarNames(names, said) {
  const want = sounds(said);
  const hits = [...new Set(names)].filter((n) => {
    const words = sounds(n);
    return want.length && words.some((_, i) => want.every((w, k) => words[i + k] === w));
  });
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
  'sem-botao': (a, n) => `Abri a conversa com ${n}, mas não achei o botão de ligar. Clique nele, por favor.`,
};

/** @returns {Promise<{ fala: string }|{ pergunta: string, pedido: object }>} */
export async function runChat(r, { confirmed = false, drive = driveChat, windows = process.platform === 'win32', now = Date.now } = {}) {
  const app = NAMES[r.app];
  waiting = null;
  if (r.acao === 'desistir') return { fala: 'Tudo bem, não enviei nada.' };
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const failed = (res) => ({ fala: (PROBLEM[res.estado] ?? ((a) => `Não consegui mexer no ${a} agora. Não enviei nada.`))(app, r.nome) });
  if (r.acao === 'sair') {
    const res = await drive('discord', { op: 'ajustes' });
    return res.estado === 'ok' ? { fala: 'Abri as configurações do Discord. Role a lista da esquerda até o fim e clique em Sair. Depois é só entrar com a sua conta.' } : failed(res);
  }
  if (r.acao === 'enviar' && !r.texto) {
    waiting = { at: now(), falta: 'texto', pedido: r };
    return { fala: `O que eu escrevo para ${r.nome}?` };
  }
  if (!confirmed) {
    let { nome } = r;
    if (!r.certo || r.app === 'discord') {
      let res = await drive(r.app, { op: 'buscar', nome, termos: [nome] });
      if (res.estado !== 'ok') return failed(res);
      let { hits: names, best } = r.app === 'discord' ? { hits: res.nomes ?? [], best: null } : similarNames(res.nomes ?? [], nome);
      if (!names.length && r.app === 'whatsapp') {
        res = await drive(r.app, { op: 'buscar', nome, termos: spellings(nome) });
        if (res.estado !== 'ok') return failed(res);
        ({ hits: names, best } = similarNames(res.nomes ?? [], nome));
      }
      if (!names.length) return { fala: `Não achei ${nome} no ${app}. Diga o nome como está salvo lá.` };
      if (names.length > 1 && !best) {
        waiting = { at: now(), falta: 'quem', pedido: r, opcoes: names };
        return { fala: `Achei ${names.length}: ${names.join('; ')}. Qual deles?` };
      }
      nome = best ?? names[0];
    }
    const pedido = { ...r, nome, certo: true };
    if (r.acao === 'ligar') return { pergunta: `Faço uma chamada de ${r.video ? 'vídeo' : 'voz'} para ${nome} no ${app}?`, pedido };
    if (r.acao === 'enviar') return { pergunta: `Envio para ${nome}, no ${app}: “${r.texto}”?`, pedido };
    r = pedido;
  }
  if (r.acao === 'abrir' && r.app === 'discord') return { fala: `Abri a conversa com ${r.nome} no Discord.` };
  const res = await drive(r.app, { op: r.acao, nome: r.nome, texto: r.texto, video: r.video });
  if (res.estado !== 'ok') return failed(res);
  if (r.acao === 'abrir') return { fala: `Abri a conversa com ${r.nome} no ${app}.` };
  if (r.acao === 'enviar') return { fala: `Enviei para ${r.nome}.` };
  return { fala: r.app === 'discord' ? `Pedi a chamada com ${r.nome}. Se não começar a tocar, clique no telefone, no alto da conversa.` : `Chamando ${r.nome}.` };
}
