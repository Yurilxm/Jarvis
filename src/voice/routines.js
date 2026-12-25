import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { soundKey } from '../workspace/mention.js';
import { normalize, stripWakeWord } from './intentMatcher.js';

/**
 * Rotinas: um nome para vários pedidos. "Modo trabalho" abre os programas e
 * ajusta o som. Cada passo é uma frase que já funciona sozinha, então as
 * confirmações continuam valendo.
 */
const file = () => dataPath('rotinas.json');
const MAX_STEPS = 8;
const DEFAULTS = {
  trabalho: ['abre o VS Code', 'abre o navegador', 'abre o painel', 'coloca o volume em 30'],
  descanso: ['minimiza tudo', 'coloca o volume em 40', 'abre o YouTube'],
};
/** Rotinas de casa. Entram junto com as da pessoa; apagou ou trocou, vale a escolha dela. */
const HOME = {
  'cheguei em casa': ['liga a TV', 'coloca o volume em 30', 'quais são meus lembretes', 'abre o painel'],
  cinema: ['liga a TV', 'liga o modo escuro', 'coloca o volume em 50', 'abre a Netflix'],
  'saindo de casa': ['desliga a TV', 'bloqueia o computador'],
};
/** Jeitos de pedir sem dizer "modo". A frase inteira: "ontem cheguei em casa tarde" é conversa. */
const SAID = [
  [/^(eu )?(ja )?(cheguei|to chegando|estou chegando)( aqui)?( em casa)?( agora)?$/, 'cheguei em casa'],
  [/^(eu )?(ja )?(to|estou) (saindo|indo embora)( (de|da minha) casa)?( agora)?$|^(eu )?(vou|ja vou) sair de casa( agora)?$/, 'saindo de casa'],
  [/^(hora d[eo] (filme|cinema)|(eu )?vou (ver|assistir) (um |a um )?(filme|serie)( agora)?|sessao de cinema)$/, 'cinema'],
];
const GONE = '_apagadas';

export function listRoutines() {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const own = Object.fromEntries(Object.entries(saved).filter(([n, s]) => n !== GONE && Array.isArray(s) && s.every((x) => typeof x === 'string')));
      const gone = Array.isArray(saved[GONE]) ? saved[GONE] : [];
      return { ...own, ...Object.fromEntries(Object.entries(HOME).filter(([n]) => !own[n] && !gone.includes(n)).map(([n, s]) => [n, [...s]])) };
    }
  } catch { /* ainda sem arquivo: valem as de exemplo */ }
  return structuredClone({ ...DEFAULTS, ...HOME });
}
function save(all) {
  const gone = Object.keys(HOME).filter((n) => !all[n]);
  if (gone.length) all = { ...all, [GONE]: gone };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(all, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

/** O nome falado escolhe uma rotina que existe. */
export function findRoutine(said, all = listRoutines()) {
  const wanted = soundKey(normalize(said));
  return wanted ? Object.keys(all).find((n) => soundKey(normalize(n)) === wanted) ?? null : null;
}

export const cutSteps = (text) => String(text).split(/\s*[;\n]\s*|\s*,\s*(?:e\s+)?(?:depois\s+)?|\s+e\s+(?:depois\s+)?(?=(?:abr|fech|coloc|bot|aument|abaix|diminu|minimiz|maximiz|lig|deslig|toc|paus|entr|pesquis|tir|bloque|apag)\p{L}*\s)/iu).map((s) => s.trim().replace(/[.!?]+$/, '')).filter(Boolean);

const NAME = '([\\p{L}\\p{N}][\\p{L}\\p{N} _-]{1,30}?)';
const CREATE = new RegExp(`(?:cri|mont|faz|salv|mud|troc|alter)\\p{L}*\\s+(?:a |o |uma? |minha )?(?:nova )?(?:rotina|modo)(?:\\s+(?:de |d[ao] |chamad[ao] ))?\\s*${NAME}\\s*(?::|,?\\s+(?:que|com|para|pra)\\s+(?:(?:os )?passos:?\\s*)?)\\s*(.+)$`, 'iu');

/** @returns {{ acao: 'rodar'|'listar'|'criar'|'apagar', nome?: string, passos?: string[] }|null} */
export function routineRequest(text) {
  const said = stripWakeWord(String(text)).trim();
  const t = normalize(said).replace(/[.!?]+$/, '');
  if (/\bnao\b|\b(projeto|aplicativo|site|commit)\b/.test(t)) return null;
  const made = said.match(CREATE);
  if (made && (/\brotina\b/.test(t) || cutSteps(made[2]).length > 1)) return { acao: 'criar', nome: normalize(made[1]).trim(), passos: cutSteps(made[2]) };
  if (/\brotinas\b/.test(t) && /\b(quais|qual|list\w+|minhas|mostr\w+|tenho|que)\b/.test(t)) return { acao: 'listar' };
  const gone = t.match(/^(?:apag\w+|exclu\w+|remov\w+|delet\w+) (?:a |minha )?rotina (?:de |do |da )?(.+)$/);
  if (gone) return { acao: 'apagar', nome: findRoutine(gone[1]) ?? gone[1] };
  const home = SAID.find(([re]) => re.test(t))?.[1];
  if (home && findRoutine(home)) return { acao: 'rodar', nome: findRoutine(home) };
  const run = t.match(/^(?:(?:ativ|lig|inici|comec|rod|entr|coloc|abr|execut|faz)\w*\s+)?(?:(?:em|no|na|o|a|minha|meu)\s+)*(?:modo|rotina)\s+(?:de |do |da )?(.+?)(?: agora| por favor| ai)?$/);
  if (!run) return null;
  const nome = findRoutine(run[1]);
  if (nome) return { acao: 'rodar', nome };
  return /\brotina\b/.test(t) ? { acao: 'rodar', nome: run[1] } : null; // "modo escuro" é do Windows
}

export const routineSteps = (nome) => { const all = listRoutines(); return Object.hasOwn(all, nome) ? all[nome] : null; };

/** @param {(step: string) => boolean} known - a frase funciona sozinha? */
export function saveRoutine(nome, passos, known) {
  if (!passos.length || passos.length > MAX_STEPS) throw new Error(`Uma rotina tem de 1 a ${MAX_STEPS} passos.`);
  const bad = passos.find((p) => routineRequest(p) || !known(p));
  if (bad) throw new Error(`Não sei fazer este passo: ${bad}. Use frases que já funcionam sozinhas, como: abre o Chrome.`);
  save({ ...listRoutines(), [nome]: passos });
}
export function removeRoutine(nome) {
  const { [nome]: gone, ...rest } = listRoutines();
  if (!gone) return false;
  save(rest);
  return true;
}

/** Tudo menos rodar, que é de quem executa os passos. @returns {{ fala: string }|{ pergunta: string }} */
export function runRoutineRequest(r, { confirmed = false, known }) {
  const all = listRoutines();
  if (r.acao === 'listar') {
    const names = Object.entries(all);
    return { fala: names.length ? `Suas rotinas: ${names.map(([n, s]) => `modo ${n}, que ${s.length === 1 ? 'faz' : 'faz em ordem'}: ${s.join(', ')}`).join('. ')}.` : 'Você não tem rotinas. Diga, por exemplo: cria a rotina estudo com abre o Chrome e coloca o volume em 20.' };
  }
  if (r.acao === 'rodar') return { fala: `Não tenho a rotina ${r.nome}. ${Object.keys(all).length ? `Tenho: ${Object.keys(all).join(', ')}.` : ''}` };
  if (r.acao === 'apagar') {
    if (!Object.hasOwn(all, r.nome)) return { fala: `Não tenho a rotina ${r.nome}.` };
    if (!confirmed) return { pergunta: `Apago a rotina ${r.nome}?` };
    removeRoutine(r.nome);
    return { fala: `Apaguei a rotina ${r.nome}.` };
  }
  if (!confirmed && Object.hasOwn(all, r.nome)) return { pergunta: `Já existe a rotina ${r.nome}. Troco os passos dela por: ${r.passos.join(', ')}?` };
  saveRoutine(r.nome, r.passos, known);
  return { fala: `Guardei. Quando você disser “modo ${r.nome}”, eu faço: ${r.passos.join(', ')}.` };
}
