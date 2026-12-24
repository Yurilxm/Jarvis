import fs from 'node:fs';
import { input, password, select } from '@inquirer/prompts';
import { getLocalAIConfig, listLocalModels } from '../ai/local.js';
import { getEnvPath } from '../config/env.js';
import { mergeEnvContent } from '../config/user-env.js';
import { listProviders } from '../voice/assistant-providers.js';
import { readVoiceConfig } from '../voice/config.js';
import { printBanner, printBox, info, success, warn, error, dim, blank, chalk, muted } from '../ui.js';

const PROBE = 'Responda só com este JSON: {"tipo":"resposta","comando":"","argumento":"","texto":"ok"}';
const PROBE_SCHEMA = { type: 'OBJECT', properties: { tipo: { type: 'STRING' }, texto: { type: 'STRING' } } };

async function showStatus() {
  const cfg = readVoiceConfig();
  try {
    getLocalAIConfig();
  } catch (err) {
    error(err.message);
  }
  const providers = listProviders(cfg);
  if (cfg.aiFallback === false) warn('A IA da voz está desligada: "aiFallback": false em voice.json.');
  if (providers.length === 0) {
    warn('Nenhuma IA configurada. Rode: jarvis ia configurar');
    process.exitCode = 1;
    return;
  }
  info('Testando, na ordem de uso. Vai só uma frase fixa de teste.');
  const lines = await Promise.all(providers.map(async (p, i) => {
    const start = Date.now();
    try {
      const ok = /"tipo"/.test(await p.generate(PROBE, { schema: PROBE_SCHEMA }));
      return `${i + 1}. ${chalk.bold(p.label)}  ${ok ? chalk.green('ok') : chalk.yellow('respondeu fora do formato')} ${muted(`${Date.now() - start} ms`)}`;
    } catch (err) {
      return `${i + 1}. ${chalk.bold(p.label)}  ${chalk.red('falhou')} ${muted(err.message.slice(0, 110))}`;
    }
  }));
  printBox(lines.join('\n'), { title: 'ia da voz' });
  if (!process.env.JARVIS_AI_BASE_URL) dim('  Para usar um servidor local antes do Gemini: jarvis ia configurar');
  blank();
}

async function configure() {
  info('Servidor compatível com a API da OpenAI (proxy próprio, LiteLLM, Ollama, LM Studio, NIM).');
  dim('  Um proxy pode repassar o texto falado a um serviço na nuvem. Isso depende dele, não do Jarvis.');
  const baseUrl = (await input({
    message: 'Endereço (vazio remove):',
    default: process.env.JARVIS_AI_BASE_URL || 'http://127.0.0.1:8000/v1',
    validate: (v) => { try { getLocalAIConfig({ JARVIS_AI_BASE_URL: v }); return true; } catch (err) { return err.message; } },
  })).trim();
  let key = '';
  let model = '';
  if (baseUrl) {
    key = (await password({ message: 'Chave (Enter mantém a atual; vazio se não usa):', mask: '*' })).trim() || process.env.JARVIS_AI_KEY || '';
    try {
      const models = await listLocalModels({ baseUrl, key });
      if (models.length) model = await select({ message: 'Modelo:', choices: models.map((m) => ({ name: m, value: m })), pageSize: 15 });
    } catch (err) {
      warn(`Não consegui listar os modelos: ${err.message}`);
    }
    model ||= (await input({ message: 'Nome do modelo:', default: process.env.JARVIS_AI_MODEL || '' })).trim();
  }
  const file = getEnvPath();
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '';
  fs.writeFileSync(file, mergeEnvContent(current, { JARVIS_AI_BASE_URL: baseUrl, JARVIS_AI_MODEL: model, JARVIS_AI_KEY: key }), { encoding: 'utf-8', mode: 0o600 });
  success(baseUrl ? 'Servidor local salvo. Teste com: jarvis ia' : 'Servidor local removido.');
  blank();
}

/** jarvis ia [configurar] */
export async function runIa(args) {
  printBanner();
  if (args[0] === 'configurar') return configure();
  return showStatus();
}
