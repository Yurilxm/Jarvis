import os from 'node:os';
import path from 'node:path';

/**
 * Pasta de dados pessoais do Jarvis Dev (~/.jarvis-dev). JARVIS_DEV_DIR troca
 * o local, o que os testes usam para nunca tocar nas credenciais reais.
 * @returns {string}
 */
export function getDataDir() {
  return process.env.JARVIS_DEV_DIR || path.join(os.homedir(), '.jarvis-dev');
}

/**
 * @param {...string} parts
 * @returns {string}
 */
export function dataPath(...parts) {
  return path.join(getDataDir(), ...parts);
}
