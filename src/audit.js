import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataPath } from './config/paths.js';
import { listFailures } from './voice/failures.js';
import { listCollisions } from './voice/collisions.js';
import { continuesTalk } from './voice/followup.js';
import { knownVulnerabilities, listPackages, SEVERITY_PT } from './audit/dependencies.js';
import { checkDjango, checkRepository } from './audit/repository.js';
import { KIND_LABEL, projectParts, projectPython } from './audit/stack.js';
import { testPart } from './audit/tests.js';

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
const run = (file, args, { cwd, timeout = TEST_MS, env = {} } = {}) => new Promise((resolve) => {
  execFile(file, args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...cleanEnv(), CI: '1', FORCE_COLOR: '0', ...env } }, (err, out, errOut) => resolve({ ok: !err, tempo: Boolean(err?.killed), falta: err?.code === 'ENOENT', saida: strip(`${out}\n${errOut}`) }));
});
/** O npm no Windows é um .cmd, que só abre por shell: chama o arquivo dele com o Node. */
export function npmCli() {
  const near = [process.env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), path.join(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
  return near.find((f) => f && /npm-cli\.js$/.test(f) && fs.existsSync(f)) ?? null;
}

/** Em projeto com mais de uma parte, diz de qual se fala. */
const label = (items, part, parts) => (parts.length < 2 ? items : items.map((i) => ({ ...i, titulo: `${i.titulo} (${part.rel || KIND_LABEL[part.kind]})` })));
const UNKNOWN = 'Não reconheci a linguagem deste projeto';

/**
 * Quantos testes ao mesmo tempo: sem limite, o Jest usa quase todos os núcleos e, com
 * o computador ocupado, testes bons estouram o prazo. Nunca roda menos testes, só menos por vez.
 */
export const testWorkers = ({ cpus = os.cpus().length, freeGb = os.freemem() / 1024 ** 3 } = {}) => Math.max(1, Math.min(cpus, Math.max(2, Math.min(4, Math.floor(cpus / 3), Math.floor(freeGb / 0.75)))));
/** Só para um comando simples do Jest que não diga ele mesmo quantos usar. */
const limitFor = (script, workers) => (/(?:^|[\s/])jest(?:\.js)?(?=\s|$)/.test(script) && !/[;&|]|--maxWorkers|\s-w[\s=]|--runInBand|\s-i(?:\s|$)/.test(script) ? ['--', `--maxWorkers=${workers}`] : []);

async function nodeTests({ cwd, exec, npm }) {
  let scripts;
  try { ({ scripts } = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf-8'))); } catch { return [item('erro', 'O package.json não abre', 'Ele está com erro de escrita')]; }
  if (!scripts?.test || /no test specified/.test(scripts.test)) return [item('atencao', 'Este projeto não tem testes', 'Diga ao agente quais partes não podem quebrar e peça testes para elas')];
  if (!npm) return [item('atencao', 'Não achei o npm para rodar os testes')];
  const r = await exec(process.execPath, [npm, 'test', ...limitFor(scripts.test, testWorkers())], { cwd });
  if (r.ok) return [item('ok', 'Todos os testes passaram', r.saida.match(/^\s*Tests:?\s+(.+)$/m)?.[1] ?? '')];
  if (r.tempo) return [item('erro', 'Os testes passaram de 4 minutos e foram interrompidos', 'Se o comando de teste fica esperando mudanças (modo watch), use um que termine')];
  if (!fs.existsSync(path.join(cwd, 'node_modules')) && /not recognized|não é reconhecido|not found|Cannot find (module|package)/i.test(r.saida)) return [item('atencao', 'Os testes não rodaram: faltam as dependências', 'Na pasta do projeto: npm ci')];
  const failed = [...new Set([...r.saida.matchAll(/^\s*(?:●|✕|✗|×|not ok \d+ -?|FAIL) (.+)$/gm)].map((m) => m[1].trim()))].slice(0, 10);
  return [item('erro', 'Há testes falhando', failed.join('\n') || r.saida.trim().split('\n').slice(-5).join('\n'))];
}

export async function checkTests({ cwd, exec = run, npm = npmCli(), parts = projectParts(cwd) }) {
  if (!parts.length) return [item('atencao', UNKNOWN, 'Sem isso, não sei como testar')];
  const out = [];
  // Uma parte por vez: duas suítes juntas brigariam pela máquina e pelo mesmo banco
  for (const part of parts) out.push(...label(part.kind === 'node' ? await nodeTests({ cwd: part.dir, exec, npm }) : await testPart(part, { root: cwd, exec, item }), part, parts));
  return out;
}

const RANK = { critical: 3, high: 2, moderate: 1, low: 0 };
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cannot = (why) => [item('atencao', 'Não consegui verificar as dependências', why)];

async function nodeDependencies({ cwd, exec, npm }) {
  if (!npm) return cannot('Não achei o npm');
  if (!fs.existsSync(path.join(cwd, 'package-lock.json'))) return fs.existsSync(path.join(cwd, 'yarn.lock')) || fs.existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? cannot('O projeto usa yarn ou pnpm. Na pasta dele: yarn audit ou pnpm audit') : cannot('Falta o package-lock.json, que diz as versões exatas. Na pasta do projeto: npm install');
  const { saida } = await exec(process.execPath, [npm, 'audit', '--omit=dev', '--json'], { cwd, timeout: 60000 });
  let v; let all;
  try { const json = JSON.parse(saida.slice(saida.indexOf('{'), saida.lastIndexOf('}') + 1)); v = json.metadata.vulnerabilities; all = Object.values(json.vulnerabilities ?? {}); } catch { return cannot('Confira a internet'); }
  if (v.total === 0) return [item('ok', 'Nenhuma falha conhecida nas dependências em uso')];
  // Primeiro as que a pessoa instalou: as outras vêm de carona nelas
  const roots = all.sort((a, b) => Number(b.isDirect) - Number(a.isDirect) || (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0));
  const fix = (f) => (f === true ? 'npm audit fix resolve' : f ? `${f.isSemVerMajor ? 'só com versão que pode quebrar algo: ' : 'atualize: '}${f.name}@${f.version}` : 'ainda sem correção');
  const lines = roots.slice(0, 6).map((p) => `${p.name} (${SEVERITY_PT[p.severity] ?? p.severity}): ${fix(p.fixAvailable)}`);
  return [item(v.high + v.critical ? 'erro' : 'atencao', `${count(v.total, 'falha conhecida', 'falhas conhecidas')} nas dependências`, [`${count(v.critical, 'crítica', 'críticas')}, ${count(v.high, 'alta', 'altas')}, ${count(v.moderate, 'média', 'médias')}`, ...lines, ...(roots.length > 6 ? [`e mais ${roots.length - 6}`] : [])].join('\n'))];
}

async function otherDependencies(part, root, get) {
  if (part.kind === 'site') return [];
  const listed = listPackages(part, root);
  if (!listed.ecosystem) return [item('info', 'Dependências não verificadas', `Ainda não sei conferir ${KIND_LABEL[part.kind]}`)];
  if (!listed.packages.length) return listed.missing ? [item('atencao', 'Não há lista de dependências', 'Sem ela ninguém sabe o que instalar. No ambiente do projeto: pip freeze > requirements.txt')] : listed.loose ? cannot('As versões não estão fixas e não há ambiente instalado. Fixe com ==, por exemplo: django==5.2.1') : [item('ok', 'Sem dependências externas')];
  let bad;
  try { bad = await knownVulnerabilities(listed, { get }); } catch (err) { return cannot(/fetch failed|timeout/i.test(err.message) ? 'Confira a internet' : err.message); }
  const loose = listed.loose ? [item('info', `${count(listed.loose, 'dependência', 'dependências')} sem versão fixa, que não conferi`, 'Fixe com == no requirements.txt')] : [];
  if (!bad.length) return [item('ok', `Nenhuma falha conhecida em ${count(listed.packages.length, 'dependência', 'dependências')}`), ...loose];
  const total = bad.reduce((n, b) => n + b.total, 0);
  const lines = bad.slice(0, 6).map((b) => `${b.name} ${b.version}${b.severity ? ` (${SEVERITY_PT[b.severity]})` : ''}: ${count(b.total, 'falha', 'falhas')}, ${b.fixed ? `corrigido na ${b.fixed}` : 'ainda sem correção'}`);
  return [item(bad.some((b) => /^(CRITICAL|HIGH)$/.test(b.severity)) ? 'erro' : 'atencao', `${count(total, 'falha conhecida', 'falhas conhecidas')} em ${count(bad.length, 'dependência', 'dependências')}`, [...lines, ...(bad.length > 6 ? [`e mais ${bad.length - 6}`] : [])].join('\n')), ...loose];
}

export async function checkDependencies({ cwd, exec = run, npm = npmCli(), get, parts = projectParts(cwd) }) {
  return (await Promise.all(parts.map(async (part) => label(part.kind === 'node' ? await nodeDependencies({ cwd: part.dir, exec, npm }) : await otherDependencies(part, cwd, get), part, parts)))).flat();
}

/** Git, arquivos que não deviam estar lá e, no Django, a configuração. */
export async function checkProject({ cwd, exec = run, parts = projectParts(cwd) }) {
  const django = parts.filter((p) => p.kind === 'django');
  const [repo, ...rest] = await Promise.all([checkRepository({ cwd, exec, item }), ...django.map((p) => checkDjango({ dir: p.dir, python: projectPython(p.dir, cwd), exec, item }))]);
  return [...repo, ...rest.flat()];
}

export async function checkSecrets({ cwd, exec = run }) {
  const { saida } = await exec(process.execPath, [path.join(JARVIS, 'src/cli.js'), 'check', '--sem-ia', '--so-segredos', '--no-sync'], { cwd, timeout: 120000 });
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
  const open = list.filter((f) => !/^(você|não deu certo)/.test(f.motivo) && !continuesTalk(f.frase) && !known(f.frase) && !chatRequest(f.frase));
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
/** Só informa: disputar é comum, e quase sempre vence a regra certa. */
export const checkCollisions = async ({ list = listCollisions() } = {}) => [list.length
  ? item('ok', `${list.length} ${list.length === 1 ? 'disputa' : 'disputas'} entre regras, para conferir`, list.slice(0, 12).map((c) => `${c.venceu} venceu ${c.tambem.join(', ')} (${c.vezes}x)${c.frase ? `: “${c.frase}”` : ''}`).join('\n'))
  : item('ok', 'Nenhuma frase disputada por duas regras')];

export async function runAudit({ cwd, quick = false, checks = { checkHealth, checkPhrases, checkCollisions, checkTests, checkDependencies, checkSecrets, checkProject } }) {
  const own = path.resolve(cwd) === JARVIS;
  const plan = [
    ...(own ? [['Saúde do Jarvis', checks.checkHealth], ['Pedidos que falharam', checks.checkPhrases], ...(checks.checkCollisions ? [['Regras em disputa', checks.checkCollisions]] : [])] : []),
    ...(quick ? [] : [['Testes', checks.checkTests]]),
    ['Segurança', async (o) => (await Promise.all([checks.checkDependencies(o), checks.checkSecrets(o)])).flat()],
    ...(checks.checkProject ? [['Projeto', checks.checkProject]] : []),
  ];
  const grupos = await Promise.all(plan.map(async ([titulo, check]) => {
    try { return { titulo, itens: (await check({ cwd })).sort((a, b) => ORDER[a.nivel] - ORDER[b.nivel]) }; } catch (err) { return { titulo, itens: [item('erro', 'Não consegui verificar', strip(err.message).slice(0, 200))] }; }
  }));
  const all = grupos.flatMap((g) => g.itens);
  const bad = all.filter((i) => i.nivel === 'erro');
  const warn = all.filter((i) => i.nivel === 'atencao');
  const part = (list, one, many) => (list.length ? `${list.length} ${list.length === 1 ? one : many}` : '');
  const resumo = [part(bad, 'problema', 'problemas'), part(warn, 'ponto de atenção', 'pontos de atenção')].filter(Boolean).join(' e ');
  const only = all.filter((i) => i.nivel === 'info');
  const good = all.length - only.length;
  // O que não foi verificado não conta como certo
  return { grupos, resumo: resumo ? `${resumo}. ${[...bad, ...warn].slice(0, 3).map((i) => i.titulo).join('; ')}.` : `Tudo certo ${good === 1 ? 'na única verificação' : `nas ${good} verificações`}${only.length ? `. Saiba também: ${only.slice(0, 2).map((i) => i.titulo).join('; ')}` : ''}.` };
}
