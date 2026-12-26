import { runTv } from '../tv/requests.js';
import { listTvs } from '../tv/store.js';
import { normalize, stripWakeWord } from '../voice/intentMatcher.js';
import { lockScreen, power, powershell } from './apps.js';
import { runSystem } from './system.js';

/**
 * "Tô saindo de casa": desliga a TV e pergunta se é para desligar o computador
 * (vai demorar) ou só bloquear (volta logo). Sem resposta, faz o mais seguro:
 * bloqueia e apaga o monitor. Desligar tem um minuto para desistir.
 */
const WAIT_MS = 40 * 1000;
let waiting = null;
export const forgetLeaving = () => { clearTimeout(waiting?.timer); waiting = null; };

const START = /^(?:(?:eu|ja|entao|bom) )*(?:(?:to|tou|estou) (?:saindo|indo embora)|(?:ja )?vou (?:sair|embora))(?: (?:de|da minha) casa)?(?: agora)?(?: (.+))?$/;
const HOME = /\b(?:casa|embora)\b/;
const OFF = /\b(?:deslig\w*|demor\w*|muito tempo|o dia (?:todo|inteiro)|so volto|viaj\w*)\b/;
const NOT_OFF = /\bnao (?:(?:precisa|vou|quero|e pra|e para) )*(?:deslig|demor)\w*/;
const LOCK = /\b(?:bloque\w*|trav\w*|rapid\w*|ja volto|volto (?:ja|logo|rapid\w*)|ali|pouco tempo|pouquinho)\b/;
const NOTHING = /^(?:(?:nao|nada|cancela\w*|deixa|esquece|nenhum\w*|precisa|faz|por favor|assim|pra la|quieto) ?)+$/;
/** Os dois na mesma frase, ou "não desliga": vale o que não perde trabalho aberto. */
const choice = (t) => (LOCK.test(t) || NOT_OFF.test(t) ? 'bloquear' : OFF.test(t) ? 'desligar' : null);

/** @returns {{ acao: 'saindo'|'bloquear'|'desligar'|'nada', logo?: 'bloquear'|'desligar' }|null} */
export function leavingRequest(text, { now = Date.now() } = {}) {
  const t = normalize(stripWakeWord(String(text))).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (waiting && now - waiting.at < WAIT_MS && t.split(' ').length <= 12 && !/\b(tv|televisao|celular|telefone|musica|luz)\b/.test(t)) {
    if (NOTHING.test(t)) return { acao: 'nada' };
    const acao = choice(t);
    if (acao) return { acao };
  }
  const m = t.match(START);
  if (!m || t.split(' ').length > 14) return null;
  const logo = m[1] ? choice(m[1]) : null;
  // "Tô saindo" pode ser de um projeto ou do grupo: precisa falar de casa ou de quanto vai demorar
  if (m[1] ? !logo : !HOME.test(t)) return null;
  return { acao: 'saindo', ...(logo ? { logo } : {}) };
}

const tvOff = async () => { if (listTvs().length) await runTv({ acao: 'tecla', tecla: 'desligar' }); };
const screenOff = () => runSystem({ acao: 'apagar-tela' }, { run: powershell });

/** @returns {Promise<{ fala: string }>} */
export async function runLeaving(r, { tv = tvOff, lock = lockScreen, off = screenOff, shutdown = () => power('desligar'), wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), now = Date.now, windows = process.platform === 'win32' } = {}) {
  if (!windows) return { fala: 'Isso só funciona no Windows.' };
  forgetLeaving();
  const locked = async () => {
    if (!(await lock())) return 'Não consegui bloquear o computador.';
    await wait(1500);
    await Promise.resolve(off()).catch(() => {});
    return 'Bloqueei o computador e apaguei o monitor. Até já.';
  };
  const down = async () => ((await shutdown()) ? 'Vou desligar o computador em um minuto. Para desistir, diga: cancela o desligamento. Até mais.' : 'Não consegui desligar o computador.');
  if (r.acao === 'nada') return { fala: 'Tudo bem, deixo o computador como está.' };
  if (r.acao === 'bloquear') return { fala: await locked() };
  if (r.acao === 'desligar') return { fala: await down() };
  // A TV Box pode já estar desligada: não é motivo para parar
  await Promise.resolve(tv()).catch(() => {});
  if (r.logo) return { fala: await (r.logo === 'desligar' ? down() : locked()) };
  const timer = setTimeout(() => { waiting = null; locked().catch(() => {}); }, WAIT_MS);
  timer.unref?.();
  waiting = { at: now(), timer };
  return { fala: 'Vai demorar? Desligo o computador ou só bloqueio? Diga desliga ou bloqueia. Sem resposta, só bloqueio.' };
}
