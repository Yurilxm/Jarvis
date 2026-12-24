import { normalize } from '../voice/intentMatcher.js';

/**
 * Nome de projeto dentro de uma frase falada. O Whisper escreve o som:
 * "Nixite" e "NIC site" são Nick_site.
 */

/** Chave pelo som: "Nick_site", "Nixite" e "NIC site" viram "niksit". */
export function soundKey(text) {
  return normalize(text).replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f').replace(/x/g, 'ks').replace(/ck|qu|c(?![eih])|q/g, 'k').replace(/c(?=[ei])/g, 's')
    .replace(/y/g, 'i').replace(/w/g, 'v').replace(/z/g, 's').replace(/(?<![cs])h/g, '')
    .replace(/(.)\1+/g, '$1').replace(/e$/, '');
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** @returns {object[]} os projetos mais parecidos; mais de um se ambíguo */
function closest(text, projects, fuzzy) {
  const said = soundKey(text);
  if (said.length < 3) return [];
  const scored = projects.map((p) => {
    const key = soundKey(p.name);
    const max = fuzzy && key.length >= 5 ? Math.max(1, Math.floor(key.length / 5)) : 0;
    return { project: p, d: distance(said, key), max };
  }).filter((x) => x.d <= x.max);
  const best = Math.min(...scored.map((x) => x.d));
  return scored.filter((x) => x.d === best).map((x) => x.project);
}

/** "no projeto fulano" no fim da frase é um nome; "no projeto atual" e "no projeto por favor", não. */
const NOT_A_NAME = /^(atual|novo|velho|antigo|aqui|ali|la|inteiro|todo|completo|mesmo|certo|errado|agora|hoje|amanha|por|pra|para|de|do|da|que|e|em|com|sem|onde|qual|ai|jarvis|tambem|ja|nao|sim|git|github)$/;
const namedLowercase = (marked) => /\b(no|do|pro)\s+(projeto|reposit[oó]rio)\s+$/i.test(marked[1])
  && /^[\p{L}\p{N}_-]+(\s+[\p{L}\p{N}_-]+)?[\s.!?]*$/u.test(marked[2]) && !normalize(marked[2]).split(' ').some((w) => NOT_A_NAME.test(w));

const MAX_WORDS = 4;
const END = String.raw`(?=[\s.,!?;:]|$)`;
const BEFORE = String.raw`(?:(?:l[aá]\s+)?(?:n[oa]|d[oa]|pr[oa]|para\s+[oa]|em|[oa])\s+)?`;

/**
 * @param {string} text
 * @param {{ name: string, path: string }[]} projects
 * @returns {{ project?: object, ambiguous?: object[], unknown?: string, rest?: string, text: string }}
 *   `text`: a frase sem a menção, para o comando ser reconhecido.
 *   `unknown`: a pessoa disse "projeto X", mas X não existe; `rest` é a frase sem ele.
 */
export function findMention(text, projects) {
  const said = String(text ?? '').replace(/["“”«»]/g, ''); // o Whisper às vezes põe o nome entre aspas
  const without = (start, end) => `${said.slice(0, start)} ${said.slice(end)}`.replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();

  // "projeto X": pode estar um pouco errado, porque a pessoa disse que é um projeto
  const marked = said.match(new RegExp(String.raw`(?:^|\s)(${BEFORE}(?:projeto|reposit[oó]rio)\s+(?:d[oa]\s+)?)([\p{L}\p{N}_-][^,;:?!]*)`, 'iu'));
  if (marked) {
    const start = marked.index + marked[0].indexOf(marked[1]);
    const rest = marked[2];
    const tokens = [...rest.matchAll(/[\p{L}\p{N}_-]+/gu)].slice(0, MAX_WORDS);
    for (const fuzzy of [false, true]) {
      for (let n = tokens.length; n > 0; n--) {
        const last = tokens[n - 1];
        const size = last.index + last[0].length;
        const found = closest(rest.slice(0, size), projects, fuzzy);
        if (found.length === 0) continue;
        const clean = without(start, start + marked[1].length + size);
        return found.length === 1 ? { project: found[0], text: clean } : { ambiguous: found, text: clean };
      }
    }
  }

  // "status do Nick site", sem dizer "projeto": só com o som exato
  for (const m of said.matchAll(new RegExp(String.raw`(?:^|\s)(n[oa]|d[oa])\s+`, 'giu'))) {
    const from = m.index + m[0].length;
    const tokens = [...said.slice(from).matchAll(/[\p{L}\p{N}_-]+/gu)].slice(0, MAX_WORDS);
    for (let n = tokens.length; n > 0; n--) {
      const size = tokens[n - 1].index + tokens[n - 1][0].length;
      const name = said.slice(from, from + size);
      if (!new RegExp(`^${END}`, 'u').test(said.slice(from + size))) continue;
      if (soundKey(name) === soundKey('jarvis')) continue; // "no Jarvis" costuma ser o assistente
      const found = closest(name, projects, false);
      if (found.length === 1) return { project: found[0], text: without(m.index + m[0].indexOf(m[1]), from + size) };
    }
  }
  const lost = marked?.[2].match(/^[\p{L}\p{N}_-]+(?:\s+[\p{Lu}\p{N}][\p{L}\p{N}_-]*)*/u)?.[0];
  if (!lost || !(/^\p{Lu}/u.test(lost) || namedLowercase(marked))) return { text: said };
  const start = marked.index + marked[0].indexOf(marked[1]);
  return { unknown: lost, text: said, rest: without(start, start + marked[1].length + lost.length) };
}

/** Nome solto na frase, em qualquer posição: "se esse chess coach já passou". Só com o som exato. */
export function findAnywhere(text, projects) {
  const words = String(text ?? '').match(/[\p{L}\p{N}_-]+/gu) ?? [];
  const keys = projects.map((p) => [soundKey(p.name), p]).filter(([k]) => k.length >= 5);
  for (let n = MAX_WORDS; n > 0; n--) {
    for (let i = 0; i + n <= words.length; i++) {
      const said = soundKey(words.slice(i, i + n).join(''));
      const found = keys.filter(([k]) => k === said);
      if (found.length === 1) return found[0][1];
    }
  }
  return null;
}

/** Dica para o Whisper: os nomes como se fala, sem sublinhado. */
export function projectsHint(projects, max = 20) {
  const names = projects.slice(0, max).map((p) => p.name.replace(/[_-]+/g, ' '));
  return names.length ? `Projetos: ${names.join(', ')}.` : '';
}
