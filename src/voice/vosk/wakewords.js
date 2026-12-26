/**
 * Variantes foneticas de "jarvis" que o Vosk (modelo PT) pode produzir.
 * Fonte unica: o listener envia esta lista ao scripts/vosk_stream.py pela
 * variavel JARVIS_WAKE_VARIANTS. O usuario acrescenta outras em
 * `wakeVariants` no voice.json.
 *
 * "jardim" e "jardins" sao transcricoes observadas do modelo pequeno. Podem
 * ativar o Jarvis em conversas sobre jardins; e o preco de nao perder chamadas.
 */
export const WAKE_VARIANTS = [
  "jarvis",
  "jarvi",
  "javis",
  "javi",
  "jarvisk",
  "jervis",
  "jervi",
  "jarvs",
  "jarves",
  "javes",
  "jares",
  "jaris",
  "jarvez",
  "jarviz",
  "jarwis",
  "jarvys",
  "jardis",
  "jardi",
  "jardim",
  "jardins",
  "jarbas",
  "jarba",
];

/**
 * Remove acentos e coloca em minusculas.
 * Funcao pura — testavel.
 *
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (!text || typeof text !== "string") return "";
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Verifica se o texto contem alguma variante da wake word como palavra.
 * Usa match de palavra completa para evitar falsos positivos.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isWakeWordMatch(text) {
  if (!text) return false;
  const norm = normalizeText(text);
  for (const variant of WAKE_VARIANTS) {
    const re = new RegExp(`\\b${variant}\\b`);
    if (re.test(norm)) return true;
  }
  return false;
}

/**
 * Retorna a variante da wake word encontrada (ou null).
 *
 * @param {string} text
 * @returns {string|null}
 */
export function findWakeWordInText(text) {
  if (!text) return null;
  const norm = normalizeText(text);
  for (const variant of WAKE_VARIANTS) {
    const re = new RegExp(`\\b${variant}\\b`);
    if (re.test(norm)) return variant;
  }
  return null;
}
