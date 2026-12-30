import { normalize, oneSlip, stripPoliteness, stripWakeWord } from '../voice/intentMatcher.js';
import { volumeRequest } from './volume.js';
import { peek, put, recall } from '../voice/context.js';

/** "Abre o Chrome", "aumenta o volume", "bloqueia o PC": o que fazer no computador. */

const SITES = {
  youtube: 'https://www.youtube.com', notion: 'https://www.notion.so', gmail: 'https://mail.google.com', google: 'https://www.google.com', github: 'https://github.com', netflix: 'https://www.netflix.com', instagram: 'https://www.instagram.com', facebook: 'https://www.facebook.com',
  twitch: 'https://www.twitch.tv', twitter: 'https://x.com', linkedin: 'https://www.linkedin.com', chatgpt: 'https://chatgpt.com', yahoo: 'https://mail.yahoo.com', drive: 'https://drive.google.com', 'google drive': 'https://drive.google.com', 'whatsapp web': 'https://web.whatsapp.com',
};
const COMPUTER = '(?:o |a |meu |esse |este |do |da )*(?:computador|pc|maquina|windows|tela do (?:computador|pc))';
const TAIL = /\s*\b(por favor|(ai )?(para|pra) (mim|eu (ver|usar|jogar))|agora|ai|aqui|no (meu )?(computador|pc)|no windows|entendeu|ta|me)\s*$/;
/** Isto é do Jarvis, do git ou do e-mail, não um programa. */
const NOT_APP = /\b(emails?|branch(es)?|commits?|prs?|pull|tasks?|tarefas?|issues?|jira|readme|comandos?|resumo|relatorio|painel|agente|quarentena|contexto|servidor|projetos?|janela|tela|sessao|escuta|microfone|isso|ele|ela|esse|essa|extensao|site)\b/;

/** "Fecha agora o WhatsApp": a palavrinha antes do nome não é o nome. */
const lead = (s) => { let t = s; for (let p = ''; p !== t;) { p = t; t = t.replace(/^(agora|ai|la|logo|tambem|entao|ja|so|por favor|(para|pra) mim|o|a|os|as|meu|minha)\s+(?=\S)/, ''); } return t; };
/** Desligar só vale se a frase for só isso. "Desligar o PC. E aí eu ia tentar…" é alguém contando uma história. */
const ALONE = '(?: (?:agora|ja|de vez|ai|mesmo|por favor|(?:para|pra) mim|em um minuto|daqui a um minuto))*$';
/** "Vou dormir, desliga o computador", "desliga o PC que eu vou dormir": o motivo não muda o pedido. */
const BYE = /^(?:(?:eu|ja|bom|entao) )*vou dormir(?: ja| agora)? (?:(?:entao|e|ai|pode) )*|(?: (?:que|porque|pois))?(?: (?:eu|ja))* vou dormir(?: ja| agora)?$/g;
const OTHER_THING = /\b(tv|televisao|monitor|tela|luz|celular|telefone|microfone|servidor|bluetooth|mouse|som|escuta|jarvis)\b/;
const ALL = /^(?:tudo|(?:todos )?(?:os )?(?:meus )?(?:programas|aplicativos|apps)|todas (?:as )?(?:minhas )?(?:janelas|telas))(?: (?:que )?(?:(?:esta|ta|estao|tao|estiver\w*) )?(?:abert[oa]s?)?(?: (?:no|do) (?:meu )?(?:pc|computador))?)?(?: (?:menos|exceto|tirando|so nao) (.+))?$/;

const clean = (s) => { let t = s.trim(); for (let p = ''; p !== t;) { p = t; t = t.replace(TAIL, '').trim(); } return t; };

/** Programas que se pede a toda hora, para "chorme" e "discrod" virarem o nome certo. */
const COMMON = ['chrome', 'firefox', 'discord', 'whatsapp', 'spotify', 'telegram', 'youtube', 'netflix', 'valorant', 'notion', 'outlook', 'thunderbird', 'photoshop', 'obsidian', 'steam', 'brave', 'opera', 'excel'];
const letters = (w) => [...w].sort().join('');
/** Nome curto só aceita letras fora de ordem: "grave" não é Brave. @param {string} name */
export const fixProgram = (name) => name.split(' ').map((w) => (w.length < 5 || COMMON.includes(w) ? w
  : COMMON.find((c) => c[0] === w[0] && oneSlip(w, c) && (Math.min(w.length, c.length) >= 6 || (c.length > 5 && w.length === 5) || letters(w) === letters(c))) ?? w)).join(' ');

/** O que se diz antes do pedido: "tá, você consegue agora…". */
const HEAD = /^(ta bom|ta|ok|entao|agora|ai|beleza|certo|bom|olha|escuta|sim|por favor|faz (um|o) favor( para mim)?|voce|(consegue|pode|poderia|da para|tem como)( me)?|(eu )?(quero|queria|gostaria|preciso)( que voce| que| de)?|me)\s+/;
export const stripHead = (t) => { for (let p = ''; p !== t;) { p = t; t = t.replace(HEAD, ''); } return t; };

const LAST_MS = 3 * 60 * 1000;
const CLOSE_MS = 60 * 60 * 1000; // o jogo aberto há pouco ainda é "ele"
/** O último programa aberto, para "não, eu quero no PC". */
export const rememberOpen = (alvo, now = Date.now()) => put('programa', { alvo }, now);
export const lastOpened = (now = Date.now(), within = LAST_MS) => recall('programa', now, within)?.alvo ?? null;
export const lastOpenedAt = () => peek('programa').at;
/** Só corrige o lugar: "não, no computador", "era para abrir no PC". */
const WRONG_PLACE = /^(nao )?((eu )?(quero|queria|quis dizer|falei|disse|era)( (que|para) (voce )?)?( ?(abr\w+|isso))? ?)?(e )?n?[oa] (meu )?(pc|computador)( nao no (celular|telefone))?$/;

/** "Eu não quero que desligue", "cancela o desligamento". */
const stops = (t) => t.split(' ').length <= 25 && !OTHER_THING.test(t.replace(/^jarvis /, '')) && (/\b(cancela\w*|desist\w*|nao)\b.*\b(desligamento|reinicio|de desligar|reinicializacao)\b/.test(t)
  || new RegExp(`\\bnao (?:(?:eu )?(?:quero|e|era|precisa|vai|pode|me)(?: (?:que|para|pra|mais|voce))* )?(?:deslig|reinici)\\w*(?: ${COMPUTER})?(?: (?:nao|por favor|ta|agora|mais))*$`).test(t));

/** "Fecha o Google pra mim. O Chrome", "fecha o Discord e o WhatsApp": os nomes, na ordem. */
function closingList(text) {
  const after = stripWakeWord(String(text)).match(/(?<!\p{L})(?:fech|encerr)\p{L}*\s+(.+)$/iu)?.[1] ?? '';
  const parts = after.split(/[.,;]+\s*|\s+e\s+(?=[oa]s?\s)/iu).map((p) => fixProgram(lead(clean(normalize(p))))).filter((p) => p && !/^(por favor|obrigad[oa]|valeu|(para|pra) mim)$/.test(p));
  if (parts.some((p) => p.split(' ').length > 3 || NOT_APP.test(p))) return [];
  // "O Google. O Chrome": é o mesmo programa, dito duas vezes
  const names = parts.map((p) => (/^(google|chrome)$/.test(p) ? 'google chrome' : p));
  return [...new Set(names)].length === 1 && names.length > 1 ? [names[0], names[0]] : [...new Set(names)];
}

/** @returns {{ acao: string, alvo?: string, tipo?: 'pasta'|'jogo'|'app', url?: string, valor?: number, claro?: boolean }|null} */
/** "Eu queria fechar o PowerShell. Você consegue?": a pergunta do fim não é nome de programa. */
const CAN_YOU = /[\s,.;!?]+(?:(?:voc[êe]|vc|c[êe])\s+)?(?:consegue|conseguiria|pode|poderia|tem como|d[áa]|faz isso)(?:\s+(?:fazer isso|isso|(?:pra|para) mim|por favor))*\s*[?.!]*$/iu;
const SHELL = /\b(terminal|terminais|powershell|prompt de comando)\b/;
export function pcRequest(text) {
  text = String(text).replace(CAN_YOU, '').replace(/\s+(?:pra|para|pro|por|p)(?:\s+\p{L}{1,3})?\s*(?:\.{2,}|…)\s*$/iu, ''); // "abre meu WhatsApp pra vo...": a fala foi cortada
  const shell = normalize(stripWakeWord(text));
  if (SHELL.test(shell) && shell.split(' ').length <= 25 && /\b(quant[oa]s|quais|(ve|ver|vendo|enxerga\w*)|tem (algum|quantos)|(esta|estao|ta|tao) abert\w+|abas?|guias?)\b/.test(shell) && !/\b(fech|encerr|abr[ae]\b|abrir|mat[ae]r?\b|rod[ae]|execut|erro|projeto|agente)\w*/.test(shell)) return { acao: 'ver-terminais' };
  const volume = volumeRequest(text);
  if (volume) return volume;
  const plain = normalize(stripWakeWord(text));
  if (lastOpened() && WRONG_PLACE.test(plain) && /^(nao|era|eu|quero|queria)\b/.test(plain)) return pcRequest(`abre ${lastOpened()}`);
  const t = stripHead(normalize(stripPoliteness(stripWakeWord(text)) || text));
  // "Tenho o Notion instalado neste PC?", "quero baixar o Notion"
  const has = t.match(/\b(?:tenho|tem|esta|ta|foi|ja) (?:ja |aqui |o |a )*(.+?) (?:desktop |aqui |ja |esta |ta |app |aplicativo )*(?:instalad[oa]|baixad[oa])\b/) ?? t.match(/^(?:(?:o|a) )?(.+?) (?:ja )?(?:esta|ta|foi) (?:ja )?(?:instalad[oa]|baixad[oa])\b/) ?? t.match(/\b(?:instalad[oa]|baixad[oa])\b(?: (?:o|a|aqui|no (?:meu )?(?:pc|computador)))* (.+)$/);
  if (has && !NOT_APP.test(has[1]) && has[1].split(' ').length <= 4) return { acao: 'instalado', alvo: clean(has[1]) };
  const get = t.match(/^(?:baix(?:a|ar|e)|instal(?:a|ar|e)|(?:fazer|faz) (?:o )?download d[eo])(?: (?:o|a|do|da|aplicativo|app|programa))* (.+)$/);
  if (get && !/\b(nao|video|musica|arquivo|extensao|voz|atualizac\w+|volume|som|celular|telefone)\b/.test(t) && !NOT_APP.test(get[1])) {
    const alvo = clean(get[1].replace(/\b(?:para|pro|pra|no) (?:o )?(?:meu )?(?:pc|computador)\b.*$/, '').replace(/\b(desktop|da internet)$/, ''));
    if (alvo && alvo.split(' ').length <= 4) return { acao: 'baixar', alvo };
  }
  // "É o desktop, eu já baixei ele aqui": o programa, não o site
  if (lastOpened() && t.split(' ').length <= 22 && (/\b(desktop|programa|aplicativo)\b.*\b(baixei|baixad\w|instalei|instalad\w|abr\w+)\b/.test(plain) || /\b(baixei|instalei) (ele|ela|o app|o programa)\b/.test(plain) || /^(nao )?(e )?(o|no) (desktop|programa|aplicativo)( (dele|instalado))?$/.test(plain))) return { acao: 'abrir', tipo: 'app', alvo: lastOpened(), claro: true };
  if (lastOpened() && /\babr\w+ (ele|ela|isso)\b.*\b(internet|navegador|site|web)\b/.test(t)) { const alvo = normalize(lastOpened()); return SITES[alvo] ? { acao: 'abrir', tipo: 'site', alvo, url: SITES[alvo], claro: true } : pcRequest(`abre o site ${alvo}`); }
  // "Abre outro bloco de notas": só assim abre mais uma janela do que já está aberto
  const another = t.match(/^(?:abr\w+) (?:outr[oa]|(?:um |uma )?nov[oa]|mais uma?)( janela d[eoa])? (?!(?:aba|guia|nota|projeto|tarefa|branch|terminal|conversa|janela)\b)(.+)$/);
  if (another) { const r = pcRequest(`abre ${another[2]}`); if (r?.acao === 'abrir' && r.tipo !== 'site') return { ...r, novo: true }; }
  // "Agora fecha ele": o que acabou de abrir, não a janela da frente (um jogo põe a dele por cima)
  const mine = lastOpened(Date.now(), CLOSE_MS);
  if (mine && /^(?:(?:agora|e|entao|ai|pode) )*(?:fech|encerr)\w* (?:ele|ela|isso)(?: (?:pra mim|para mim|ai|agora|por favor))*$/.test(t.replace(/[.,!?]/g, ''))) return { acao: 'fechar', alvo: normalize(mine), claro: true };
  // "Agora fecha", sem dizer o quê: o programa que acabou de abrir, se nada mais novo (painel, TV) virou o assunto
  const bare = plain.replace(/[.,!?]/g, '').replace(/ (?:pra mim|para mim|por favor|ai)$/, '');
  const newer = Math.max(peek('painel').at, peek('tv').at) > lastOpenedAt();
  if (!newer && (mine && /^(?:(?:ta|ok|certo|e|ai|entao) )*(?:(?:agora|ja) (?:voce )?(?:pode )?|(?:voce )?pode )(?:fech|encerr)(?:a|ar|e)(?: agora)?$|^(?:fech|encerr)(?:a|ar|e) agora$/.test(bare) || lastOpened() && /^(?:fech|encerr)(?:a|ar|e)$/.test(bare))) return { acao: 'fechar', alvo: normalize(mine), claro: true };
  // "Verifica para mim e abre ele": o último programa citado
  if (lastOpened() && /(^|\be )abr\w+ (ele|ela|isso)( (pra|para) mim| ai| la| agora)?$/.test(t)) return pcRequest(`abre ${lastOpened()}`);
  if (stops(plain)) return { acao: 'nao-desligar' };
  if (/\bnao\b/.test(t) && !/^(fech|encerr)\w* .*\bso nao\b/.test(t)) return null;

  if (/\b(musica|video|faixa)\b/.test(t) && t.split(' ').length <= 6) {
    if (/\b(proxim\w+|pula\w*|passa\w*|avanca)\b/.test(t)) return { acao: 'proxima' };
    if (/\b(anterior|volta a musica|musica de antes)\b/.test(t)) return { acao: 'anterior' };
    if (/^(paus\w+|para|pare|continua\w*|despausa|toca|retoma)\b/.test(t)) return { acao: 'tocar' };
  }
  if (new RegExp(`^(bloque\\w+|trav\\w+|tranc\\w+) ${COMPUTER}`).test(t)) return { acao: 'bloquear' };
  if (stops(plain)) return { acao: 'nao-desligar' };
  if (new RegExp(`\\b(vai|ira|esta|ta|va) (mesmo )?(deslig\\w+|reinici\\w+) ${COMPUTER}|\\b${COMPUTER} vai (mesmo )?(deslig|reinici)\\w+`).test(plain) && plain.split(' ').length <= 16) return { acao: 'vai-desligar' };
  const order = t.replace(/[.,!?;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(BYE, '');
  if (new RegExp(`^(desliga\\w*) ${COMPUTER}${ALONE}`).test(t) || new RegExp(`^(deslig(?:a|ar|ue)) ${COMPUTER}${ALONE}`).test(order) && order !== t) return { acao: 'desligar' };
  if (new RegExp(`^(reinicia\\w*) ${COMPUTER}${ALONE}`).test(t) || new RegExp(`^(reinici(?:a|ar|e)) ${COMPUTER}${ALONE}`).test(order) && order !== t) return { acao: 'reiniciar' };
  if (/^(minimiza\w* (tudo|as janelas|todas)|mostra\w* a area de trabalho)/.test(t)) return { acao: 'minimizar' };

  if (/^((da|de|aperta|faz|usa|manda) )?(um |o )?alt ?(mais )?f ?(4|quatro)\b/.test(t) || /^(fech\w+|encerr\w+) (ess[ae]|est[ae]|a) (janela|programa|tela|aplicativo|jogo)( (aberta|aberto|que (esta|ta) (aberta|aberto|na frente)|da frente|atual))?$/.test(clean(t))) return { acao: 'fechar-frente' };
  const m = t.match(/^(abre|abrir|abra|abri|inicia|iniciar|executa|executar|joga|jogar|entra|entrar|fecha|fechar|feche|encerra|encerrar)\s+(?:(?:n[oa]|em)\s+)?(?:(?:o|a|os|as|um|uma|meu|minha|meus|minhas)\s+)*(.+)$/);
  if (!m) return null;
  const closing = /^(fech|encerr)/.test(m[1]);
  let rest = fixProgram(lead(clean(m[2])));
  if (closing) {
    const all = rest.match(ALL);
    if (all) return { acao: 'fechar-tudo', menos: all[1] ? all[1].split(/\s+e\s+/).map((s) => lead(clean(s))) : [], claro: true };
    const list = closingList(text);
    if (list.length > 1) return { acao: 'fechar', alvo: list[0], mais: list.slice(1), claro: false };
    if (/^(interface|assistente( pessoal)?|on ?board|dashboard|jarvis)( do jarvis)?$/.test(rest)) return null; // é o painel: comando painel-close
    if (/^google$/.test(rest)) rest = 'google chrome';
    if (/^(terminal|terminais|powershell|prompt( de comando)?)$/.test(rest)) return { acao: 'fechar-terminal', claro: true };
  }
  const kind = rest.match(/^(pasta|jogo|programa|aplicativo|app|site|navegador)(?:\s+(?:d[aeo]s?|chamad[oa]))?\s+(.+)$/);
  const tipo = kind && (kind[1] === 'pasta' ? 'pasta' : kind[1] === 'jogo' ? 'jogo' : kind[1] === 'site' ? 'site' : 'app');
  if (kind) rest = clean(kind[2].replace(/^(?:o|a|os|as|meus?|minhas?)\s+/, ''));
  if (/^(pasta de )?(explorar|exploracao|explorador)$/.test(rest) || (tipo === 'pasta' && /^explora/.test(rest))) return { acao: 'abrir', tipo: 'app', alvo: 'explorador de arquivos', claro: true };
  if (/^(pasta|jogo|programa|aplicativo|app|site)$/.test(rest)) return { acao: 'qual', tipo: rest };
  if (!rest || rest.split(' ').length > 6 || (!kind && NOT_APP.test(rest))) return null;
  if (closing) return tipo === 'pasta' || tipo === 'site' ? null : { acao: 'fechar', alvo: rest, claro: Boolean(kind) };
  // Quem abre é favorites.js: o login da pessoa está no Chrome
  if (/^chat( ?gpt)?$/.test(rest)) return null;
  if (Object.hasOwn(SITES, rest) && (!tipo || tipo === 'site')) return { acao: 'abrir', tipo: 'site', alvo: rest, url: SITES[rest], ...(tipo ? { claro: true } : {}) };
  return { acao: 'abrir', alvo: rest, ...(tipo && tipo !== 'site' ? { tipo } : {}), claro: Boolean(kind) };
}
