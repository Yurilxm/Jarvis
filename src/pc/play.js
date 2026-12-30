import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { findApp, launchApp, listApps } from './apps.js';
import { driveChat } from './chat-window.js';
import { isRiot, openRiot, riotSaid } from './games.js';
import { monitorOn } from './monitor.js';
import { setMonitorMode } from './monitor-mode.js';
import { lastOpened } from './requests.js';
import { enterSteam, saveSteamAccount, steamSaid } from './steam.js';
import { systemVolume } from './volume.js';

/**
 * "Hora de jogar": abre Spotify, WhatsApp, Steam e Discord, entra na conta da pessoa na Steam, confere de quem é a conta do
 * Discord (o computador é dividido) e pergunta qual jogo abrir. Só sai da conta
 * que a pessoa já disse que não é dela; conta nova, pergunta. Guarda apenas os
 * nomes de usuário, neste computador: não vão a log nem à IA.
 */
const PROGRAMS = ['Spotify', 'WhatsApp', 'Steam', 'Discord'];
const VOLUME = 70; // escolha da pessoa: em jogo de tiro, precisa ouvir os passos
const WAIT_MS = 2 * 60 * 1000;
const file = () => dataPath('discord-contas.json');
let waiting = null;
export const forgetPlay = () => { waiting = null; };

export function readAccounts() {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    const names = (l) => (Array.isArray(l) ? l.filter((n) => typeof n === 'string') : []);
    return { minhas: names(saved?.minhas), outras: names(saved?.outras) };
  } catch { return { minhas: [], outras: [] }; }
}
/** A resposta mais recente vale: a conta sai da outra lista. */
export function saveAccount(nome, minha) {
  const all = readAccounts();
  const without = (l) => l.filter((n) => n !== nome);
  const next = minha ? { minhas: [...without(all.minhas), nome], outras: without(all.outras) } : { minhas: without(all.minhas), outras: [...without(all.outras), nome] };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

const START = /^(?:(?:e|ai|agora|entao|ja|ta na|esta na|chegou a|deu a) )*(?:hora d[eoa] (?:jogar|jogo|jogatina|game|play)|(?:bora|vamos|partiu|vamo) (?:jogar|jogatina)|(?:modo|rotina)(?: de| do)? (?:jogar|jogatina|gamer)|(?:eu )?(?:vou|quero) jogar(?= (?:agora|um pouco|um pouquinho)$|$))(?: (.+))?$/;
const TAIL = /(?: (?:agora|ai|um pouco|um pouquinho|por favor|(?:pra|para) mim|hoje|entao|jarvis))+$/;
const NOTHING = /^(?:nao|nenhum\w*|nada|deixa|depois|agora nao|nao quero|nao precisa|so isso|por enquanto (?:nao|nada|nenhum))(?: (?:nao|nenhum|nada|jogo|agora|ainda|por enquanto|obrigad[oa]|quero|abrir|precisa))*$/;
const MINE = /^(?:sim|isso|e|e sim|exato|isso mesmo|claro|aham|uhum)?(?: ?(?:e )?(?:sim|a )?(?:minha|minha conta|a minha|eu|sou eu))?(?: mesmo| sim)*$/;
const HIS = /\b(?:nao|irmao|irma|dele|dela|outra pessoa|sai|saia|desloga\w*)\b/;

/** "Essa conta não é minha, sai dela", falando do Discord aberto. */
const NOT_MINE = /\b(?:conta|discord)\b.*\bnao e (?:a )?minha\b|\b(?:conta|discord)\b.*\be (?:a )?(?:do|da) (?:meu |minha )?(?:irmao|irma|outra pessoa)\b/;
/** "A minha é fulano". */
const OWN = /\b(?:a )?minha (?:conta )?(?:e|se chama|chama) (?:a |o )?([a-z0-9._]{3,32})$/;
/** "Entra na minha conta da Steam" e "minha conta da Steam é fulano". */
const STEAM = /^(?:(?:entr|log|abr|coloc|bot|escolh|clic)\w* )(?:(?:n?a|com a|pel[ao]|em) )?(?:minha )?(?:conta )?(?:(?:d?a|n?a|do|no) )steam(?: com a minha conta| na minha conta)?$/;
const STEAM_OWN = /\b(?:minha conta (?:d[ao]|n[ao]) steam|na steam (?:a )?minha conta) (?:e|se chama|chama) (?:a |o )?([a-z0-9._-]{3,32})$/;
/** @returns {{ acao: 'jogar'|'conta'|'conta-errada'|'jogo'|'sem-jogo'|'steam', jogo?: string, minha?: boolean }|null} */
export function playRequest(text, { now = Date.now() } = {}) {
  const t = normalize(stripWakeWord(String(text))).replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim();
  const own = t.match(STEAM_OWN)?.[1];
  if (own) return { acao: 'steam', sua: own };
  if (STEAM.test(t) && (/\bconta\b/.test(t) || /^(entr|log)/.test(t))) return { acao: 'steam' };
  const m = t.match(START);
  if (m) {
    const jogo = ` ${m[1] ?? ''}`.replace(TAIL, '').replace(/^ (?:o |a |um |uma )?/, '').trim();
    return jogo.split(' ').length > 4 ? null : { acao: 'jogar', ...(jogo ? { jogo } : {}) };
  }
  if (!waiting || now - waiting.at > WAIT_MS) return NOT_MINE.test(t) && t.split(' ').length <= 25 && (/\bdiscord\b/.test(t) || normalize(lastOpened() ?? '') === 'discord') ? { acao: 'conta-errada' } : null;
  if (waiting.falta === 'conta') {
    if (t.split(' ').length > 9) return null;
    if (HIS.test(t)) { const sua = t.match(OWN)?.[1]; return { acao: 'conta', minha: false, ...(sua ? { sua } : {}) }; }
    return t && MINE.test(t) ? { acao: 'conta', minha: true } : null;
  }
  if (NOTHING.test(t)) return { acao: 'sem-jogo' };
  // Só o nome do jogo; frase maior é outro pedido e segue o caminho normal
  const jogo = t.replace(/^(?:(?:eu )?(?:quero|vou|queria|pode ser|coloca|bota|abr[ae]|abrir|joga\w*|hoje|e|o|a|de|do) )+/, '').replace(TAIL, '');
  return jogo && jogo.split(' ').length <= 4 && waiting.jogos.length && findApp(jogo, waiting.jogos).length ? { acao: 'jogo', jogo } : null;
}

const readAccount = () => driveChat('discord', { op: 'conta' });
const leaveAccount = () => driveChat('discord', { op: 'sair' });

/** @returns {Promise<{ fala: string }>} */
export async function runPlay(r, { speak = async () => {}, apps = listApps, launch = launchApp, account = readAccount, leave = leaveAccount, volume = systemVolume, riot = openRiot, steam = enterSteam, screen = monitorOn, mode = setMonitorMode, windows = process.platform === 'win32', now = Date.now } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  const pending = waiting;
  waiting = null;
  const lit = pending ? null : Promise.resolve().then(screen).catch(() => {}); // o monitor pode ter sido desligado por voz
  const list = await apps();
  const open = async (jogo) => {
    const [app] = findApp(jogo, list);
    if (!app) return null;
    if (isRiot(app)) {
      await speak(`Abrindo ${app.nome}. Leva alguns segundos.`, { bargeIn: false });
      const { estado } = await Promise.resolve(riot(app, { launch })).catch(() => ({ estado: 'nao-abriu' }));
      return riotSaid(app.nome, estado);
    }
    return (await launch(app)) ? `Abrindo ${app.nome}. Bom jogo!` : `Não consegui abrir ${app.nome}.`;
  };
  /** Termina abrindo o jogo já dito, ou perguntando qual. */
  const finish = async (said, jogo) => {
    const opened = jogo ? await open(jogo) : null;
    if (opened) return { fala: `${said} ${opened}`.trim() };
    waiting = { at: now(), falta: 'jogo', jogos: list };
    return { fala: `${said} ${jogo ? `Não achei ${jogo} neste computador. ` : ''}Qual jogo você quer abrir?`.trim() };
  };
  const out = async () => {
    const { estado } = await Promise.resolve(leave()).catch(() => ({ estado: 'erro' }));
    return estado === 'ok' ? 'O Discord estava na outra conta. Saí dela: agora é só entrar com a sua.' : 'O Discord está na outra conta, e não consegui sair dela. Peça: desloga do Discord.';
  };

  if (r.acao === 'steam') {
    if (r.sua) { saveSteamAccount(r.sua); return { fala: `Guardei: a sua conta da Steam é ${r.sua}.` }; }
    const app = list.find((a) => normalize(a.nome) === 'steam');
    if (!app || !(await launch(app))) return { fala: 'Não consegui abrir a Steam.' };
    const { estado } = await Promise.resolve(steam()).catch(() => ({ estado: 'foco' }));
    return { fala: steamSaid(estado) || (estado === 'entrou' ? 'Entrei na sua conta da Steam.' : estado === 'aberta' ? 'A Steam já está aberta, com uma conta dentro.' : 'A Steam ainda está abrindo. Peça de novo em instantes.') };
  }
  if (r.acao === 'sem-jogo') return { fala: 'Certo, está tudo aberto. Quando quiser, diga: abre, e o nome do jogo.' };
  if (r.acao === 'jogo') return finish('', r.jogo);
  if (r.acao === 'conta-errada') {
    const seen = await Promise.resolve(account()).catch(() => ({ estado: 'erro' }));
    if (seen.estado === 'sem-login') return { fala: 'O Discord já está sem conta. É só entrar com a sua.' };
    if (seen.estado !== 'ok' || !seen.conta) return { fala: 'Não consegui ver qual conta está no Discord. Para sair assim mesmo, diga: desloga do Discord.' };
    // A lista diz que é da pessoa: não sai da conta certa por uma frase mal ouvida
    if (readAccounts().minhas.includes(seen.conta)) return { fala: `O Discord está na conta ${seen.conta}, que você me disse ser a sua. Para sair assim mesmo, diga: desloga do Discord.` };
    saveAccount(seen.conta, false);
    return { fala: await out() };
  }
  if (r.acao === 'conta') {
    if (!pending?.conta) return finish('', undefined);
    if (r.sua && r.sua !== pending.conta) saveAccount(r.sua, true);
    saveAccount(pending.conta, r.minha);
    return finish(r.minha ? 'Certo, guardei que essa conta é sua.' : await out(), pending.jogo);
  }

  await speak('Hora de jogar! Estou abrindo tudo.', { bargeIn: false });
  const picture = lit.then(() => mode('fps')).catch(() => ({ estado: 'erro' })); // junto com os programas, sem atrasar
  const missing = [];
  for (const name of PROGRAMS) {
    const app = list.find((a) => normalize(a.nome) === normalize(name));
    if (!app || !(await launch(app))) missing.push(name);
  }
  await Promise.resolve(volume({ valor: VOLUME })).catch(() => {});
  let said = missing.length === PROGRAMS.length ? 'Não consegui abrir os programas.' : `Abri tudo da hora do jogo.${missing.length ? ` Não consegui abrir ${missing.join(' e ')}.` : ''}`;
  if (!missing.includes('Steam')) {
    const { estado } = await Promise.resolve(steam()).catch(() => ({ estado: 'nada' }));
    said = `${said} ${steamSaid(estado)}`.trim();
  }
  const { estado: fps } = await picture;
  if (fps !== 'ok') said += fps === 'nao-sei' ? ' Falta me ensinar o modo FPS: escolha FPS no menu do monitor e diga, guarda o modo do monitor como FPS.' : ' O monitor não foi para o modo FPS.';
  if (!missing.includes('Discord')) {
    const seen = await Promise.resolve(account()).catch(() => ({ estado: 'erro' }));
    const { minhas, outras } = readAccounts();
    if (seen.estado === 'sem-login') said += ' O Discord está sem conta: é só entrar com a sua.';
    else if (seen.estado !== 'ok' || !seen.conta) said += ' Não consegui ver qual conta está no Discord.';
    else if (outras.includes(seen.conta)) said += ` ${await out()}`;
    else if (!minhas.includes(seen.conta)) {
      waiting = { at: now(), falta: 'conta', conta: seen.conta, jogo: r.jogo, jogos: list };
      return { fala: `${said} O Discord está na conta ${seen.conta}. Essa conta é a sua?` };
    }
  }
  return finish(said, r.jogo);
}
