import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath } from './config/paths.js';
import { listFailures } from './voice/failures.js';

/**
 * Auditoria: testa de verdade em vez de opinar. Saúde do Jarvis, frases que
 * falharam, testes e segurança do projeto. Só consulta e roda os testes do
 * próprio projeto; não altera nada.
 */
export const JARVIS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_MS = 4 * 60 * 1000;
const item = (nivel, titulo, detalhe = '') => ({ nivel, titulo, detalhe });
const ORDER = { erro: 0, atencao: 1, info: 2, ok: 3 };
const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

/** O Jarvis carrega as credenciais do .env nele mesmo; os testes de um projeto não podem recebê-las. */
export function cleanEnv(env = process.env, file = dataPath('.env')) {
  let names = [];
  try { names = [...fs.readFileSync(file, 'utf-8').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((m) => m[1]); } catch { /* sem .env */ }
  return Object.fromEntries(Object.entries(env).filter(([k]) => !names.includes(k)));
}

/** Guarda a saída mesmo quando o programa termina com erro: é nela que está o motivo. */
const run = (file, args, { cwd, timeout = TEST_MS } = {}) => new Promise((resolve) => {
  execFile(file, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...cleanEnv(), CI: '1', FORCE_COLOR: '0' } }, (err, out, errOut) => resolve({ ok: !err, tempo: Boolean(err?.killed), saida: strip(`${out}\n${errOut}`) }));
});
/** O npm no Windows é um .cmd, que só abre por shell: chama o arquivo dele com o Node. */
export function npmCli() {
  const near = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), path.join(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  return near.find((f) => f && /npm-cli\.js$/.test(f) && fs.existsSync(f)) ?? null;
}

export async function checkTests({ cwd, exec = run, npm = npmCli() }) {
  let scripts;
  try { ({ scripts } = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf-8'))); } catch { return [item('info', 'Sem testes para rodar', 'Este projeto não tem package.json')]; }
  if (!scripts?.test || /no test specified/.test(scripts.test)) return [item('atencao', 'Este projeto não tem testes', 'Diga ao agente quais partes não podem quebrar e peça testes para elas')];
  if (!npm) return [item('atencao', 'Não achei o npm para rodar os testes')];
  const r = await exec(process.execPath, [npm, 'test'], { cwd });
  if (r.ok) return [item('ok', 'Todos os testes passaram', r.saida.match(/^Tests:\s+(.+)$/m)?.[1] ?? '')];
  if (r.tempo) return [item('erro', 'Os testes passaram de 4 minutos e foram interrompidos')];
  const failed = [...new Set([...r.saida.matchAll(/^\s*(?:●|✕|✗|not ok \d+ -?|FAIL) (.+)$/gm)].map((m) => m[1].trim()))].slice(0, 10);
  return [item('erro', 'Há testes falhando', failed.join('\n') || r.saida.trim().split('\n').slice(-5).join('\n'))];
}

export async function checkDependencies({ cwd, exec = run, npm = npmCli() }) {
  if (!npm || !fs.existsSync(path.join(cwd, 'package-lock.json'))) return [];
  const { saida } = await exec(process.execPath, [npm, 'audit', '--omit=dev', '--json'], { cwd, timeout: 60000 });
  let v;
  try { v = JSON.parse(saida.slice(saida.indexOf('{'), saida.lastIndexOf('}') + 1)).metadata.vulnerabilities; } catch { return [item('atencao', 'Não consegui verificar as dependências', 'Confira a internet')]; }
  if (v.total === 0) return [item('ok', 'Nenhuma falha conhecida nas dependências em uso')];
  return [item(v.high + v.critical ? 'erro' : 'atencao', `${v.total} ${v.total === 1 ? 'falha conhecida' : 'falhas conhecidas'} nas dependências`, `${v.critical} críticas e ${v.high} altas. Veja quais: jarvis check`)];
}

export async function checkSecrets({ cwd, exec = run }) {
  const { saida } = await exec(process.execPath, [path.join(JARVIS, 'src/cli.js'), 'check', '--sem-ia'], { cwd, timeout: 120000 });
  if (/Nenhum segredo ou chave exposta/.test(saida)) return [item('ok', 'Nenhuma senha ou chave no código')];
  const n = saida.match(/(\d+) segredos? ou chaves? expostas? encontrad/)?.[1];
  return [n ? item('erro', `${n} possíveis senhas ou chaves no código`, 'Veja onde: jarvis check') : item('atencao', 'Não consegui procurar senhas no código')];
}

/** Frases reais que falharam: as que hoje têm comando próprio contam como resolvidas. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export async function checkPhrases({ list = listFailures(), known } = {}) {
  known ??= (await import('./voice/local.js')).isKnown;
  const { chatRequest } = await import('./pc/chat.js');
  // "Não deu certo" é o resultado, não o entendimento: vale por uma semana
  const failed = list.filter((f) => /^(você|não deu certo)/.test(f.motivo) && Date.now() - f.em < WEEK_MS);
  const open = list.filter((f) => !/^(você|não deu certo)/.test(f.motivo) && !known(f.frase) && !chatRequest(f.frase));
  if (!open.length && !failed.length) return [item('ok', 'Nenhum pedido com problema')];
  return [
    ...(open.length ? [item('atencao', `${open.length} ${open.length === 1 ? 'frase que eu ainda não entendo' : 'frases que eu ainda não entendo'} sozinho`, open.slice(-12).map((f) => `“${f.frase}” (${f.motivo})`).join('\n'))] : []),
...failed.slice(-8).map((f) => item('atencao', f.motivo.startsWith('você') ? 'Você disse que este pedido não fez o certo' : 'Pedido que não deu certo', `“${f.frase}”${f.motivo.startsWith('você') ? '' : `\n${f.motivo.replace(/^não deu certo: /, '')}`}`)),
  ];
}

async function defaultHealth() {
  const [{ checkVoiceDependencies }, { neuralInstalled }, { hasCalendar, readEvents }, notion, { listApps }, { readPanelLink }, { listPhones }, { findInbox }] = await Promise.all([
    import('./voice/dependencies.js'), import('./voice/neural.js'), import('./pc/calendar-read.js'), import('./notion/client.js'), import('./pc/apps.js'), import('./painel/link.js'), import('./painel/phones.js'), import('./email/thunderbird.js')]);
  const { listOpened } = await import('./pc/opened.js');
  const windows = process.platform === 'win32';
  return {
    'Escuta': () => { const d = checkVoiceDependencies(); return d.whisper.ok && d.model.ok ? 'pronta' : ['Falta instalar', 'Rode: jarvis voz --setup']; },
    'Voz natural': () => (neuralInstalled() ? 'instalada' : ['Não está instalada', 'Rode: jarvis voz --voz-natural']),
    'Painel': async () => { const l = readPanelLink(); if (!l) return ['Está fechado', 'Sem ele não há lembretes nem celular. Rode: jarvis painel']; await fetch(`http://127.0.0.1:${l.port}/`, { signal: AbortSignal.timeout(3000) }); return 'aberto'; },
    'Agenda': async () => { if (!hasCalendar()) return ['Não está ligada', 'Diga: liga a minha agenda']; await readEvents(Date.now(), Date.now() + 864e5); return 'o Google respondeu'; },
    'Notion': async () => { if (!notion.hasNotion()) return ['Não está ligado', 'Diga: liga o meu Notion']; await notion.listTasks(); return 'respondeu'; },
    'E-mail': () => { const f = findInbox(); return f ? 'achei a caixa de entrada' : ['Não achei a caixa de entrada', 'Abra o Thunderbird']; },
    'Celular': () => { const n = listPhones().length; return n ? `${n} ${n === 1 ? 'conectado' : 'conectados'}` : ['Nenhum conectado', 'Rode: jarvis celular']; },
    'Configurações do Windows abertas pelo Jarvis hoje': () => { const l = listOpened().filter((o) => Date.now() - o.em < 864e5); return l.length ? l.slice(-5).map((o) => `${new Date(o.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ${o.tela.replace('ms-settings:', '') || 'início'} (${o.parte || 'jarvis'})`).join(', ') : 'nenhuma'; },
    ...(windows ? { 'Programas de conversa': async () => { const names = (await listApps()).map((a) => a.nome.toLowerCase()); const missing = ['whatsapp', 'discord'].filter((n) => !names.includes(n)); return missing.length ? [`Falta: ${missing.join(' e ')}`, ''] : 'WhatsApp e Discord instalados'; } } : {}),
  };
}
export async function checkHealth({ parts } = {}) {
  return Promise.all(Object.entries(parts ?? await defaultHealth()).map(async ([name, check]) => {
    try {
      const r = await check();
      return Array.isArray(r) ? item('atencao', `${name}: ${r[0].replace(/^./, (c) => c.toLowerCase())}`, r[1]) : item('ok', name, r);
    } catch (err) { return item('erro', `${name}: não funcionou`, strip(err.message).slice(0, 200)); }
  }));
}

/** @param {{ cwd: string, quick?: boolean }} opts @returns {Promise<{ grupos: { titulo: string, itens: object[] }[], resumo: string }>} */
export async function runAudit({ cwd, quick = false, checks = { checkHealth, checkPhrases, checkTests, checkDependencies, checkSecrets } }) {
  const own = path.resolve(cwd) === JARVIS;
  const plan = [
    ...(own ? [['Saúde do Jarvis', checks.checkHealth], ['Pedidos que falharam', checks.checkPhrases]] : []),
    ...(quick ? [] : [['Testes', checks.checkTests]]),
    ['Segurança', async (o) => (await Promise.all([checks.checkDependencies(o), checks.checkSecrets(o)])).flat()],
  ];
  const grupos = await Promise.all(plan.map(async ([titulo, check]) => {
    try { return { titulo, itens: (await check({ cwd })).sort((a, b) => ORDER[a.nivel] - ORDER[b.nivel]) }; } catch (err) { return { titulo, itens: [item('erro', 'Não consegui verificar', strip(err.message).slice(0, 200))] }; }
  }));
  const all = grupos.flatMap((g) => g.itens);
  const bad = all.filter((i) => i.nivel === 'erro');
  const warn = all.filter((i) => i.nivel === 'atencao');
  const part = (list, one, many) => (list.length ? `${list.length} ${list.length === 1 ? one : many}` : '');
  const resumo = [part(bad, 'problema', 'problemas'), part(warn, 'ponto de atenção', 'pontos de atenção')].filter(Boolean).join(' e ');
  return { grupos, resumo: resumo ? `${resumo}. ${[...bad, ...warn].slice(0, 3).map((i) => i.titulo).join('; ')}.` : `Tudo certo nas ${all.length} verificações.` };
}
