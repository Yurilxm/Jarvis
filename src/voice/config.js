import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

let warnedInvalid = false;

/**
 * Config para executar comandos. Com a escuta ligada pelo painel, a resposta
 * aparece nele, então nenhuma janela extra de terminal é aberta.
 */
export function readRuntimeVoiceConfig() {
  const cfg = readVoiceConfig();
  return process.env.JARVIS_PAINEL ? { ...cfg, voiceOutputMode: 'same-terminal' } : cfg;
}

export function getVoiceConfigPath() {
  return dataPath('voice.json');
}

/**
 * Lê a config de voz (ou objeto vazio se não existir). Um voice.json inválido
 * é avisado uma vez: ignorá-lo em silêncio parecia "perdi minhas configurações".
 * @returns {object}
 */
export function readVoiceConfig() {
  let raw;
  try {
    raw = fs.readFileSync(getVoiceConfigPath(), 'utf-8');
  } catch {
    return {};
  }
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    if (!warnedInvalid) {
      warnedInvalid = true;
      console.warn(`[jarvis voz] ${getVoiceConfigPath()} tem JSON inválido e foi ignorado: ${err.message}`);
    }
    return {};
  }
}

/**
 * Persiste a config de voz (merge com o que já existe).
 * @param {object} patch
 * @returns {object} config resultante
 */
export function updateVoiceConfig(patch) {
  const file = getVoiceConfigPath();
  const current = readVoiceConfig();
  const next = { ...current, ...patch };

  try {
    // Não sobrescreve um arquivo existente que não conseguimos ler.
    if (fs.existsSync(file) && Object.keys(current).length === 0 && fs.readFileSync(file, 'utf-8').trim().length > 2) {
      fs.copyFileSync(file, `${file}.bak`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`[jarvis voz] Não foi possível salvar a configuração: ${err.message}`);
  }

  return next;
}
