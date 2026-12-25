import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { findApp, launchApp, listApps } from './apps.js';
import { driveVision, findText } from './vision.js';

/**
 * Menus do Valorant pela imagem da tela: "abre o Valorant e procura partida",
 * "abre a loja do Valorant". Só nos menus, um clique por pedido, sempre depois de
 * perguntar: fora do menu inicial (em partida, por exemplo) não clica em nada.
 * Se o jogo recusar o clique, avisa e para. Não tente contornar.
 */
const GAME = /\b(val[oa]r[ae]n\w*|valorr?ant\w*)\b/;
const PROCESS = '^VALORANT-Win64-Shipping$';
const MENU = ['JOGAR', 'LOJA', 'CARREIRA', 'AGENTES', 'ARSENAL', 'COLEÇÃO', 'PASSE', 'PLAY', 'STORE', 'CAREER', 'AGENTS', 'COLLECTION', 'BATTLEPASS'];
const PLAY = ['JOGAR', 'PLAY'];
const START = ['PROCURAR PARTIDA', 'ENCONTRAR PARTIDA', 'BUSCAR PARTIDA', 'INICIAR', 'FIND MATCH', 'START'];
const STORE = ['LOJA', 'STORE'];

/** @returns {{ acao: 'fila'|'loja'|'clicar', alvo?: string }|null} */
export function gameRequest(text) {
  const t = normalize(stripWakeWord(String(text)));
  if (!GAME.test(t) || /\bnao\b|\b(favorit\w*|pasta|mensagem|whats\w*|youtube|google|pesquis\w*|canal|live|video)\b/.test(t)) return null;
  if (/\b(procur\w*|busc\w*|ach\w*|encontr\w*|inici\w*|comec\w*|entr\w*|coloc\w*|bot\w*)\b.*\b(partida|fila|jogo rapido|competitiv\w*)\b/.test(t)) return { acao: 'fila' };
  if (/\b(abr\w*|mostr\w*|ver|ve|veja|entr\w*|olh\w*|vai|clic\w*)\b.*\bloja\b/.test(t)) return { acao: 'loja' };
  const click = t.match(/\b(?:clic\w*|apert\w*|toc\w*) (?:em |no |na |o |a )?(?:botao )?(.+)$/)?.[1]?.replace(/\s*(?:n[oa]|d[oa])? ?(?:jogo )?(?:do )?val[oa]r\w*.*$/, '').trim();
  return click ? { acao: 'clicar', alvo: click.slice(0, 40) } : null;
}

const FAILS = { foco: 'O Windows não me deixou usar a janela do jogo.', 'sem-leitor': 'Falta o leitor de texto do Windows.', 'nao-clicou': 'Achei o botão, mas o jogo não aceitou o clique. Vou parar por aqui.' };
const WHAT = { fila: 'começo a procurar partida', loja: 'abro a loja' };

/** @returns {Promise<{ fala: string }|{ pergunta: string }>} */
export async function runGame(r, { confirmed = false, speak = async () => {}, vision = driveVision, apps = listApps, launch = launchApp, wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), tries = 30, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  if (!confirmed) return { pergunta: `No Valorant, ${WHAT[r.acao] ?? `clico em “${r.alvo}”`}? Uso só os menus, mas a Riot pode punir contas por programas que clicam sozinhos.` };
  const look = () => vision({ op: 'ler', processo: PROCESS, devolve: true });
  const find = (words, names) => { for (const n of names) { const at = findText(words, n); if (at) return at; } return null; };
  const inMenu = (words) => MENU.filter((m) => findText(words, m)).length >= 2;

  let seen = await look();
  const closed = seen.estado === 'sem-janela';
  if (closed) {
    const [app] = findApp('valorant', await apps());
    if (!app || !(await launch(app))) return { fala: 'Não achei o Valorant neste computador.' };
    await speak('Abrindo o Valorant. Leva um minuto ou dois.');
  }
  // Recém-aberto, espera o menu; já aberto, dá só uma segunda olhada
  for (let i = 0; i < (closed ? tries : 1) && !(seen.palavras && inMenu(seen.palavras)); i++) { await wait(closed ? 4000 : 1000); seen = await look(); }
  if (seen.estado !== 'ok') return { fala: FAILS[seen.estado] ?? 'Não consegui ver a tela do Valorant.' };
  if (!inMenu(seen.palavras)) return { fala: 'O Valorant não está no menu inicial, então não cliquei em nada.' };

  const click = async (names) => {
    let at = null;
    for (let i = 0; i < 4 && !at; i++) { if (i) { await wait(1200); seen = await look(); } at = find(seen.palavras ?? [], names); }
    return at ? (await vision({ op: 'clicar', processo: PROCESS, ...at, devolve: true })).estado : 'nao-achei';
  };
  const steps = { fila: [PLAY, START], loja: [STORE], clicar: [[r.alvo]] }[r.acao];
  for (const names of steps) {
    // Já na tela de jogar, o primeiro passo está feito
    if (names === PLAY && find(seen.palavras, START)) continue;
    const estado = await click(names);
    if (estado === 'nao-achei') return { fala: `Não vi “${names[0].toLowerCase()}” na tela do Valorant.` };
    if (estado !== 'ok') return { fala: FAILS[estado] ?? 'Não consegui clicar no Valorant.' };
    if (steps.length > 1 && names !== steps.at(-1)) { await wait(1500); seen = await look(); }
  }
  return { fala: { fila: 'Cliquei em procurar partida. Confira no jogo se a busca começou.', loja: 'Cliquei na loja. Dá para ver pelo celular, no botão da tela.' }[r.acao] ?? `Cliquei em ${r.alvo}.` };
}
