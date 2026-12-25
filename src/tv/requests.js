import { normalize, stripPoliteness, stripWakeWord } from '../voice/intentMatcher.js';
import { APPS, connectAdb, sendTv } from './control.js';
import { discover } from './discover.js';
import { listTvs, saveTv } from './store.js';

/** "Liga a TV", "abaixa o volume da TV", "abre a Netflix na TV", "procura a TV na rede". */
const TV = /\b(tv|tevê|teve|televisao|televisor|tv ?box)\b/;
const NICK = { prime: 'prime video', amazon: 'prime video', disney: 'disney plus', 'disney+': 'disney plus', hbo: 'max', 'hbo max': 'max' };

/** @returns {{ acao: 'tecla'|'abrir'|'procurar'|'situacao', tecla?: string, vezes?: number, app?: string }|null} */
export function tvRequest(text) {
  const raw = stripWakeWord(String(text));
  const t = normalize(stripPoliteness(raw) || raw).replace(/[.!?]+$/, '');
  if (!TV.test(t) || t.split(' ').length > 14) return null;
  if (/\bnao\b|\b(compr\w+|preco|melhor|qual (e )?a? ?(marca|diferenca)|o que e|por ?que|projetos?|e-?mails?|commit|lembr\w+|avis\w+|agenda|notion|pesquis\w+|globo news|canal)\b/.test(t)) return null;
  const key = (tecla, vezes) => ({ acao: 'tecla', tecla, ...(vezes ? { vezes } : {}) });
  if (/\b(procur\w+|ach(a|ar|e)|encontr\w+|busc\w+|conect\w+|configur\w+|pare(ia|ar))\b/.test(t)) return { acao: 'procurar' };
  if (/\b(desligu?\w*|apag(a|ar|ue))\b/.test(t)) return key('desligar');
  if (/\b(volume|som)\b/.test(t) || /^(aument|abaix|diminu)\w* (a |o )?(tv|televisao)/.test(t)) {
    if (/\b(aument\w+|sob(e|ir)|mais)\b/.test(t)) return key('mais', 5);
    if (/\b(abaix\w+|diminu\w+|baix(a|ar|e)|menos)\b/.test(t)) return key('menos', 5);
    if (/\b(tir(a|ar|e)|mudo|cort(a|ar))\b/.test(t)) return key('mudo');
    return null;
  }
  if (/\b(mudo|silenci\w+|mut(a|ar))\b/.test(t)) return key('mudo');
  if (/\b(paus(a|ar|e)|d(a|ar) (play|pause))\b/.test(t)) return key('pausar');
  if (/\b(tela inicial|inicio|home)\b/.test(t)) return key('inicio');
  if (/^(volta|voltar|volte)\b/.test(t)) return key('voltar');
  const app = t.match(/\b(?:abr\w+|coloc\w+|bot(?:a|ar|e)|entr\w+|poe) (?:(?:n?[oa]|na) )?(.+?) (?:l[a] |ai )?(?:n[ao]|para a|pra) (?:minha )?(?:tv|televisao|tv ?box)$/)?.[1];
  if (app) { const nome = NICK[app] ?? app; return Object.hasOwn(APPS, nome) ? { acao: 'abrir', app: nome } : { acao: 'abrir', desconhecido: app.slice(0, 40) }; }
  if (/^(?:\w+ ){0,3}(lig(a|ar|ue)|acend\w+) (?:a |o )?(?:minha )?(tv|televisao|tv ?box)\b/.test(t)) return key('ligar');
  if (/\b(consegue|esta (conectad|ligad)a|controla\w*|tem acesso|funciona)\b/.test(t)) return { acao: 'situacao' };
  return null;
}

const SAID = { ligar: 'Liguei a TV.', desligar: 'Desliguei a TV.', mais: 'Aumentei o volume da TV.', menos: 'Abaixei o volume da TV.', mudo: 'Mudei o som da TV.', pausar: 'Pronto.', inicio: 'Voltei a TV para o início.', voltar: 'Voltei na TV.' };
const NONE = 'Ainda não tenho uma TV ligada ao Jarvis. Com a TV ligada e no mesmo Wi-Fi, diga: procura a TV na rede.';
export const ALLOW = 'A TV está perguntando se este computador pode controlá-la. Na tela dela, marque Sempre permitir e confirme. Depois me peça de novo.';
const name = (s) => s.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

/** @returns {Promise<{ fala: string, linhas?: string[] }>} */
export async function runTv(r, { tvs = listTvs, send = sendTv, find = discover, connect = connectAdb, save = saveTv } = {}) {
  const [tv] = tvs();
  if (r.acao === 'situacao') return { fala: tv ? `Sim. Controlo ${tvs().map((x) => x.nome).join(' e ')}.` : NONE };
  if (r.acao === 'procurar') {
    const found = await find();
    if (!found) return { fala: 'Este computador não está em uma rede de casa agora.' };
    const linhas = found.map((x) => `${x.ip}  ${x.mac}  ${x.sobre}`);
    const ready = found.filter((x) => x.tipo === 'adb' || x.tipo === 'roku');
    if (ready.length === 1) {
      const nome = ready[0].tipo === 'roku' ? 'Roku' : 'TV Box';
      const state = ready[0].tipo === 'adb' ? await connect(ready[0].ip) : 'pronta';
      if (state === 'sem-resposta') return { fala: 'Achei uma TV com o controle pela rede ligado, mas ela não respondeu. Tente de novo.', linhas };
      save({ nome, ip: ready[0].ip, tipo: ready[0].tipo });
      return { fala: state === 'permitir' ? ALLOW : `Achei e guardei: ${nome}. Agora diga: liga a TV, ou: abre a Netflix na TV.`, linhas };
    }
    if (ready.length) return { fala: `Achei ${ready.length} aparelhos que consigo controlar. Escolha no terminal: jarvis tv usar, e o endereço.`, linhas };
    const maybe = found.filter((x) => x.tipo);
    if (maybe.length) return { fala: `Achei ${maybe.length === 1 ? 'um aparelho que parece ser de TV' : `${maybe.length} aparelhos que parecem de TV`}, mas ainda não consigo controlar. ${maybe[0].sobre.replace(/^./, (c) => c.toUpperCase())}`, linhas };
    return { fala: `Vi ${found.length} ${found.length === 1 ? 'aparelho' : 'aparelhos'} na rede, mas nenhum aceita controle. Se a TV ou a TV Box for Android, ligue a depuração pela rede nas opções do desenvolvedor.`, linhas };
  }
  if (!tv) return { fala: NONE };
  if (r.desconhecido) return { fala: `Na TV, sei abrir: ${Object.keys(APPS).map(name).join(', ')}.` };
  const estado = await send(tv, r.acao === 'abrir' ? { app: r.app } : { tecla: r.tecla, vezes: r.vezes });
  if (estado === 'ok') return { fala: r.acao === 'abrir' ? `Abri ${name(r.app)} na TV.` : SAID[r.tecla] };
  if (estado === 'permitir') return { fala: ALLOW };
  if (estado === 'sem-app') return { fala: `Não achei ${name(r.app)} nessa TV.` };
  return { fala: `${tv.nome} não respondeu. ${r.tecla === 'ligar' ? 'Muitos aparelhos desligam a rede quando dormem: ligue pelo controle desta vez.' : 'Veja se está ligada e no mesmo Wi-Fi.'}` };
}
