import { editDistance, normalize, stripPoliteness, stripWakeWord } from '../voice/intentMatcher.js';
import { listDevices, showApp } from './adb.js';
import { nickOf } from '../pc/contacts.js';
import { lastOpened, rememberOpen } from '../pc/requests.js';
import { askPhone, panelPhones } from '../painel/link.js';
import { about, fromPerson, parseNotifications, sayNotifications } from './notifications.js';

/** O que o computador pode pedir ao aplicativo do celular. Lista fechada. */
export const PHONE_ACTIONS = new Set(['abrir', 'tocar', 'parar', 'bateria', 'volume', 'lanterna', 'mensagem', 'notificacoes', 'tempo-tela', 'acender', 'ajustes']);
/** Telas de configuração do Android que o Jarvis sabe abrir. */
const SECTIONS = [
  ['bluetooth', /\bbluetooth\b/], ['wifi', /\bwi ?fi\b|\binternet\b|\bredes?\b|\bconex(ao|oes)\b/], ['notificacoes', /\bnotificac\w+\b/], ['som', /\b(som|sons|volume|toque|audio|vibracao)\b/],
  ['bateria', /\bbateria\b/], ['armazenamento', /\b(armazenamento|espaco|memoria)\b/], ['localizacao', /\b(localizacao|gps)\b/], ['seguranca', /\b(seguranca|senha|bloqueio|digital|biometria)\b/], ['acessibilidade', /\bacessibilidade\b/],
  ['data', /\b(data|hora|relogio)\b/], ['idioma', /\b(idioma|lingua|teclado)\b/], ['aplicativos', /\b(apps?|aplicativos?|permiss(ao|oes))\b/], ['sobre', /\b(sobre o (telefone|celular|dispositivo)|versao|sistema)\b/], ['tela', /\b(tela|display|brilho|inatividade|papel de parede)\b/],
];
const FROM_ACTION = { 'tempo-tela': 'tela', volume: 'som', bateria: 'bateria', notificacoes: 'notificacoes' };
const PHONE_SUBJECT_MS = 3 * 60 * 1000;
/** O último pedido feito ao celular: "agora entra na opção tela" continua nele. */
let recent = { at: 0 };
export const forgetPhone = () => { recent = { at: 0 }; };
export const phoneSubject = (now = Date.now()) => (recent.acao && now - recent.at < PHONE_SUBJECT_MS ? recent : null);

/**
 * "O que é esse Buser, o que está aparecendo?", "essa mensagem do Carlos é o quê?":
 * logo depois de ouvir as notificações, é delas que a pessoa fala, não de e-mail nem do dicionário.
 */
function aboutNotifications(t) {
  const before = phoneSubject();
  if (before?.acao !== 'notificacoes' || /\b(e ?mails?|thunderbird|computador|pc|tv|mand\w+ (uma )?mensagem|envi\w+)\b/.test(t)) return false;
  if (!/\b(o que|oque|o que e|quem|qual|quais|sobre o que|le|ler|leia|mostr\w+)\b|\bo que$/.test(t)) return false;
  if (/\b(aparec\w+|notificac\w+|mensage(m|ns)|recados?)\b/.test(t)) return !/\b(quais|quantas|tem|tenho|chegou|chegaram|nov[ao]s?)\b/.test(t);
  const names = normalize(before.resposta ?? '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 5 && !/^(notificacoes|celular|mensagem|mensagens|outras|conversas|aplicativo|aplicativos|segundo|plano)$/.test(w));
  return /\b(ess[ea]s?|dess[ea]s?|aquel[ea]s?)\b/.test(t) && t.split(' ').some((w) => w.length >= 5 && names.some((n) => n === w || editDistance(n, w) <= 2));
}

/** "Abre as configurações nessa parte", "clica lá na tela": uma tela de configuração do celular. */
function settingsRequest(t, phoneSaid) {
  const before = phoneSubject();
  if ((!phoneSaid && !before) || /\b(computador|pc|notebook|windows|jarvis|tv|projeto|nao|aument\w+|diminu\w+|mud\w+|coloc\w+|deix\w+|alter\w+)\b/.test(t)) return null;
  if (!/\b(abr\w+|entr\w+|mostr\w+|clic\w+|toc[ao]\w*|toque|aperta\w*|vai|ir|ver|acess\w+|me leva)\b/.test(t)) return null;
  const inSettings = before && (before.acao === 'ajustes' || FROM_ACTION[before.acao] || /^(configurac|ajustes)/.test(normalize(before.alvo ?? '')));
  const named = /\b(configurac\w+|ajustes?|opc(ao|oes)|parte|menu|secao|aba)\b/.test(t);
  if (!named && !(phoneSaid && /\b(clic\w+|aperta\w*|entr\w+)\b/.test(t)) && !(inSettings && /\b(clic\w+|toc\w+|toque|aperta\w*|entr\w+)\b/.test(t))) return null;
  // "pra eu ver se está 2 minutos" e "do meu celular" não dizem qual tela
  const about = t.replace(/\b(para|pra) (eu|mim) .*$/, ' ').replace(new RegExp(`\\b[nd]?o (meu )?${PHONE}\\b`, 'g'), ' ');
  const section = SECTIONS.find(([, re]) => re.test(about))?.[0];
  if (section) return { acao: 'ajustes', alvo: section };
  if (before && /\b(ness[ea]|dess[ea]|nest[ea]|dest[ea]|naquel[ea]|ai|la|nisso|disso|isso)\b/.test(about)) { const same = before.acao === 'ajustes' ? before.alvo : FROM_ACTION[before.acao]; if (same) return { acao: 'ajustes', alvo: same }; }
  return /\b(configurac\w+|ajustes)\b/.test(about) && !phoneSaid ? { acao: 'abrir', alvo: 'configuracoes' } : null;
}
const SENDER = "(?:meu |minha )?(\\p{Lu}[\\p{L}'-]+(?:\\s+\\p{Lu}[\\p{L}'-]+)?|pai|m[ãa]e|irm[ãa]o?|v[óô]|av[óô]|ti[oa]|prim[oa]|espos[oa]|marido|namorad[oa]|chefe)(?!\\p{L})";
const MESSAGE_OF = [new RegExp(`(?:mensage(?:m|ns)|recados?)\\s+(?:que\\s+)?(?:d?[eoa]s?\\s+)${SENDER}`, 'u'), new RegExp(`(?<!\\p{L})(?:o|a|meu|minha)\\s+${SENDER}\\s+(?:(?:ele|ela)\\s+)?(?:acabou de )?(?:me )?(?:mand|envi|deix)(?:ou|ar)`, 'iu')];
/** "Visualiza a mensagem do meu pai", "meu pai mandou mensagem, só quero ver". @returns {string|null} de quem */
function messageFrom(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said);
  if (!/\b(mensage(m|ns)|recados?)\b/.test(t) || !/\b([vt]i[sz]ualiz\w*|le|ler|leia|lendo|ve|ver|veja|olha|mostr\w*|abr[aei]\w*|o que .*mandou)\b/.test(t)) return null;
  if (/\b(e ?mails?|discord|commit\w*|computador|pc|agendad\w*|manda|mande|mandar|envia|envie|enviar|escreve|diz|dizendo|falando|audio)\b/.test(t)) return null;
  const who = MESSAGE_OF.map((re) => said.match(re)?.[1]).find(Boolean);
  return who && !/^(whats\w*|discord|jarvis|google|github|telegram|instagram)$/.test(normalize(who)) ? who : null;
}
const AMOUNT = { um: 1, dois: 2, tres: 3, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30, meia: 30 };
/** "Dez minutos", "30 segundos", "meia hora" → segundos. */
function seconds(t) {
  const [, n, unit] = t.match(/\b(\d{1,4}|um|dois|tres|cinco|dez|quinze|vinte|trinta|meia) (segundos?|minutos?|horas?)\b/) ?? [];
  if (!n) return null;
  const value = AMOUNT[n] ?? Number(n);
  return n === 'meia' ? 1800 : value * (unit.startsWith('s') ? 1 : unit.startsWith('m') ? 60 : 3600);
}
const PHONE = '(?:celular|telefone|smartphone)';
const ON_PHONE = new RegExp(`\\b(?:l[a] |a[i] )?(?:n|d|pel)o (?:meu |seu )?${PHONE}\\b`);

/**
 * @param {string} text
 * @param {{ fromPhone?: boolean }} [opts] - dito no próprio celular: "aqui" é ele
 * @returns {{ acao: string, alvo?: string }|null}
 */
export function phoneRequest(text, { fromPhone = false } = {}) {
  // Abriu no computador, e a pessoa corrige: "não, no celular"
  const wrong = normalize(stripWakeWord(text)).match(/^(?:nao |era |eu ){1,2}(?:(?:quero|queria|quis dizer|falei|disse) )?(?:(?:que|para) )?(?:voce )?(?:abr\w+ )?(?:isso )?(?:n?o) (?:meu )?(?:celular|telefone)$/);
  if (aboutNotifications(normalize(stripWakeWord(text)).replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim())) return { acao: 'detalhe', sobre: String(text).slice(0, 200) };
  const from = messageFrom(text);
  if (from) return { acao: 'notificacoes', alvo: 'whatsapp', de: from };
  if (wrong && lastOpened()) return { acao: 'abrir', alvo: lastOpened() };
  let t = normalize(stripPoliteness(stripWakeWord(text)) || text);
  // "Prepara no celular uma mensagem dizendo chego às 9": abre o WhatsApp de lá com o texto; quem escolhe a pessoa e envia é ela
  const note = stripWakeWord(text).match(/\b(?:prepar|escrev|deix|coloc|mont)\p{L}*\b(?=.*\b(?:mensagem|whatsapp|zap)\b)(?=.*\b(?:celular|telefone)\b).*?(?:\b(?:dizendo|falando|escrito|com o texto)(?: que)?[:,]?\s+|:\s*)(.+)$/iu)?.[1]?.replace(/[\s,]+(?:l[áa] )?no (?:meu )?(?:celular|telefone)[.!]?$/iu, '').trim();
  if (note) return { acao: 'mensagem', alvo: note.slice(0, 500) };
  const phoneSaid = new RegExp(`\\b${PHONE}\\b`).test(t);
  const whats = /\b(whats\w*|zap\w*|wpp)\b/.test(t);
  const mine = phoneSaid || fromPhone;
  const settings = settingsRequest(t, phoneSaid);
  if (settings) return settings;
  // "Tem mensagem pendente no WhatsApp?": quem sabe é o celular
  if (!/\b(mand|envi|escrev|prepar|agend|program|diz|deslig|ativ|desativ|apag|limp|silenci|coloc)\w*/.test(t) && !/\b(e ?mails?|commits?|github|windows|discord|computador|pc|agendad\w+|chatgpt|gpt)\b/.test(t) && !/\b(o que e|como|por ?que)\b/.test(t)
    && (/\bnotificac\w+\b/.test(t) || ((mine || whats) && /\b(mensage(m|ns)|recados?)\b/.test(t) && /\b(pendente\w*|nov[ao]s?|nao lidas?|cheg\w+|recebi|tem|tenho|verific\w+|ve|ver|olha|mandou|mandaram)\b/.test(t)))) return { acao: 'notificacoes', alvo: whats ? 'whatsapp' : '' };
  if (mine && /\btela\b/.test(t) && !/\b(computador|pc|tv|notebook)\b/.test(t) && /\b(tempo|inatividade|demor\w+|(ligada|acesa) por|\d+ minutos|nao apag\w+|sempre (ligada|acesa))\b/.test(t)) {
    const s = seconds(t);
    return { acao: 'tempo-tela', alvo: s ? String(s) : /\b(qual|quanto)\b/.test(t) ? 'ver' : /\b(diminu\w+|menos|abaix\w+|reduz\w*)\b/.test(t) ? 'menos' : /\b(sempre|nao apag\w+|maximo)\b/.test(t) ? '1800' : 'mais' };
  }
  if (phoneSaid && (/\b(desbloque|destrav|destranc)\w*\b/.test(t) || (/\btela\b/.test(t) && /\b(acend|lig[aue])\w*\b/.test(t))) && !/\b(nao|como)\b/.test(t)) return { acao: 'acender' };
  if (/\bnao\b|\b(projetos?|emails?|codigo|pare(ar|ia)|conect\w+)\b/.test(t) || /\bn[oa] (meu )?(computador|pc|notebook)\b/.test(t)) return null;
  const here = fromPhone && /\baqui$/.test(t);
  const torch = /\blanterna\b/.test(t);
  const phone = new RegExp(`\\b${PHONE}\\b`).test(t);
  if (!phone && !here && !torch) return null;
  if (/\b(por ?que|como (funciona|economi\w+)|o que e|vicia\w*|compr\w+|melhor)\b/.test(t)) return null; // conversa
  if (torch) return /\b(o que|como)\b/.test(t) ? null : { acao: 'lanterna', alvo: /\b(deslig\w+|apag\w+)\b/.test(t) ? 'desligar' : 'ligar' };
  if (/\b(para|pare|parar) de (tocar|apitar|chamar)\b/.test(t)) return { acao: 'parar' };
  if (new RegExp(`\\b(perdi|cade|onde (esta|ta|foi|deixei)|ach\\w+|encontr\\w+|localiz\\w+|toc\\w+|apit\\w+|cham\\w+)\\b (?:(?:o|a|meu|esse|no|para|pra) )*${PHONE}\\b`).test(t) || new RegExp(`\\bfaz\\w* .*${PHONE} (tocar|apitar)`).test(t)) return { acao: 'tocar' };
  if (/\bbateria\b/.test(t)) return { acao: 'bateria' };
  if (/\b(volume|som)\b/.test(t)) return { acao: 'volume', alvo: /\b(aument\w+|sobe|mais)\b/.test(t) ? 'mais' : /\b(abaix\w+|diminu\w+|baixa|menos)\b/.test(t) ? 'menos' : t.match(/\b\d{1,3}\b/)?.[0] ?? 'mais' };
  if (phone && /\b(clic\w+|toque em|toca em|aperta\w*)\b/.test(t)) return { acao: 'nao-clica' };
  const verb = t.match(/\b(abr\w+|entr\w+|inici\w+|coloc\w+|bota)\b\s+(.+)$/);
  if (!verb || !(ON_PHONE.test(t) || here)) return null;
  t = verb[2].replace(ON_PHONE, ' ').replace(/\b(aqui|pra mim|para mim|por favor|agora)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(?:(?:n?[oa]s?|meus?|minhas?|um|uma|aplicativo|app|jogo|site)(?: d[eoa])? )+/, '');
  return t && t.split(' ').length <= 5 ? { acao: 'abrir', alvo: t.slice(0, 60) } : null;
}

const CLOSED = 'O celular não respondeu. Veja se ele está com internet e com os avisos do Jarvis ligados, em Ajustes no aplicativo. Assim ele me atende mesmo fechado.';
const DEFAULTS = { send: askPhone, devices: listDevices, show: showApp, connected: panelPhones, waitMs: 9000 };

/** Pede ao celular. Com o cabo, traz o aplicativo para a frente antes; o Android não deixa fazer isso de longe. */
export async function phoneAction({ acao, alvo = '', sobre = '', de = '' }, deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  if (acao === 'nao-clica') return 'No celular eu abro aplicativos e telas de configuração, mas não clico dentro deles. Diga qual tela você quer, por exemplo: abre as configurações de som do celular.';
  if (acao === 'detalhe') {
    recent.at = Date.now();
    const list = parseNotifications(await d.send({ acao: 'notificacoes', alvo: 'texto' }));
    if (!list) return 'Para ler o que está escrito, o aplicativo do celular precisa ser atualizado. Nele, toque em Ajustes, Aplicativo e Atualizar.';
    const chosen = about(list, sobre);
    d.cards?.(chosen);
    return sayNotifications(chosen, { detalhe: true });
  }
  recent = { acao, alvo, at: Date.now() };
  if (acao === 'abrir') rememberOpen(alvo);
  const order = { acao, alvo };
  // O aplicativo antigo ignora o "texto" e responde só quantas e de quem
  if (acao === 'notificacoes') order.alvo = alvo === 'whatsapp' ? 'whatsapp texto' : 'texto';
  /** A lista que o aplicativo mandou vira fala e cartões, venha de primeira ou depois de trazê-lo para a frente. */
  const ask = async () => {
    let answer = await d.send(order);
    if (acao !== 'notificacoes') return answer;
    const list = parseNotifications(answer);
    if (list && de) {
      const theirs = fromPerson(list, de);
      if (theirs.length) d.cards?.(theirs);
      answer = theirs.length ? sayNotifications(theirs, { detalhe: true }) : `Não há mensagem de ${nickOf(de) ?? de} nas notificações do celular. Se ela já foi aberta lá, sai da lista.`;
    } else if (list) { if (list.length) d.cards?.(list); answer = sayNotifications(list, { soWhatsApp: alvo === 'whatsapp' }); }
    if (answer) recent.resposta = answer; // só na memória, para entender "essa do Buser"
    return answer;
  };
  let answer = await ask();
  if (/^O celular não sabe fazer isso/.test(answer ?? '')) return 'O aplicativo do celular está em uma versão antiga. Nele, toque em Ajustes, Aplicativo e Atualizar.';
  if (answer && answer !== '@fundo') return answer;
  const [device] = (await d.devices().catch(() => [])).filter((x) => x.estado === 'device');
  if (!device) return answer === '@fundo' ? 'O Android não deixou abrir com o Jarvis fechado. No celular, abra o Jarvis, toque em Ajustes e permita abrir aplicativos de longe. É uma vez só.' : CLOSED;
  await d.show(device.serial).catch(() => {});
  const limit = Date.now() + d.waitMs;
  while (Date.now() < limit) {
    await new Promise((r) => setTimeout(r, Math.min(500, d.waitMs)));
    if (!(await d.connected())) continue;
    answer = await ask();
    if (answer && answer !== '@fundo') return answer;
  }
  return CLOSED;
}
