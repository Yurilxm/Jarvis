import { runTv } from '../tv/requests.js';
import { listTvs } from '../tv/store.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { lockScreen, power, powershell } from './apps.js';
import { monitorOn } from './monitor.js';
import { runSystem } from './system.js';

/**
 * "Tô saindo de casa": desliga a TV e pergunta se é para desligar o computador
 * (vai demorar), suspender (para as ventoinhas e guarda tudo aberto) ou só
 * bloquear (volta logo, e ele continua ligado). "Hora de dormir"
 * faz igual, com outra fala. "Desliga tudo" faz a mesma pergunta, sem mexer na
 * TV e sem agir se ninguém responder. Sem resposta, faz o mais seguro:
 * bloqueia e desliga o monitor. Desligar tem um minuto para desistir.
 */
const WAIT_MS = 40 * 1000;
let waiting = null;
export const forgetLeaving = () => { clearTimeout(waiting?.timer); waiting = null; };

const START = /^(?:(?:eu|ja|entao|bom) )*(?:(?:to|tou|estou) (?:saindo|indo embora)|(?:ja )?vou (?:sair|embora))(?: (?:de|da minha) casa)?(?: agora)?(?: (.+))?$/;
const HOME = /\b(?:casa|embora)\b/;
const OFF = /\b(?:deslig\w*|demor\w*|muito tempo|o dia (?:todo|inteiro)|so volto|viaj\w*)\b/;
const NOT_OFF = /\bnao (?:(?:precisa|vou|quero|e pra|e para) )*(?:deslig|demor)\w*/;
const LOCK = /\b(?:bloque\w*|trav\w*|rapid\w*|ja volto|volto (?:ja|logo|rapid\w*)|ali|pouco tempo|pouquinho)\b/;
const SLEEP = /\b(?:suspend\w*|suspensao|dormir|dorme|hibern\w*)\b/;
const NOT_SLEEP = /\bnao (?:(?:precisa|vou|quero|e pra|e para) )*(?:suspend|dorm|hibern)\w*/;
const ALL = /^(?:(?:pode|agora|entao) )*deslig(?:a|ar|ue) tudo(?: (?:(?:para|pra) mim|agora|ai|por favor|aqui))*$/;
const NIGHT = /^(?:(?:ja|e|ta na|chegou a) )*hora de dormir(?: (?:(?:agora|por favor|jarvis)|(.+)))?$/;
/** "Sim" não diz qual dos três. */
const YES = /^(?:sim|pode|pode sim|isso|claro|quero|ok|ta bom|confirmo|pode fazer)$/;
const NOTHING = /^(?:(?:nao|nada|cancela\w*|deixa|esquece|nenhum\w*|precisa|faz|por favor|assim|pra la|quieto) ?)+$/;
/** Mais de um na mesma frase, ou "não desliga": vale o que não perde trabalho aberto. */
const choice = (t) => (SLEEP.test(t) && !NOT_SLEEP.test(t) ? 'suspender' : LOCK.test(t) || NOT_OFF.test(t) ? 'bloquear' : OFF.test(t) ? 'desligar' : null);

/** @returns {{ acao: 'saindo'|'dormir'|'tudo'|'qual'|'bloquear'|'suspender'|'desligar'|'nada', logo?: 'bloquear'|'suspender'|'desligar' }|null} */
export function leavingRequest(text, { now = Date.now() } = {}) {
  const t = normalize(stripWakeWord(String(text))).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (ALL.test(t)) return { acao: 'tudo' };
  const night = t.match(NIGHT);
  if (night) { const logo = night[1] && choice(night[1]); return night[1] && !logo ? null : { acao: 'dormir', ...(logo ? { logo } : {}) }; }
  if (waiting && now - waiting.at < WAIT_MS && t.split(' ').length <= 12 && !/\b(tv|televisao|celular|telefone|musica|luz)\b/.test(t)) {
    if (NOTHING.test(t)) return { acao: 'nada' };
    const acao = choice(t);
    if (acao) return { acao };
    if (YES.test(t)) return { acao: 'qual' };
  }
  const m = t.match(START);
  if (!m || t.split(' ').length > 14) return null;
  const logo = m[1] ? choice(m[1]) : null;
  // "Tô saindo" pode ser de um projeto ou do grupo: precisa falar de casa ou de quanto vai demorar
  if (m[1] ? !logo : !HOME.test(t)) return null;
  return { acao: 'saindo', ...(logo ? { logo } : {}) };
}

const tvOff = async () => { if (listTvs().length) await runTv({ acao: 'tecla', tecla: 'desligar' }); };
const screenOff = () => runSystem({ acao: 'apagar-tela', bloqueado: true }, { run: powershell });
/**
 * O computador vai desligar: o monitor não pode ficar desligado por DDC/CI, senão a tela
 * de senha viria preta depois (medido: a volta do sinal não o acorda). Vai só descansar.
 */
const screenRest = async () => { await monitorOn(); await runSystem({ acao: 'apagar-tela', sinal: true }, { run: powershell }); };

const sleepNow = () => runSystem({ acao: 'suspender', despedida: true }, { confirmed: true });

/** @returns {Promise<{ fala: string }>} */
export async function runLeaving(r, { tv = tvOff, lock = lockScreen, off = screenOff, rest = screenRest, suspend = sleepNow, shutdown = () => power('desligar'), wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), now = Date.now, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  if (r.acao === 'qual') return { fala: 'Qual dos três? Diga desliga, suspende ou bloqueia.' }; // o prazo continua correndo
  forgetLeaving();
  const locked = async () => {
    if (!(await lock())) return 'Não consegui bloquear o computador.';
    await wait(1500);
    await Promise.resolve(off()).catch(() => {});
    return 'Bloqueei o computador e apaguei o monitor. O computador continua ligado. Até já.';
  };
  // Bloqueia antes: nem todo Windows pede senha ao voltar
  const asleep = async () => {
    if (!(await lock())) return 'Não consegui bloquear o computador, então não suspendi.';
    Promise.resolve().then(suspend).catch(() => {}); // sem esperar: a fala vem primeiro
    return 'Bloqueei e vou suspender o computador. Seus programas ficam como estão. Até já.';
  };
  const down = async () => {
    if (!(await shutdown())) return 'Não consegui desligar o computador.';
    Promise.resolve().then(rest).catch(() => {}); // sem esperar: a fala vem primeiro
    return 'Vou desligar o computador em um minuto. Para desistir, diga: cancela o desligamento. Até mais.';
  };
  if (r.acao === 'nada') return { fala: 'Tudo bem, deixo o computador como está.' };
  const act = { bloquear: locked, suspender: asleep, desligar: down };
  if (act[r.acao]) return { fala: await act[r.acao]() };
  if (r.acao === 'tudo') {
    waiting = { at: now() };
    return { fala: 'Desligo, suspendo ou só bloqueio o computador? Sem resposta, não faço nada.' };
  }
  // A TV Box pode já estar desligada: não é motivo para parar
  await Promise.resolve(tv()).catch(() => {});
  if (r.logo) return { fala: await act[r.logo]() };
  const timer = setTimeout(() => { waiting = null; locked().catch(() => {}); }, WAIT_MS);
  timer.unref?.();
  waiting = { at: now(), timer };
  if (r.acao === 'dormir') return { fala: 'Boa noite! Desligo, suspendo ou só bloqueio o computador? Sem resposta, só bloqueio, e ele continua ligado.' };
  return { fala: 'Vai demorar? Desligo, suspendo ou só bloqueio o computador? Sem resposta, só bloqueio, e ele continua ligado.' };
}
