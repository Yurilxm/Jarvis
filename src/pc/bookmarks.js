import { editDistance, normalize, stripPoliteness, stripWakeWord } from '../voice/intentMatcher.js';
import { soundKey } from '../workspace/mention.js';
import { stripHead } from './requests.js';
import { ownBrowser } from './web.js';

/**
 * "Entra na minha faculdade", "abre o Coolify", "abre meu Drive": a barra de
 * favoritos inteira, sem precisar dizer "favoritos" nem a pasta. A lista é a do
 * Chrome naquele momento, então favorito novo já funciona. Só vale quando o nome
 * dito é a frase inteira: "abre o GitHub do Jarvis" é outro pedido.
 */
const key = (s) => normalize(s).replace(/[^a-z0-9]+/g, ' ').trim();
const joined = (s) => key(s).replace(/ /g, '');

/** Como a pessoa chama, ou como o Whisper escreve. À direita, o nome do favorito. */
const ALSO = {
  gitea: ['git', 'gitia', 'guitea', 'git ea', 'gitei', 'git i a', 'git tea', 'gitty'],
  coolify: ['qualify', 'colify', 'culify', 'kulify', 'cool fy', 'cool if ai', 'coolifai', 'qualifai', 'colifai', 'kulifai', 'colif'],
  supabase: ['super base', 'superbase', 'supa base', 'supabeis', 'supa beis', 'super beis'],
  deepseek: ['deep sick', 'dipsic', 'dipsik', 'deep sik', 'dip sic', 'deep sec', 'dip seek', 'deepsic'],
  jira: ['gira', 'djira', 'dira', 'jiras'], render: ['hender', 'render ponto com'],
  teams: ['times', 'tims', 'team', 'microsoft teams', 'tins'], outlook: ['out look', 'outluk', 'autlook', 'autluk', 'microsoft outlook'],
  yahoo: ['iahu', 'iahoo', 'ya hoo', 'iarru', 'yahu', 'iau'], linkedin: ['linked in', 'linkedim', 'linkdin', 'link din', 'linque din'],
  uva: ['faculdade', 'portal da faculdade', 'site da faculdade', 'portal do aluno', 'portal da uva', 'universidade', 'u v a', 'uva portal'],
  drive: ['google drive', 'draive', 'drive do google'], docs: ['google docs', 'documentos do google', 'google documentos', 'docs do google', 'doc', 'dox'],
  meet: ['google meet', 'mit', 'mite'], perplexity: ['perplexiti', 'perplex'], openrouter: ['open router', 'open hauter', 'open rauter'],
  iris: ['airis', 'irís'], arian: ['ariam', 'ariane'], dio: ['d i o', 'digital innovation one'], figma: ['figuima'], genspark: ['gen spark', 'jen spark', 'jenspark'],
  copilot: ['co pilot', 'co piloto', 'copiloto'], claude: ['cloud', 'claudi', 'clode', 'claud'], kimi: ['quimi', 'kimmy', 'kim'], gemini: ['jemini', 'gemeni', 'diemini'],
  github: ['git hub', 'guitar hub', 'git rub', 'gitrub', 'guithub'], huggingface: ['hugging faces', 'huguin face', 'hugin face'],
  enviodearquivosgrandes: ['envio de arquivos', 'envio de arquivo grande', 'transfernow', 'transfer now'],
};
/** Uma palavra só destas não escolhe nada: "abre a lista", "abre os arquivos". */
const VAGUE = /^(lista|listas|envio|arquivos?|chat|teste|test|level|free|take|google|site|pasta|conta|tela|html|css|url|ui|curso|cursos|seus|modelos?|tabelas?|cores?|projetos?|codigo)$/;

/** @returns {{ nome: string, url: string, pasta: string }|null} */
export function matchBookmark(said, list) {
  const want = joined(said);
  if (!want) return null;
  const exact = list.find((f) => joined(f.nome) === want);
  if (exact) return exact;
  const real = Object.keys(ALSO).find((n) => ALSO[n].some((a) => joined(a) === want));
  if (real) { const f = list.find((x) => joined(x.nome) === real) ?? list.find((x) => key(x.nome).split(' ').includes(real)); if (f) return f; }
  const words = key(said).split(' ');
  if (words.length === 1 && VAGUE.test(words[0])) return null;
  // "Arion" é "Arion 3.26.0"; "Figma" é "Descubra modelos | Figma"; "envio de arquivos" é o começo do nome
  const part = list.filter((f) => {
    const name = key(f.nome);
    return new RegExp(`^${key(said)} (?:v ?)?[\\d ]+$`).test(name) || String(f.nome).split(/\s+[|–—:-]\s+/).some((p) => key(p) === key(said)) || (words.length > 1 && name.startsWith(`${key(said)} `));
  });
  if (part.length) return part[0];
  // Ouvido quase igual. Nome curto muda demais com uma letra
  const sound = soundKey(said);
  const near = list.filter((f) => { const s = soundKey(f.nome); return s === sound || (Math.min(s.length, sound.length) >= 6 && editDistance(s, sound) <= 1); });
  return new Set(near.map((f) => f.nome)).size === 1 ? near[0] : null;
}

/** Como o site escreve o próprio nome no título da aba, quando não é o do favorito. */
const TITLES = { drive: ['Google Drive'], docs: ['Documentos Google', 'Google Docs'], teams: ['Microsoft Teams'], yahoo: ['Yahoo Mail'], meet: ['Google Meet'] };
export const tabNames = (f) => TITLES[joined(f.nome)] ?? [f.nome.split(/\s+[|–—]\s+/)[0]];

const VERB = '(?:abr(?:e|a|ir|i)|entr(?:a|e|ar)|acess(?:a|e|ar)|vai|va|ir|vamos|me leva|leva|quero|volta)';
const FILLER = '(?:la|ai|ali|aqui|entao|agora|no|na|nos|nas|em|ao|pro|pra|para|o|a|os|as|meu|minha|meus|minhas|nosso|nossa|site|sites|pagina|link|aba|favorito|favoritos|do|da|d[oa]s)';
const HEAD = new RegExp(`^${VERB}(?: ${VERB})?((?: ${FILLER})*) (.+)$`);
const TAIL = /(?: (?:(?:pra|para) (?:mim|eu ver|gente|nos)|por favor|agora|ai|la|aqui|entao|rapidinho|de novo|no (?:meu )?(?:pc|computador)|ta|ta bom|beleza|jarvis))+$/;
const BROWSER = / (?:la )?(?:n[oa]|pel[oa]|com o|usando o) (?:navegador )?(?:google )?(chrome|brave|edge|firefox|opera)$/;
/** De outra parte do Jarvis, ou programa instalado. */
const OTHER = /\b(nao|celular|telefone|tv|televisao|projeto|repositorio|branch|commit|programa|aplicativo|app|e ?mails?|mensagem|conversa|jogo|partida|agente|notificac\w*|instalad\w*|tarefas?|e|que|como)\b/;
/** Pasta com nome de jogo: "abre o Valorant" é o jogo. */
const GAME = /^(valorant|minecraft|roblox|steam|games?|jogos?)$/;

/** @returns {{ acao: 'abrir', alvo: string, pasta: string, navegador?: string }|{ acao: 'pasta', pasta: string }|null} */
export function bookmarkRequest(text, list) {
  if (!list.length) return null;
  const plain = key(stripPoliteness(stripWakeWord(String(text))) || text);
  let t = stripHead(plain).replace(/^(?:(?:e|ai|agora|entao|pode|voce|quero) )+(?=\S+ \S)/, '');
  for (let before = ''; before !== t;) { before = t; t = t.replace(TAIL, ''); }
  const navegador = t.match(BROWSER)?.[1];
  t = t.replace(BROWSER, '');
  for (let before = ''; before !== t;) { before = t; t = t.replace(TAIL, ''); }
  const m = t.match(HEAD) ?? (/^quero /.test(plain) ? `quero ${t}`.match(HEAD) : null);
  if (!m || m[2].split(' ').length > 6) return null;
  const novo = /^(?:outr[oa]|nov[oa]|mais um) /.test(m[2]);
  const name = m[2].replace(/^(?:outr[oa]|nov[oa]|mais uma?) (?:aba (?:d[oa] )?)?/, '');
  // Em nomes compostos a palavra faz parte ("Envio de Arquivos"), então o nome inteiro vem antes do filtro
  const whole = matchBookmark(name, list);
  const folders = [...new Set(list.map((f) => f.pasta).filter(Boolean))];
  let found = whole;
  if (!found) {
    // "O Copilot da faculdade", "o Jira que fica no trabalho"
    const inside = name.match(/^(.+?) (?:que (?:esta|ta|fica) )?(?:d[oa]|n[oa]|em|dentro d[eoa])(?: pasta)?(?: d[eoa])?(?: minha| meu)? (.+)$/);
    const pasta = inside && folders.find((f) => key(f) === inside[2] || soundKey(f) === soundKey(inside[2]));
    if (pasta) found = matchBookmark(inside[1], list.filter((f) => f.pasta === pasta));
  }
  if (found) {
    if (OTHER.test(name) && !whole) return null;
    // YouTube e Kick continuam no navegador que a pessoa escolheu para eles
    if (!navegador && ![undefined, 'chrome'].includes(ownBrowser(found.url))) return null;
    return { acao: 'abrir', alvo: found.nome, pasta: found.pasta, ...(navegador ? { navegador } : {}), ...(novo ? { novo } : {}) };
  }
  if (OTHER.test(name)) return null;
  const pasta = folders.find((f) => !GAME.test(key(f)) && (key(f) === name || (key(f).length > 4 && soundKey(f) === soundKey(name))));
  // "Entra na minha faculdade": a pasta tem o portal em primeiro lugar
  if (pasta && /^(faculdade|universidade|escola|curso)$/.test(name)) return { acao: 'abrir', alvo: list.find((f) => f.pasta === pasta).nome, pasta };
  return pasta && !/^(ir|quero)$/.test(m[1] ?? '') ? { acao: 'pasta', pasta } : null;
}
