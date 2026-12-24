/**
 * Modo de execução do processo.
 *
 * Quando o Jarvis Voz executa um comando, ele roda a própria CLI em um
 * processo filho com JARVIS_VOZ=1 e sem teclado. Os comandos usam estas
 * funções para pular prompts opcionais e animações nesse caso.
 */

/** @returns {boolean} */
export function isVoiceRun() {
  return process.env.JARVIS_VOZ === '1';
}
