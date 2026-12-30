import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { isModeStep } from '../pc/monitor-mode.js';
import { soundKey } from '../workspace/mention.js';
import { normalize, stripWakeWord } from './intentMatcher.js';

/**
 * Rotinas: um nome para vários pedidos. "Modo trabalho" abre os programas e
 * ajusta o som. Cada passo é uma frase que já funciona sozinha, então as
 * confirmações continuam valendo.
 */
const file = () => dataPath('rotinas.json');
const MAX_STEPS = 16;
const DEFAULTS = {
  trabalho: ['abre o painel', 'abre o navegador', 'abre o WhatsApp', 'coloca o volume em 40'],
  descanso: ['minimiza tudo', 'coloca o volume em 40', 'abre o YouTube'],
};
/** Rotinas de casa. Entram junto com as da pessoa; apagou ou trocou, vale a escolha dela. */
const HOME = {
  'cheguei em casa': ['liga a TV', 'coloca o volume do computador em 40', 'quais são meus lembretes', 'coloca o painel na minha tela'],
  cinema: ['liga a TV', 'liga o modo escuro', 'abre os filmes do Brasil TV'],
};
/** Jeitos de pedir sem dizer "modo". A frase inteira: "ontem cheguei em casa tarde" é conversa. */
const SAID = [
  [/^(eu )?(ja )?(cheguei|to chegando|estou chegando)( aqui)?( em casa)?( agora)?$/, 'cheguei em casa'],
  [/^(hora d[eo] (filme|cinema)|(eu )?vou (ver|assistir) (um |a um )?(filme|serie)( agora)?|sessao de cinema)$/, 'cinema'],
  [/^(ta na |chegou a )?hora d[eo] (trabalhar|trabalho)( agora)?$|^(bora|vamos|partiu) trabalhar( agora)?$/, 'trabalho'],
  [/^(ta na |chegou a )?hora d[eo] (estudar|estudo)( agora)?$|^(bora|vamos|partiu) estudar( agora)?$/, 'estudo'],
  [/^(ta na |chegou a )?hora d[eo] (descansar|descanso|relaxar)( agora)?$|^(bora|vamos) (descansar|relaxar)( agora)?$/, 'descanso'],
];
const GONE = '_apagadas';

/** Como cada um aparece no painel e o que se diz para rodar. */
const TITLES = { trabalho: ['Hora de trabalhar', 'hora de trabalhar'], estudo: ['Hora de estudar', 'hora de estudar'], descanso: ['Hora de descansar', 'hora de descansar'], cinema: ['Hora do cinema', 'modo cinema'], 'cheguei em casa': ['Cheguei em casa', 'cheguei em casa'] };
/** Conjuntos que não são uma lista de frases: têm perguntas no meio. */
const BUILT_IN = [
  { titulo: 'Hora de jogar', resumo: 'Spotify, WhatsApp, Steam e Discord na sua conta, volume 70, monitor em FPS e pergunta o jogo', frase: 'hora de jogar', passos: ['liga o monitor', 'abre o WhatsApp', 'abre o Spotify', 'abre a Steam e entra na sua conta', 'abre o Discord', 'confere se a conta do Discord é a sua; se for a de outra pessoa, sai dela', 'coloca o volume em 70', 'coloca o monitor no modo FPS', 'pergunta qual jogo abrir, e abre; no Valorant, aperta o Play'], fixo: true },
  { titulo: 'Saindo de casa', resumo: 'desliga a TV e pergunta se desliga ou suspende o computador', frase: 'tô saindo de casa', passos: ['desliga a TV', 'pergunta: desligo ou suspendo o computador?', 'desligar: em um minuto, com tempo de cancelar', 'suspender: dorme, com os programas como estão', 'reiniciar: também vale como resposta', 'sem resposta, não faz nada'], fixo: true },
  { titulo: 'Hora de dormir', resumo: 'desliga a TV e pergunta se desliga ou suspende o computador', frase: 'hora de dormir', passos: ['desliga a TV', 'pergunta: desligo ou suspendo o computador?', 'desligar: em um minuto, com tempo de cancelar', 'suspender: dorme, com os programas como estão', 'reiniciar: também vale como resposta', 'sem resposta, não faz nada'], fixo: true },
  { titulo: 'Abre tudo', resumo: 'painel, Thunderbird e servidor de IA', frase: 'abre tudo', passos: ['abre o painel', 'liga o Thunderbird, em segundo plano', 'liga o servidor de IA, em segundo plano'], fixo: true },
];
/** Ainda por decidir com a pessoa (estudo), ou à espera de aparelhos que não ligam sozinhos: ficam embaixo. */
const PENDING = ['estudo', 'cheguei em casa'];
const ORDER = ['trabalho', 'descanso', 'cinema'];
const place = (c) => (c.frase === 'hora de jogar' ? -1 : ORDER.includes(c.nome) ? ORDER.indexOf(c.nome) : c.fixo ? 99 : 50);
/** O que a rotina ainda precisa da pessoa, dito no fim. */
export const routineEnd = (passos) => (passos.some((p) => /barracuda/i.test(p)) ? 'Abri tudo. Falta só você entrar na Barracuda.' : 'Pronto.');
export const routineTitle = (nome) => TITLES[nome]?.[0] ?? `Modo ${nome}`;
const brief = (s) => s.replace(/^coloca o monitor no modo (.+)$/i, 'monitor em $1').replace(/^(?:abr\p{L}*|entra n[oa]) (?:o |a |os |as )?/iu, '').replace(/^coloca o volume em (\d+)$/i, 'volume $1').replace(/^coloca o volume do computador em (\d+)$/i, 'volume $1');
/** Todos, para o cartão "Conjuntos". `cuidado`: desliga ou bloqueia algo, então o painel pede um segundo clique. */
/** O que aparece na tela do computador só serve com o monitor ligado: entra sozinho, sem mudar a rotina guardada. */
const SHOWS = /^(?:abr|entr|pesquis|minimiz|maximiz|coloc\p{L}* o painel)/iu;
const ON_TV = /\b(?:tv|televisao|brasil tv)\b/;
const SCREEN_ON = 'liga o monitor';
const withScreen = (passos) => (passos.some((p) => SHOWS.test(p) && !ON_TV.test(normalize(p))) && !passos.some((p) => /\bmonitor\b/i.test(p)) ? [SCREEN_ON, ...passos] : passos);
/** Escolha da pessoa: fora da hora de jogar, os conjuntos usam volume 40 e o monitor em Economia. Rotina criada por ela fica como ela disse. */
const CALM = 'coloca o monitor no modo economia';
function withHouse(nome, passos) {
  const steps = withScreen(passos);
  if (!Object.hasOwn(TITLES, nome)) return steps;
  const at = steps[0] === SCREEN_ON ? 1 : 0;
  return [...steps.slice(0, at), ...(steps.some(isModeStep) ? [] : [CALM]), ...steps.slice(at), ...(steps.some((p) => /\bvolume\b/i.test(p)) ? [] : ['coloca o volume do computador em 40'])];
}
export const routineCards = () => [
  BUILT_IN[0],
  ...Object.entries(listRoutines()).map(([nome, passos]) => ({ nome, titulo: TITLES[nome]?.[0] ?? `Modo ${nome}`, frase: TITLES[nome]?.[1] ?? `rotina ${nome}`, passos: withHouse(nome, passos) })),
  ...BUILT_IN.slice(1),
].map((c) => ({ ...c, pendente: PENDING.includes(c.nome) })).sort((a, b) => a.pendente - b.pendente || place(a) - place(b)).map((c) => ({ ...c, resumo: c.resumo ?? c.passos.filter((p) => p !== SCREEN_ON).map(brief).join(', '), cuidado: c.passos.some((s) => /^(deslig|bloque|fech|reinici|suspend)/i.test(s)) }));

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
  if (/\b(rotinas|conjuntos)\b/.test(t) && /\b(quais|qual|list\w+|minhas|mostr\w+|tenho|que)\b/.test(t)) return { acao: 'listar' };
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

export const routineSteps = (nome) => { const all = listRoutines(); return Object.hasOwn(all, nome) ? withHouse(nome, all[nome]) : null; };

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
    return { fala: names.length ? `Suas rotinas: ${names.map(([n, s]) => `modo ${n}, que ${s.length === 1 ? 'faz' : 'faz em ordem'}: ${s.join(', ')}`).join('. ')}. E a hora de jogar, que abre Spotify, WhatsApp, Steam e Discord, confere a conta, põe o volume em 70 e o monitor em FPS e pergunta o jogo. E saindo de casa e hora de dormir, que desligam a TV e perguntam se desligo ou suspendo o computador.` : 'Você não tem rotinas. Diga, por exemplo: cria a rotina estudo com abre o Chrome e coloca o volume em 20.' };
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
