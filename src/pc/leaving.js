import { runTv } from '../tv/requests.js';
import { listTvs } from '../tv/store.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { lockScreen, power } from './apps.js';
import { monitorOn } from './monitor.js';
import { runSystem } from './system.js';

/**
 * "Tô saindo de casa" e "hora de dormir": desligam a TV e perguntam se é para desligar
 * ou suspender o computador. "Desliga tudo" faz a mesma pergunta, sem mexer na TV.
 * Sem resposta, nada acontece. Bloquear não entra aqui (decisão da pessoa): só com
 * "bloqueia o computador". Desligar tem um minuto para desistir.
 */
const WAIT_MS = 40 * 1000;
let waiting = null;
export const forgetLeaving = () => { waiting = null; };

const START = /^(?:(?:eu|ja|entao|bom) )*(?:(?:to|tou|estou) (?:saindo|indo embora)|(?:ja )?vou (?:sair|embora))(?: (?:de|da minha) casa)?(?: agora)?(?: (.+))?$/;
const HOME = /\b(?:casa|embora)\b/;
const OFF = /\bdeslig\w*/;
const AWAY = /\b(?:demor\w*|muito tempo|o dia (?:todo|inteiro)|so volto|viaj\w*)\b/;
const RESTART = /\breinici\w*/;
const SLEEP = /\b(?:suspend\w*|suspensao|dormir|dorme|hibern\w*)\b/;
/** Quem vai dormir é a pessoa: "pode desligar, vou dormir" é desligar. Já suspendeu por engano. */
const ME = /\b(?:(?:eu|ja|agora|to|tou|estou) )*(?:vou|indo|quero|preciso)(?: ja| agora)? dormir\b|\bhora de dormir\b/g;
const DENIED = /\bnao (?:(?:precisa|vou|quero|e|era|pra|para|que|voce) )*(?:deslig|demor|suspend|dorm|hibern|reinici)\w*/g;
const LOCK = /\b(?:bloque\w*|trav\w*|rapid\w*|ja volto|volto (?:ja|logo|rapid\w*)|ali|pouco tempo|pouquinho)\b/;
const ALL = /^(?:(?:pode|agora|entao) )*deslig(?:a|ar|ue) tudo(?: (?:(?:para|pra) mim|agora|ai|por favor|aqui))*$/;
const NIGHT = /^(?:(?:ja|e|ta na|chegou a) )*hora de dormir(?: (?:(?:agora|por favor|jarvis)|(.+)))?$/;
/** "Sim" não diz qual dos dois. */
const YES = /^(?:sim|pode|pode sim|isso|claro|quero|ok|ta bom|confirmo|pode fazer)$/;
const NOTHING = /^(?:(?:nao|nada|cancela\w*|deixa|esquece|nenhum\w*|precisa|faz|por favor|assim|pra la|quieto) ?)+$/;
/** Só o que foi pedido com clareza: dois na mesma frase vira pergunta, nunca palpite. */
function choice(t) {
  const said = t.replace(DENIED, ' ');
  const asked = [[OFF.test(said), 'desligar'], [RESTART.test(said), 'reiniciar'], [SLEEP.test(said.replace(ME, ' ')), 'suspender']].filter(([yes]) => yes);
  if (asked.length > 1) return 'qual';
  return asked[0]?.[1] ?? (AWAY.test(said) ? 'desligar' : null);
}

/** @returns {{ acao: 'saindo'|'dormir'|'tudo'|'qual'|'suspender'|'desligar'|'reiniciar'|'nada', logo?: 'suspender'|'desligar'|'reiniciar' }|null} */
export function leavingRequest(text, { now = Date.now() } = {}) {
  const t = normalize(stripWakeWord(String(text))).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (ALL.test(t)) return { acao: 'tudo' };
  const night = t.match(NIGHT);
  if (night) { const logo = night[1] && choice(night[1]); return night[1] && !logo ? null : { acao: 'dormir', ...(logo && logo !== 'qual' ? { logo } : {}) }; }
  if (waiting && now - waiting.at < WAIT_MS && t.split(' ').length <= 12 && !/\b(tv|televisao|celular|telefone|musica|luz|monitor|tela|roteador|jogo)\b/.test(t)) {
    if (NOTHING.test(t)) return { acao: 'nada' };
    const acao = choice(t);
    if (acao) return { acao };
    if (/^(?:bloque|trav|tranc)\w* (?:o |meu )*(?:computador|pc)\b/.test(t)) return null; // esse é o pedido de bloquear
    if (YES.test(t) || LOCK.test(t) || /^(?:(?:eu|ja|agora) )*vou dormir(?: ja| agora)?$/.test(t) || /\bnao\b.*\bdemor/.test(t)) return { acao: 'qual' };
    if (t.match(DENIED)) return { acao: 'nada' };
  }
  const m = t.match(START);
  if (!m || t.split(' ').length > 14) return null;
  const logo = m[1] ? choice(m[1]) : null;
  // "Tô saindo" pode ser de um projeto ou do grupo: precisa falar de casa ou de quanto vai demorar
  if (!logo && !HOME.test(t)) return null;
  return { acao: 'saindo', ...(logo && logo !== 'qual' ? { logo } : {}) };
}

const tvOff = async () => { if (listTvs().length) await runTv({ acao: 'tecla', tecla: 'desligar' }); };
/**
 * O monitor não pode ficar desligado por DDC/CI, senão a tela de senha viria preta depois
 * (medido: a volta do sinal não o acorda). E a tela fica acesa até o fim: apagada no
 * minuto de espera, parecia que o computador tinha suspendido.
 */
const screenOn = () => monitorOn();

const sleepNow = () => runSystem({ acao: 'suspender', despedida: true }, { confirmed: true });

/** @returns {Promise<{ fala: string }>} */
export async function runLeaving(r, { tv = tvOff, lock = lockScreen, screen = screenOn, suspend = sleepNow, turn = power, now = Date.now, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  if (r.acao === 'qual') return { fala: 'Qual deles? Diga desliga, suspende ou reinicia. Para só bloquear, diga: bloqueia o computador.' }; // o prazo continua correndo
  forgetLeaving();
  // Pede a senha na volta: nem todo Windows faz isso sozinho ao acordar
  const asleep = async () => {
    if (!(await lock())) return 'Não consegui proteger o computador com a senha, então não suspendi.';
    Promise.resolve().then(suspend).catch(() => {}); // sem esperar: a fala vem primeiro
    return 'Vou suspender o computador. Seus programas ficam como estão. Até já.';
  };
  const down = (what) => async () => {
    if (!(await turn(what))) return `Não consegui ${what} o computador.`;
    Promise.resolve().then(screen).catch(() => {});
    return `Vou ${what} o computador em um minuto. A tela fica acesa até lá. Para desistir, diga: cancela o desligamento.${what === 'desligar' ? ' Até mais.' : ''}`;
  };
  if (r.acao === 'nada') return { fala: 'Tudo bem, deixo o computador como está.' };
  const act = { suspender: asleep, desligar: down('desligar'), reiniciar: down('reiniciar') };
  if (act[r.acao]) return { fala: await act[r.acao]() };
  // A TV Box pode já estar desligada: não é motivo para parar
  if (r.acao !== 'tudo') await Promise.resolve(tv()).catch(() => {});
  if (r.logo) return { fala: await act[r.logo]() };
  waiting = { at: now() };
  return { fala: `${r.acao === 'dormir' ? 'Boa noite! ' : ''}Desligo ou suspendo o computador? Sem resposta, não faço nada.` };
}
