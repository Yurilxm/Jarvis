import { listIssues, getIssue, checkProjectAccess, escapeJql } from './client.js';
import { adfToText } from './adf.js';
import { getJiraConfig } from '../config/jira.js';
import { getProjectConfig } from '../config/project.js';
import fs from 'node:fs';
import path from 'node:path';
import { copyToClipboard } from '../transcribe/clipboard.js';
import {
  printBox,
  info,
  success,
  error,
  dim,
  blank,
  spinner,
  chalk,
  muted,
} from '../ui.js';

const EXPORTS_DIR_NAME = 'jira-exports';

function requireConfig() {
  getJiraConfig();
}

function requireProjectConfig() {
  const projectKey = getProjectConfig('jira.projectKey');
  const projectId = getProjectConfig('jira.projectId');

  if (!projectKey || !projectId) {
    error('Integracao com Jira nao configurada.');
    dim('Execute jarvis config para configurar o Jira.');
    process.exit(1);
  }
  return { projectKey, projectId };
}

async function listByJql(jql, label, projectKey) {
  const spin = spinner('Buscando ' + label + '...');
  spin.start();

  try {
    const data = await listIssues(projectKey, jql);
    if (!data.issues?.length) await checkProjectAccess(projectKey);
    spin.succeed((data.issues?.length || 0) + ' issues encontradas');

    if (!data.issues || data.issues.length === 0) {
      info('Nenhuma issue ' + label + '.');
      return;
    }

    blank();
    for (const issue of data.issues) {
      const key = issue.key;
      const summary = issue.fields.summary;
      const status = issue.fields.status.name;
      const priority = issue.fields.priority?.name || '-';
      const type = issue.fields.issuetype.name;
      const assignee = issue.fields.assignee?.displayName || 'Nao atribuido';

      const isInProgress = status === 'In Progress' || status === 'Em andamento';
      const statusColor = isInProgress ? chalk.yellow : muted;

      console.log('  ' + chalk.green(key) + '  ' + chalk.bold(summary));
      console.log(muted('     ' + type + ' \u00b7 ' + statusColor(status) + ' \u00b7 Prioridade: ' + priority + ' \u00b7 ' + assignee));
      console.log('');
    }
  } catch (err) {
    spin.fail('Erro ao buscar issues');
    error(err.message);
    process.exitCode = 1;
  }
}

export async function jiraListMine(filter = 'active') {
  const { projectKey } = requireProjectConfig();
  requireConfig();

  let jql = 'project=' + projectKey + ' AND assignee = currentUser()';
  if (filter === 'done') {
    jql += ' AND status in (Done,Conclu\u00eddo)';
  } else if (filter !== 'all') {
    jql += ' AND status not in (Done,Closed,Cancelled,Conclu\u00eddo)';
  }
  jql += ' ORDER BY updated DESC';

  return listByJql(jql, 'minhas issues (' + filter + ')', projectKey);
}

export async function jiraListOf(who, filter = 'active') {
  const { projectKey } = requireProjectConfig();
  requireConfig();

  if (!who || !String(who).trim()) {
    error('Informe o nome ou @username da pessoa.');
    dim('  Ex: jarvis jira list of "Yuri Lima"');
    return;
  }

  const clean = String(who).replace(/^@/, '').trim();
  let jql = 'project=' + projectKey + ' AND assignee = "' + escapeJql(clean) + '"';
  if (filter === 'done') {
    jql += ' AND status in (Done,Conclu\u00eddo)';
  } else if (filter !== 'all') {
    jql += ' AND status not in (Done,Closed,Cancelled,Conclu\u00eddo)';
  }
  jql += ' ORDER BY updated DESC';

  return listByJql(jql, 'issues de ' + clean + ' (' + filter + ')', projectKey);
}

export async function jiraResumo(who = 'me') {
  const { projectKey } = requireProjectConfig();
  requireConfig();

  const isMe = !who || who === 'me';
  const clean = isMe ? null : String(who).replace(/^@/, '').trim();

  const jql = clean
    ? 'project=' + projectKey + ' AND assignee = "' + escapeJql(clean) + '" ORDER BY updated DESC'
    : 'project=' + projectKey + ' AND assignee = currentUser() ORDER BY updated DESC';

  const spin = spinner('Buscando tasks...');
  spin.start();

  try {
    const data = await listIssues(projectKey, jql);
    if (!data.issues?.length) await checkProjectAccess(projectKey);
    spin.succeed((data.issues?.length || 0) + ' issues encontradas');

    if (!data.issues || data.issues.length === 0) {
      info('Nenhuma issue.');
      return;
    }

    const byStatus = new Map();
    let lastUpdated = null;

    for (const issue of data.issues) {
      const st = issue.fields.status.name;
      byStatus.set(st, (byStatus.get(st) || 0) + 1);

      const upd = issue.fields.updated;
      if (!lastUpdated || upd > lastUpdated.date) {
        lastUpdated = { date: upd, key: issue.key };
      }
    }

    const entries = Array.from(byStatus.entries()).sort((a, b) => b[1] - a[1]);
    const whoLabel = clean || 'Voce';

    const lines = [chalk.bold(whoLabel) + ' \u2014 ' + data.issues.length + ' tasks no projeto ' + projectKey];
    for (let i = 0; i < entries.length; i++) {
      const pair = entries[i];
      const prefix = i === entries.length - 1 ? '\u2514\u2500\u2500' : '\u251c\u2500\u2500';
      lines.push(prefix + ' ' + pair[0] + ': ' + pair[1]);
    }

    if (lastUpdated) {
      const dt = new Date(lastUpdated.date).toLocaleDateString('pt-BR');
      lines.push('');
      lines.push(muted('Ultima atualizacao:') + ' ' + chalk.green(lastUpdated.key) + ' (' + dt + ')');
    }

    blank();
    printBox(lines.join('\n'), { title: 'resumo ' + whoLabel, borderColor: 'cyan' });
    blank();
  } catch (err) {
    spin.fail('Erro ao buscar issues');
    error(err.message);
    process.exitCode = 1;
  }
}

function cleanupOldExports(dir, maxAgeDays = 30) {
  try {
    if (!dir || !fs.existsSync(dir)) return;
    const now = Date.now();
    const maxMs = maxAgeDays * 24 * 60 * 60 * 1000;
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith('jarvis-export-') || !f.endsWith('.md')) continue;
      const full = path.join(dir, f);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > maxMs) fs.unlinkSync(full);
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

export async function jiraExport(who = 'me', opts = {}) {
  const { projectKey } = requireProjectConfig();
  requireConfig();

  const isMe = !who || who === 'me';
  const clean = isMe ? null : String(who).replace(/^@/, '').trim();
  const whoLabel = clean || 'Voce';

  const jql = clean
    ? 'project=' + projectKey + ' AND assignee = "' + escapeJql(clean) + '" ORDER BY updated DESC'
    : 'project=' + projectKey + ' AND assignee = currentUser() ORDER BY updated DESC';

  const spin = spinner('Buscando tasks...');
  spin.start();

  let issues;
  try {
    const data = await listIssues(projectKey, jql);
    issues = data.issues || [];
    if (issues.length === 0) await checkProjectAccess(projectKey);
    spin.succeed(issues.length + ' tasks encontradas');
  } catch (err) {
    spin.fail('Erro ao buscar tasks');
    error(err.message);
    process.exitCode = 1;
    return;
  }

  if (issues.length === 0) {
    info('Nenhuma task pra exportar.');
    return;
  }

  const progress = spinner('Carregando detalhes 0/' + issues.length + '...');
  progress.start();

  const details = [];
  for (let i = 0; i < issues.length; i++) {
    try {
      const full = await getIssue(issues[i].key);
      details.push(full);
    } catch {
      details.push(issues[i]);
    }
    progress.text = 'Carregando detalhes ' + (i + 1) + '/' + issues.length + '...';
  }
  progress.succeed('Detalhes carregados');

  const lines = [];
  lines.push('# Tarefas de ' + whoLabel);
  lines.push('');
  lines.push('- **Projeto:** ' + projectKey);
  lines.push('- **Total:** ' + details.length + ' tarefa' + (details.length > 1 ? 's' : ''));
  lines.push('- **Gerado em:** ' + new Date().toLocaleString('pt-BR'));
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const issue of details) {
    const f = issue.fields || {};
    lines.push('## ' + issue.key + ' \u2014 ' + (f.summary || '(sem t\u00edtulo)'));
    lines.push('');
    lines.push('- **Status:** ' + (f.status?.name || '-'));
    lines.push('- **Tipo:** ' + (f.issuetype?.name || '-'));
    lines.push('- **Prioridade:** ' + (f.priority?.name || '-'));
    lines.push('- **Respons\u00e1vel:** ' + (f.assignee?.displayName || 'N\u00e3o atribu\u00eddo'));
    lines.push('- **Rep\u00f3rter:** ' + (f.reporter?.displayName || '-'));
    if (f.created) lines.push('- **Criado em:** ' + new Date(f.created).toLocaleString('pt-BR'));
    if (f.updated) lines.push('- **Atualizado em:** ' + new Date(f.updated).toLocaleString('pt-BR'));
    lines.push('');

    let descText = '';
    if (f.description) {
      if (typeof f.description === 'string') descText = f.description;
      else if (f.description.content) descText = adfToText(f.description);
    }

    if (descText) {
      lines.push('### Descri\u00e7\u00e3o');
      lines.push('');
      lines.push(descText);
      lines.push('');
    } else {
      lines.push('_(sem descri\u00e7\u00e3o)_');
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  }

  const slug = (whoLabel || 'export')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const date = new Date().toISOString().slice(0, 10);
  const fileName = 'jarvis-export-' + slug + '-' + date + '.md';

  const outPath = opts.out ? path.resolve(opts.out) : path.resolve(EXPORTS_DIR_NAME, fileName);
  const content = lines.join('\n');
  const kb = (content.length / 1024).toFixed(1);

  if (opts.out) {
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, content, 'utf-8');
      success('Exportado: ' + outPath);
      dim('  ' + details.length + ' tarefas \u00b7 ' + kb + ' KB');
    } catch (err) {
      error('Falha ao escrever arquivo: ' + err.message);
    }
    return;
  }

  const { select } = await import('@inquirer/prompts');
  const choice = await select({
    message: 'O que deseja fazer com o resultado?',
    choices: [
      { name: 'Salvar em ' + EXPORTS_DIR_NAME + '/ e copiar pra area de transferencia', value: 'both' },
      { name: 'Salvar em ' + EXPORTS_DIR_NAME + '/ apenas', value: 'save' },
      { name: 'Copiar pra area de transferencia apenas', value: 'clip' },
    ],
  });

  if (choice === 'clip') {
    try {
      await copyToClipboard(content);
      success('Copiado pra area de transferencia (' + details.length + ' tarefas, ' + kb + ' KB).');
      dim('  Cole em qualquer IA pra gerar resumo do seu trabalho.');
    } catch (err) {
      error('Falha ao copiar: ' + err.message);
      dim('  Tente salvar em arquivo.');
    }
    return;
  }

  try {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, 'utf-8');
    success('Exportado: ' + outPath);
    dim('  ' + details.length + ' tarefas \u00b7 ' + kb + ' KB');
    cleanupOldExports(path.dirname(outPath), 30);
  } catch (err) {
    error('Falha ao escrever arquivo: ' + err.message);
    return;
  }

  if (choice === 'both') {
    try {
      await copyToClipboard(content);
      success('Tambem copiado pra area de transferencia.');
    } catch (err) {
      dim('  (Nao foi possivel copiar: ' + err.message + ')');
    }
  }

  dim('  Cole o conteudo em qualquer IA pra gerar resumo do seu trabalho.');
}
