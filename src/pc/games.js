import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { findApp, launchApp, listApps, powershell } from './apps.js';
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

const RIOT = '^Riot Client$';
/** O jogo da Riot abre primeiro o Riot Client, que espera alguém apertar "Play". */
export const isRiot = (app) => /^(valorant|league of legends|lol)$/i.test(app?.nome ?? '');
/** O botão é grande e fica embaixo, à esquerda; "Play" também aparece em notícia e vídeo. */
export const playButton = (words) => bigButton(words, /^(play|jogar)$/i);
/** Com atualização, o mesmo botão diz "Atualizar". Atualizando, mostra o andamento e não serve para clicar. */
export const updateButton = (words) => bigButton(words, /^(update|atualizar)$/i);
function bigButton(words, name) {
  const big = words.filter((p) => name.test(p.n.trim()) && p.a >= 20 && words.filter((q) => q.f === p.f).length === 1);
  const at = big.sort((a, b) => b.t - a.t || b.a - a.a)[0];
  return at ? { x: Math.round(at.l + at.w / 2), y: Math.round(at.t + at.a / 2) } : null;
}
/**
 * Abre o jogo e aperta o "Play" do Riot Client. Só no Riot Client, nunca dentro do jogo.
 * @returns {Promise<{ estado: 'jogando'|'clicou'|'sem-botao'|'nao-abriu'|'nao-clicou' }>}
 */
/** O processo aparece bem antes da janela do jogo. */
const gameRuns = async (nome) => (await powershell("[int]@(Get-Process -Name $env:JARVIS_JOGO -ErrorAction SilentlyContinue).Count", { JARVIS_JOGO: /^valorant$/i.test(nome) ? 'VALORANT*' : 'LeagueClient*' })) !== '0';
export async function openRiot(app, { runs = gameRuns, launch = launchApp, vision = driveVision, wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), tries = 14 } = {}) {
  const running = () => Promise.resolve(runs(app.nome)).catch(() => false);
  if (await running()) { await launch(app); return { estado: 'jogando' }; }
  if (!(await launch(app))) return { estado: 'nao-abriu' };
  const look = async (calado) => { const seen = await vision({ op: 'ler', processo: RIOT, devolve: true, ...(calado ? { calado } : {}) }); return { estado: seen.estado, palavras: seen.estado === 'ok' ? seen.palavras : [] }; };
  const click = async (at) => (await vision({ op: 'clicar', processo: RIOT, ...at, devolve: true })).estado === 'ok';
  let estado = 'sem-botao';
  let updating = false;
  for (let i = 0; i < tries; i++) {
    await wait(estado === 'clicou' ? 4000 : i ? 1500 : 2500);
    // O cliente às vezes abre o jogo sozinho
    if (await running()) return { estado: 'jogando' };
    const { palavras } = await look();
    const update = updateButton(palavras);
    if (update) { updating = await click(update) || updating; continue; }
    const at = playButton(palavras);
    if (!at && (updating || UPDATING.test(palavras.map((p) => p.n).join(' ')))) {
      // Pode levar minutos: a conversa segue, e o jogo abre quando terminar
      finishUpdate(app, { running, look, click, wait });
      return { estado: 'atualizando' };
    }
    if (!at) { if (estado === 'clicou') return { estado }; continue; }
    if (estado === 'clicou' && i > 6) return { estado: 'nao-clicou' };
    // Recém-aberto, o cliente ignora o clique: confere se o botão sumiu e tenta de novo
    estado = await click(at) ? 'clicou' : 'nao-clicou';
  }
  return { estado };
}
const UPDATING = /\b(updating|atualizando|downloading|baixando|verifying|verificando|installing|instalando)\b/i;
const UPDATE_POLLS = 360; // 90 minutos, olhando a cada 15 segundos
let updatingNow = null;
/** Espera a atualização acabar e aperta o Play. Só olha, sem trazer a janela; fechou o Riot Client, desiste. */
export function finishUpdate(app, { running, look, click, wait, polls = UPDATE_POLLS }) {
  updatingNow ??= (async () => {
    let gone = 0; let clicks = 0;
    for (let i = 0; i < polls && gone < 3 && clicks < 6; i++) {
      await wait(15000);
      if (await running()) return true;
      const { estado, palavras } = await look(true).catch(() => ({ estado: 'erro', palavras: [] }));
      gone = estado === 'sem-janela' ? gone + 1 : 0;
      const at = playButton(palavras) ?? updateButton(palavras);
      if (at) { clicks++; await click(at); }
    }
    return false;
  })().catch(() => false).finally(() => { updatingNow = null; });
  return updatingNow;
}
export const riotSaid = (nome, estado) => ({ atualizando: `O ${nome} tem atualização. Já mandei atualizar, e aperto o Play sozinho quando terminar. Não minimize nem feche o Riot Client.`, jogando: `Abrindo ${nome}. Bom jogo!`, clicou: `Apertei o Play: o ${nome} está abrindo. Bom jogo!`, 'sem-botao': `Abri o Riot Client, mas não vi o botão Play. Pode estar pedindo a sua conta.`, 'nao-clicou': 'O Riot Client está aberto, mas não aceitou o clique no Play. Aperte você desta vez.' }[estado] ?? `Não consegui abrir ${nome}.`);

const FAILS = { foco: 'O Windows não me deixou usar a janela do jogo.', 'sem-leitor': 'Falta o leitor de texto do Windows.', 'nao-clicou': 'Achei o botão, mas o jogo não aceitou o clique. Vou parar por aqui.' };
const WHAT = { fila: 'começo a procurar partida', loja: 'abro a loja' };

/** @returns {Promise<{ fala: string }|{ pergunta: string }>} */
export async function runGame(r, { confirmed = false, speak = async () => {}, vision = driveVision, apps = listApps, launch = launchApp, riot = openRiot, wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), tries = 30, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  if (!confirmed) return { pergunta: `No Valorant, ${WHAT[r.acao] ?? `clico em “${r.alvo}”`}? Uso só os menus, mas a Riot pode punir contas por programas que clicam sozinhos.` };
  const look = () => vision({ op: 'ler', processo: PROCESS, devolve: true });
  const find = (words, names) => { for (const n of names) { const at = findText(words, n); if (at) return at; } return null; };
  const inMenu = (words) => MENU.filter((m) => findText(words, m)).length >= 2;

  let seen = await look();
  const closed = seen.estado === 'sem-janela';
  if (closed) {
    const [app] = findApp('valorant', await apps());
    if (!app) return { fala: 'Não achei o Valorant neste computador.' };
    await speak('Abrindo o Valorant. Leva um minuto ou dois.');
    const { estado } = await riot(app, { launch, vision, wait });
    if (!/^(jogando|clicou)$/.test(estado)) return { fala: riotSaid('Valorant', estado) };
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
