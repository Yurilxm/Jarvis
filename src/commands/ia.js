import fs from 'node:fs';
import { input, password, search } from '@inquirer/prompts';
import { describeStop, FCC_URL, fccLogPath, fccStatus, pickFastModels, startFcc, stopFcc, usesFcc } from '../ai/fcc.js';
import { getLocalAIConfig, listLocalModels } from '../ai/local.js';
import { getEnvPath } from '../config/env.js';
import { mergeEnvContent } from '../config/user-env.js';
import { listProviders } from '../voice/assistant-providers.js';
import { openUrl } from '../voice/open-url.js';
import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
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
  if (usesFcc() && !(await fccStatus()).online) {
    warn(`O fcc-server está parado. ${describeStop()}`);
    dim('  Iniciar: jarvis ia servidor iniciar   Iniciar sempre com o painel: jarvis ia servidor automatico ligar');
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
    default: process.env.JARVIS_AI_BASE_URL || (await fccStatus()).isFcc && FCC_URL || 'http://127.0.0.1:8000/v1',
    validate: (v) => { try { getLocalAIConfig({ JARVIS_AI_BASE_URL: v }); return true; } catch (err) { return err.message; } },
  })).trim();
  let key = '';
  let model = '';
  if (baseUrl) {
    key = (await password({ message: 'Chave (Enter mantém a atual; vazio se não usa):', mask: '*' })).trim() || process.env.JARVIS_AI_KEY || '';
    try {
      const models = await listLocalModels(getLocalAIConfig({ JARVIS_AI_BASE_URL: baseUrl, JARVIS_AI_KEY: key }));
      const fast = pickFastModels(models);
      const choices = [...fast.map((m) => ({ name: `${m}  (rápido, bom para voz)`, value: m })), ...models.filter((m) => !fast.includes(m)).map((m) => ({ name: m, value: m }))];
      if (choices.length) {
        model = await search({
          message: `Modelo (${models.length} disponíveis, digite para filtrar):`,
          pageSize: 12,
          source: (term) => choices.filter((c) => !term || c.value.toLowerCase().includes(term.toLowerCase())),
        });
      }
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

/** jarvis ia servidor [iniciar|parar|abrir|automatico ligar|automatico desligar] */
async function manageServer(action, value) {
  if (action === 'iniciar') {
    info('Iniciando o fcc-server em segundo plano...');
    success(await startFcc() === 'iniciado' ? `No ar. Registro em ${fccLogPath()}` : 'O servidor já estava no ar.');
  } else if (action === 'parar') {
    if (await stopFcc()) success('Servidor encerrado.');
    else warn('O Jarvis só encerra o servidor que ele mesmo iniciou. Feche-o onde você o abriu.');
    return;
  } else if (action === 'abrir') {
    if (!(await openUrl(`${FCC_URL}/admin`))) warn('Não consegui abrir o navegador.');
    return;
  } else if (action === 'automatico') {
    if (!['ligar', 'desligar'].includes(value)) throw new Error('Use: jarvis ia servidor automatico ligar (ou desligar)');
    updateVoiceConfig({ fccAutoStart: value === 'ligar' });
    success(value === 'ligar' ? 'O painel e o agente vão iniciar o fcc-server quando ele estiver parado.' : 'O fcc-server só inicia quando você pedir.');
    return;
  } else if (action) throw new Error('Use: jarvis ia servidor [iniciar|parar|abrir|automatico]');

  const s = await fccStatus();
  if (!s.online) {
    warn(`O fcc-server não está respondendo em ${FCC_URL}. ${describeStop()}`);
    dim('  Iniciar: jarvis ia servidor iniciar');
    process.exitCode = 1;
    return;
  }
  if (!s.isFcc) return warn(`Há outro programa em ${FCC_URL}, que não é o fcc-server.`);
  const ready = Object.entries(s.providers).filter(([, v]) => v === 'ready').map(([k]) => k);
  printBox([
    `${chalk.bold('Endereço')}       ${FCC_URL}`,
    `${chalk.bold('Modelo padrão')}  ${s.model}`,
    `${chalk.bold('Início')}         ${readVoiceConfig().fccAutoStart ? 'automático, com o painel e o agente' : 'só quando você pedir'}`,
    `${chalk.bold('Provedores')}     ${ready.join(', ') || 'nenhum pronto'}`,
  ].join('\n'), { title: 'fcc-server no ar' });
  if (s.open) {
    warn('Ele aceita conexões de toda a rede e sem senha: outro aparelho do seu Wi-Fi poderia gastar suas chaves.');
    dim('  Para fechar, em ~/.fcc/.env defina HOST=127.0.0.1 e reinicie o servidor. O Jarvis não altera esse arquivo.');
  }
  blank();
}

/** jarvis ia [configurar|servidor] */
export async function runIa(argv) {
  const args = argv.filter((a) => !a.startsWith('-'));
  printBanner();
  if (args[0] === 'configurar') return configure();
  if (args[0] === 'servidor') return manageServer(args[1], args[2]);
  return showStatus();
}
