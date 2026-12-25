import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { normalize } from './intentMatcher.js';

/**
 * Frases que não deram certo, para `jarvis auditoria` mostrar e virarem teste.
 * Ficam só neste computador, as últimas 60.
 */
const MAX = 60;
const file = () => dataPath('frases-com-problema.json');
/** "Você não enviou", "não é isso", "eu nem falei quem era": a frase anterior é que falhou. */
const COMPLAINT = /\b(voce nao (envi|mand|fez|abr|salv|entend|apag|coloc|respond)\w*|nao (e|era|foi) (isso|esse|essa)|(nao|nem) (falei|pedi|disse)( (isso|quem))?|voce errou|(esta|ta) errado|nao funcionou|nao deu certo)\b/;
/** Tem jeito de pedido. O microfone também pega conversa de fundo: "vou ter que tomar outro banho". */
export const looksLikeOrder = (text) => ASKED.test(normalize(text));
const ASKED = /\bjarvis\b|^((voce |(eu )?(quero|preciso|queria) (que voce )?|me |pode |consegue |tem como |vai la |entao )*)(abr|fech|mand|envi|coloc|bot|apag|limp|lig|deslig|mostr|entr|escrev|pesquis|procur|clic|marc|agend|cri|toc|aument|abaix|avis|lembr|le |ler|baix|verific|chec|faz|roda|conect|exclu|troc|muda|copi|tir)\w*|\b(voce (consegue|pode)|tem como)\b/;
let previous = null;

export function listFailures() {
  try { const l = JSON.parse(fs.readFileSync(file(), 'utf-8')); return Array.isArray(l) ? l.filter((f) => f.motivo !== 'não entendi' || ASKED.test(normalize(f.frase))) : []; } catch { return []; }
}
export function noteFailure(frase, motivo, now = Date.now()) {
  const said = String(frase).trim().slice(0, 300);
  if (!said) return;
  const list = [...listFailures().filter((f) => normalize(f.frase) !== normalize(said)), { frase: said, motivo, em: now }].slice(-MAX);
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(list), { encoding: 'utf-8', mode: 0o600 });
  } catch { /* sem isso, só não aparece na auditoria */ }
}
/** @param {string} action - no que deu a frase */
export function watchPhrase(text, action, now = Date.now()) {
  if (previous && now - previous.at < 3 * 60 * 1000 && COMPLAINT.test(normalize(text))) noteFailure(previous.text, 'você disse que não era isso', now);
  else if (action === 'unknown' && ASKED.test(normalize(text))) noteFailure(text, 'não entendi', now);
  previous = { text, at: now };
}
export const clearFailures = () => { previous = null; fs.rmSync(file(), { force: true }); };
