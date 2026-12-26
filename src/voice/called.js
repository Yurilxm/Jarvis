import { WAKE_VARIANTS, normalizeText } from "./vosk/wakewords.js";

/**
 * Chamou o Jarvis ou só falou dele? "Jarvis, abre o painel" chama. "Fiquei
 * testando o Jarvis ontem" e "o Jarvis fica falando do nada" não: quem está em
 * uma ligação ou gravando um áudio sobre ele não quer que ele responda.
 */
const NAME = new RegExp(`^(?:${WAKE_VARIANTS.join("|")})$`);
/** O que vem antes de um chamado: "ei", "bom dia", "então". */
const GREETING = /^(?:ei|oi|ola|hey|opa|alo|ai|e|ou|o|ah|eh|entao|agora|ta|ok|bom|boa|dia|tarde|noite|fala|fale|escuta|escute|olha|beleza|certo|tudo|bem|por|favor|psiu|acorda|valeu|obrigado|obrigada|sim|nao)$/;
/** Antes do nome, estas dizem que se fala dele: "do Jarvis", "pro Jarvis", "chamado Jarvis". */
const ABOUT = /^(?:o|a|os|as|do|da|no|na|ao|pro|pra|para|pelo|pela|com|de|que|esse|essa|este|esta|aquele|nesse|desse|meu|minha|um|uma|seu|nosso|chamad[oa]|chamo|chamei|chamar|chama|falo|falei|falar|falou|disse|dizer|digo|digam|nome|palavra|igual|tipo|sem|e)$/;
/** Depois do nome, sem vírgula, contam algo sobre ele. */
const TELLS = /^(?:e|era|foi|fica|ficou|ficava|ta|tava|esta|estava|ainda|acabou|acaba|que|pra|para|mesmo|sozinho|nunca|nao|sempre|escuta|ouve|ouviu|respondeu|responde|entende|entendeu|falou|disse|conseguiu|consegue|bastante|ontem|do|da|no|na)$/;
/** "Jarvis está aí?", "Jarvis consegue abrir…?" são com ele. */
const ASKS = /^(?:(?:ta|esta) (?:ai|aqui|me ouvindo|ouvindo|acordado|ligado|online)|consegue|e (?:voce|vc)|para(?: de)?$|para de)\b/;
const ORDER = /^(?:me |voce |pode |consegue |vai |por favor )*(?:abr|fech|mand|envi|coloc|bot|apag|limp|lig|deslig|mostr|entr|escrev|pesquis|procur|clic|marc|agend|cri|toc|aument|abaix|avis|lembr|le|ler|baix|verific|chec|faz|rod|conect|exclu|troc|mud|copi|tir|paus|continu|volt|minimiz|cancel|pergunt|respond|traduz|cont|diz|diga|qual|quais|quant|que|onde|como|quando)\w*\b/;

/**
 * @param {string} text - transcrição, com a pontuação
 * @param {{ continued?: boolean, strict?: boolean }} [opts] `continued`: o trecho começa no meio de uma fala, então o início dele não é o início da frase;
 *   `strict`: outro programa está com o microfone, só vale o nome no começo da fala
 */
export function isCall(text, { continued = false, strict = false } = {}) {
  const shout = /[ôóÔÓ]h?,?\s+\S*j/iu.test(String(text)); // "Ô Jarvis" chama; "o Jarvis" fala dele
  const plain = normalizeText(String(text)).replace(/\bja a?vis\b/g, "jarvis");
  if (strict && continued) return false;
  const parts = plain.split(/(?<=[.!?…])\s+|\n+/);
  return parts.some((part, p) => {
    if (strict && p > 0) return false;
    const words = [...part.matchAll(/([\p{L}\p{N}-]+)([^\p{L}\p{N}]*)/gu)].map((m) => ({ w: m[1], stop: /[,.;:!?…]/.test(m[2]) }));
    return words.some(({ w, stop }, i) => {
      if (!NAME.test(w)) return false;
      const before = words.slice(0, i);
      const last = before.at(-1);
      const after = words.slice(i + 1).map((x) => x.w).join(" ");
      const end = !after;
      if (last && !last.stop && ABOUT.test(last.w)) {
        // "O Jarvis, abre…": o Whisper perde o acento de "ô". Só no começo, e com pausa ou uma ordem em seguida
        const opening = before.every((x) => /^(?:o|e|ai)$/.test(x.w)) && !(continued && p === 0);
        if (!(opening && last.w !== "a" && (shout || stop || end || ORDER.test(after)))) return false;
      }
      const tells = !stop && !end && TELLS.test(after.split(" ")[0]) && !ASKS.test(after);
      if (before.every((x) => GREETING.test(x.w))) {
        if (tells) return false;
        return !(continued && p === 0) || end || (stop && ORDER.test(after)) || (!stop && ORDER.test(after) && !tells);
      }
      // "Abre o painel, Jarvis": no fim do pedido
      return !strict && end && (last.stop || ORDER.test(before.map((x) => x.w).join(" ")));
    });
  });
}
