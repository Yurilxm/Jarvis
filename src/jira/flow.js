import { listIssues, getIssue, getTransitions, transitionIssue, createIssue, getAssignableUsers, updateIssue, deleteIssue, checkProjectAccess } from './client.js';
import { getJiraConfig, getJiraBaseUrl, getJiraAuthHeader } from '../config/jira.js';
import { getProjectConfig } from '../config/project.js';
import { confirm, input, select } from '@inquirer/prompts';
import { git, assertBranchName } from '../git/run.js';
import { askAI } from '../ai/client.js';
import {
  printBanner,
  printBox,
  info,
  success,
  warn,
  error,
  dim,
  blank,
  section,
  spinner,
  chalk,
  accent,
  muted,
} from '../ui.js';
import { adfToText } from './adf.js';
import { readClipboard } from '../transcribe/clipboard.js';

// Cache em memória para lista de assignees (vive apenas durante a sessão)
let assigneeCache = null;
let assigneeCacheProject = null;

function requireConfig() {
  getJiraConfig();
}

function requireProjectConfig() {
  const projectKey = getProjectConfig('jira.projectKey');
  const projectId = getProjectConfig('jira.projectId');

  if (!projectKey || !projectId) {
    error('Integração com Jira não configurada.');
    dim('Execute jarvis config para configurar o Jira (projeto ou global).');
    dim('Você também pode rodar: jarvis config credentials');
    process.exit(1);
  }

  return { projectKey, projectId };
}

async function getAssignees(projectKey) {
  if (assigneeCache && assigneeCacheProject === projectKey) {
    return assigneeCache;
  }
  const data = await getAssignableUsers(projectKey);
  assigneeCache = data;
  assigneeCacheProject = projectKey;
  return data;
}

// ─── list ─────────────────────────────────────────────────

export async function jiraList(filter = 'active') {
  const { projectKey } = requireProjectConfig();
  requireConfig();

  let jql = `project=${projectKey} ORDER BY updated DESC`;
  let label = '';

  if (filter === 'done') {
    jql = `project=${projectKey} AND status in (Done,Concluído) ORDER BY updated DESC`;
    label = 'concluídas';
  } else if (filter === 'all') {
    jql = `project=${projectKey} ORDER BY updated DESC`;
    label = 'todas';
  } else {
    jql = `project=${projectKey} AND status not in (Done,Closed,Cancelled,Concluído) ORDER BY updated DESC`;
    label = 'ativas';
  }

  const spin = spinner(`Buscando issues ${label}...`);
  spin.start();

  try {
    const data = await listIssues(projectKey, jql);
    if (!data.issues?.length) await checkProjectAccess(projectKey);
    spin.succeed(`${data.issues?.length || 0} issues ${label} encontradas`);

    if (!data.issues || data.issues.length === 0) {
      info(`Nenhuma issue ${label}.`);
      return;
    }

    blank();
    for (const issue of data.issues) {
      const key = issue.key;
      const summary = issue.fields.summary;
      const status = issue.fields.status.name;
      const priority = issue.fields.priority?.name || '-';
      const type = issue.fields.issuetype.name;
      const assignee = issue.fields.assignee?.displayName || 'Não atribuído';

      const isInProgress = status === 'In Progress' || status === 'Em andamento';
      const statusColor = isInProgress ? chalk.yellow : muted;

      console.log(`  ${chalk.green(key)}  ${chalk.bold(summary)}`);
      console.log(muted(`     ${type} · ${statusColor(status)} · Prioridade: ${priority} · ${assignee}`));
      console.log('');
    }
  } catch (err) {
    spin.fail('Erro ao buscar issues');
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── view ─────────────────────────────────────────────────

export async function jiraView(issueKey) {
  requireConfig();

  const spin = spinner(`Buscando ${issueKey}...`);
  spin.start();

  try {
    const issue = await getIssue(issueKey);
    spin.succeed(issueKey);

    const { fields } = issue;

    let descText = '';
    if (fields.description) {
      if (typeof fields.description === 'string') {
        descText = fields.description;
      } else if (fields.description.content) {
        descText = adfToText(fields.description);
      }
    }

    const info = [
      `${chalk.bold('Título')}      ${fields.summary}`,
      `${chalk.bold('Status')}      ${fields.status.name}`,
      `${chalk.bold('Prioridade')}  ${fields.priority?.name || '-'}`,
      `${chalk.bold('Tipo')}        ${fields.issuetype.name}`,
      `${chalk.bold('Responsável')} ${fields.assignee?.displayName || 'Não atribuído'}`,
      `${chalk.bold('Repórter')}    ${fields.reporter?.displayName || '-'}`,
      `${chalk.bold('Criado em')}   ${new Date(fields.created).toLocaleString('pt-BR')}`,
      `${chalk.bold('Atualizado')}  ${new Date(fields.updated).toLocaleString('pt-BR')}`,
    ];

    info.push('');
    info.push(`${chalk.bold('Descrição')}`);
    if (descText) {
      info.push(muted(descText));
    } else {
      info.push(muted('Nenhuma descrição.'));
    }

    blank();
    printBox(info.join('\n'), { title: `${issueKey} · ${fields.issuetype.name}` });

    blank();
  } catch (err) {
    spin.fail('Erro ao buscar issue');
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── status ───────────────────────────────────────────────

export async function jiraStatus(issueKey) {
  requireConfig();

  const spin = spinner('Buscando transições...');
  spin.start();

  try {
    const issue = await getIssue(issueKey);
    const transitions = await getTransitions(issueKey);
    spin.succeed();

    blank();
    printBox(
      `${chalk.bold(issueKey)} — ${chalk.bold(issue.fields.summary)}\n${muted('Status atual:')} ${chalk.yellow(issue.fields.status.name)}`,
      { title: 'status' }
    );

    if (transitions.transitions && transitions.transitions.length > 0) {
      section('Transições disponíveis');
      for (const t of transitions.transitions) {
        console.log(`  ${chalk.green(t.id)}  ${t.name} → ${t.to.name}`);
      }
      blank();
    } else {
      dim('Nenhuma transição disponível.');
    }
  } catch (err) {
    spin.fail('Erro');
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── move ─────────────────────────────────────────────────

export async function jiraMove(issueKey) {
  requireConfig();

  try {
    const issue = await getIssue(issueKey);
    const transitions = await getTransitions(issueKey);

    if (!transitions.transitions || transitions.transitions.length === 0) {
      info('Nenhuma transição disponível.');
      return;
    }

    blank();
    printBox(
      `${chalk.bold(issueKey)} — ${issue.fields.summary}\n${muted('Status atual:')} ${chalk.yellow(issue.fields.status.name)}`,
      { title: 'mover issue' }
    );

    section('Para onde deseja mover?');

    const choice = await select({
      message: 'Selecione o destino:',
      choices: transitions.transitions.map(t => ({
        name: `${t.name} → ${chalk.green(t.to.name)}`,
        value: t.id,
      })),
    });

    const spin = spinner('Movendo...');
    spin.start();
    await transitionIssue(issueKey, choice);
    spin.succeed(`${issueKey} movida com sucesso!`);

    const chosenTransition = transitions.transitions.find(t => t.id === choice);
    if (chosenTransition && chosenTransition.to.name.toLowerCase().includes('andamento')) {
      const shouldBranch = await confirm({
        message: `Criar branch feature/${issueKey}-descricao?`,
        default: false,
      });

      if (shouldBranch) {
        const branchSuffix = await input({
          message: 'Descrição curta para a branch:',
          default: issueKey.toLowerCase(),
          validate: (v) => v.trim().length > 0 ? true : 'Informe uma descrição.',
        });

        const branchName = `feature/${issueKey}-${branchSuffix.replace(/\s+/g, '-').toLowerCase()}`;

        try {
          git(['checkout', '-b', assertBranchName(branchName)], { stdio: 'inherit' });
          success(`Branch '${branchName}' criada!`);
        } catch (err) {
          error(`Erro ao criar branch: ${err.message}`);
        }
      }
    }
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── create ────────────────────────────────────────────────

/**
 * Trunca descricao pra preview no terminal. Markdown multilinha quebra o
 * boxen; mostra as primeiras N linhas e sinaliza o resto.
 */
function truncateForPreview(text, maxLines = 6, maxLineLen = 120) {
  if (!text) return '';
  const lines = String(text).split('\n');
  const preview = lines.slice(0, maxLines).map((l) =>
    l.length > maxLineLen ? l.slice(0, maxLineLen) + '...' : l
  );
  if (lines.length > maxLines) {
    preview.push('... (' + (lines.length - maxLines) + ' linhas ocultas; no Jira fica completo)');
  }
  return preview.join('\n');
}

export async function jiraCreate() {
  const { projectKey, projectId } = requireProjectConfig();
  requireConfig();

  printBanner();
  info('Criar nova task no Jira');

  const useAIForTitle = await confirm({
    message: 'Usar IA para sugerir título e descrição?',
    default: false,
  });

  let summary = '';
  let description = '';
  let idea = '';

  if (useAIForTitle) {
    idea = await input({
      message: 'Descreva a ideia da task em poucas palavras:',
      validate: (v) => v.trim().length > 0 ? true : 'Descreva a ideia.',
    });
  }

  async function generateWithAI() {
    if (!idea) return false;
    const aiSpin = spinner('Gerando título e descrição com IA...');
    aiSpin.start();
    try {
      const prompt = `Você é um assistente de projeto. Com base na ideia abaixo, gere um título curto (máx 100 caracteres) e uma descrição detalhada (2-3 frases) para uma task do Jira.

Ideia: ${idea}

Formato da resposta:
TÍTULO: <título aqui>
DESCRIÇÃO: <descrição aqui>`;

      const response = await askAI(prompt);
      const titleMatch = response.match(/TÍTULO:\s*(.+)/);
      const descMatch = response.match(/DESCRIÇÃO:\s*([\s\S]+)/);

      summary = titleMatch ? titleMatch[1].trim() : idea;
      description = descMatch ? descMatch[1].trim() : '';

      aiSpin.succeed('Sugestão gerada pela IA');
      return true;
    } catch {
      aiSpin.fail('IA indisponível. Você pode digitar manualmente.');
      return false;
    }
  }

  if (useAIForTitle) {
    await generateWithAI();
  }

  while (true) {
    const previewDesc = truncateForPreview(description);
    printBox(
      `${chalk.bold('Título')}      ${summary || muted('não definido')}\n` +
      `${chalk.bold('Descrição')}  ${previewDesc || muted('não definida')}`,
      { title: 'revisar task' }
    );

    const action = await select({
      message: 'O que deseja fazer?',
      choices: [
        { name: 'Aprovar e continuar', value: 'approve' },
        { name: 'Editar título', value: 'edit-title' },
        { name: 'Editar descrição', value: 'edit-description' },
        ...(idea ? [{ name: 'Gerar novamente com IA', value: 'regenerate' }] : []),
        { name: 'Cancelar', value: 'cancel' },
      ],
    });

    if (action === 'approve') break;

    if (action === 'edit-title') {
      summary = await input({
        message: 'Título da task:',
        default: summary,
        validate: (v) => v.trim().length > 0 ? true : 'Título é obrigatório.',
      });
    }

    if (action === 'edit-description') {
      const mode = await select({
        message: 'Como editar a descrição?',
        choices: [
          { name: 'Colar da área de transferência', value: 'clipboard' },
          { name: 'Editar no editor externo (Notepad)', value: 'editor' },
          { name: 'Digitar em uma linha (simples)', value: 'inline' },
        ],
      });

      if (mode === 'clipboard') {
        try {
          const text = await readClipboard();
          const trimmed = String(text || '').trim();
          if (!trimmed) {
            warn('Área de transferência vazia. Descrição mantida.');
          } else {
            description = trimmed;
            const nLines = description.split('\n').length;
            success(`Descrição colada (${description.length} chars, ${nLines} linha${nLines > 1 ? 's' : ''}).`);
          }
        } catch (err) {
          error('Falha ao ler a área de transferência: ' + err.message);
          dim('  Verifique se o pacote clipboardy está instalado.');
        }
      } else if (mode === 'editor') {
        try {
          const { editor } = await import('@inquirer/prompts');
          description = await editor({
            message: 'Descrição (salve e feche o editor):',
            default: description,
            postfix: '.md',
          });
        } catch (err) {
          error('Falha no editor externo: ' + err.message);
          dim('  Fallback: use "Colar da área de transferência".');
        }
      } else {
        description = await input({
          message: 'Descrição:',
          default: description,
        });
      }
    }

    if (action === 'regenerate') {
      await generateWithAI();
    }

    if (action === 'cancel') {
      info('Criação de task cancelada.');
      return;
    }
  }

  const assignToMe = await confirm({
    message: 'Atribuir a você?',
    default: true,
  });

  let assigneeId = null;
  if (assignToMe) {
    try {
      const meResp = await fetch(`${getJiraBaseUrl()}/rest/api/3/myself`, {
        headers: { 'Authorization': getJiraAuthHeader(), 'Accept': 'application/json' }
      });
      const meData = await meResp.json();
      assigneeId = meData.accountId;
    } catch {
      // fallback: não atribuir
    }
  } else {
    const spinUsers = spinner('Buscando usuários do projeto...');
    spinUsers.start();
    try {
      const users = await getAssignees(projectKey);
      spinUsers.succeed(`${users.length} usuários encontrados`);

      const choices = users
        .filter(u => u.active)
        .map(u => ({ name: u.displayName, value: u.accountId }));
      choices.push({ name: 'Não atribuir', value: null });

      const assignChoice = await select({
        message: 'Atribuir para:',
        choices,
      });
      assigneeId = assignChoice;
    } catch {
      spinUsers.fail('Não foi possível buscar usuários');
    }
  }

  // Status desejado (ANTES do confirm final)
  let desiredStatus = null;
  try {
    const statusesResp = await fetch(
      `${getJiraBaseUrl()}/rest/api/3/project/${projectId}/statuses`,
      { headers: { 'Authorization': getJiraAuthHeader(), 'Accept': 'application/json' } }
    );
    if (statusesResp.ok) {
      const statusesData = await statusesResp.json();
      const seen = new Set();
      const available = [];
      for (const tipo of statusesData) {
        for (const s of tipo.statuses || []) {
          if (!seen.has(s.id)) {
            seen.add(s.id);
            available.push({ id: s.id, name: s.name });
          }
        }
      }
      if (available.length > 1) {
        const escolha = await select({
          message: 'Status desejado (aplicado após criar):',
          choices: [
            { name: 'Deixar no status inicial do workflow', value: '__default__' },
            ...available.map(s => ({ name: s.name, value: s.id })),
          ],
        });
        if (escolha !== '__default__') {
          desiredStatus = available.find(s => s.id === escolha) || null;
        }
      }
    }
  } catch (err) {
    dim('  (não foi possível listar status do projeto: ' + err.message + ')');
  }

  const confirmed = await confirm({
    message: 'Criar task?',
    default: true,
  });

  if (!confirmed) {
    info('Cancelado.');
    return;
  }

  const spin = spinner('Criando task...');
  spin.start();

  try {
    const typesResp = await fetch(
      `${getJiraBaseUrl()}/rest/api/3/issue/createmeta/${projectId}/issuetypes`,
      { headers: { 'Authorization': getJiraAuthHeader(), 'Accept': 'application/json' } }
    );
    const typesData = await typesResp.json();
    const issueTypeName = getProjectConfig('jira.issueType', 'Tarefa');
    const tarefaType = typesData.issueTypes.find(t => t.name === issueTypeName);

    if (!tarefaType) {
      throw new Error(`Nenhum tipo "${issueTypeName}" disponível para este projeto.`);
    }

    const issue = await createIssue(projectId, summary.trim(), description.trim() || undefined, tarefaType.id, assigneeId);
    spin.succeed(`Task ${issue.key} criada com sucesso!`);

    blank();
    printBox(
      `${chalk.bold(issue.key)} — ${summary}`,
      { title: 'task criada' }
    );

    // Aplica status desejado
    let movedTo = null;
    if (desiredStatus) {
      try {
        const transitions = await getTransitions(issue.key);
        const available = transitions.transitions || [];
        const match = available.find(t => t.to.id === desiredStatus.id || t.to.name === desiredStatus.name);
        if (match) {
          await transitionIssue(issue.key, match.id);
          movedTo = match.to.name;
          success(`Task ${issue.key} movida para "${movedTo}"!`);
        } else {
          warn(`Status "${desiredStatus.name}" não acessível direto de To Do.`);
          dim(`  Task ficou em To Do. Use: jarvis jira move ${issue.key}`);
        }
      } catch (err) {
        warn('Erro ao mover: ' + err.message);
        dim(`  Task ficou em To Do. Use: jarvis jira move ${issue.key}`);
      }
    }

    // Branch (se moveu pra in progress)
    if (movedTo && /andamento|in progress|doing/i.test(movedTo)) {
      const shouldBranch = await confirm({
        message: `Criar branch feature/${issue.key}-descricao?`,
        default: false,
      });

      if (shouldBranch) {
        const branchSuffix = await input({
          message: 'Descrição curta para a branch:',
          default: issue.key.toLowerCase(),
          validate: (v) => v.trim().length > 0 ? true : 'Informe uma descrição.',
        });

        const branchName = `feature/${issue.key}-${branchSuffix.replace(/\s+/g, '-').toLowerCase()}`;

        try {
          git(['checkout', '-b', assertBranchName(branchName)], { stdio: 'inherit' });
          success(`Branch '${branchName}' criada!`);
        } catch (err) {
          error(`Erro ao criar branch: ${err.message}`);
        }
      }
    }
  } catch (err) {
    spin.fail('Erro ao criar task');
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── edit ─────────────────────────────────────────────────────────────

export async function jiraEdit(issueKey) {
  requireConfig();

  try {
    const issue = await getIssue(issueKey);
    const { fields } = issue;

    let descText = '';
    if (fields.description) {
      if (typeof fields.description === 'string') {
        descText = fields.description;
      } else if (fields.description.content) {
        descText = adfToText(fields.description);
      }
    }

    blank();
    printBox(
      `${chalk.bold('Título')}      ${fields.summary}\n` +
      `${chalk.bold('Descrição')}  ${descText || muted('Nenhuma')}\n` +
      `${chalk.bold('Responsável')} ${fields.assignee?.displayName || muted('Não atribuído')}`,
      { title: `editar ${issueKey}` }
    );

    section('O que deseja editar?');

    const what = await select({
      message: 'Selecione o campo:',
      choices: [
        { name: 'Título', value: 'summary' },
        { name: 'Descrição', value: 'description' },
        { name: 'Responsável', value: 'assignee' },
        { name: 'Tudo (título + descrição + responsável)', value: 'all' },
        { name: 'Cancelar', value: 'cancel' },
      ],
    });

    if (what === 'cancel') {
      info('Edição cancelada.');
      return;
    }

    let newSummary;
    let newDescription;
    let newAssigneeId;

    if (what === 'summary' || what === 'all') {
      newSummary = await input({
        message: 'Novo título:',
        default: fields.summary,
        validate: (v) => v.trim().length > 0 ? true : 'Título é obrigatório.',
      });
    }

    if (what === 'description' || what === 'all') {
      newDescription = await input({
        message: 'Nova descrição (vazio remove):',
        default: descText,
      });
    }

    if (what === 'assignee' || what === 'all') {
      const projectKey = getProjectConfig('jira.projectKey') || fields.project?.key;
      if (projectKey) {
        const spinUsers = spinner('Buscando usuários do projeto...');
        spinUsers.start();
        try {
          const users = await getAssignees(projectKey);
          spinUsers.succeed(`${users.length} usuários encontrados`);

          const choices = users
            .filter(u => u.active)
            .map(u => ({ name: u.displayName, value: u.accountId }));
          choices.push({ name: 'Não atribuir', value: null });

          newAssigneeId = await select({
            message: 'Atribuir para:',
            choices,
            default: fields.assignee?.accountId || null,
          });
        } catch {
          spinUsers.fail('Não foi possível buscar usuários');
        }
      } else {
        warn('Project key não configurada — não é possível buscar usuários.');
      }
    }

    // Mostrar resumo das alterações
    const changes = [];
    if (newSummary && newSummary !== fields.summary) {
      changes.push(`${muted('Título:')} ${fields.summary} → ${chalk.green(newSummary)}`);
    }
    if (newDescription !== undefined && newDescription !== descText) {
      const oldDesc = descText ? muted(descText) : muted('(vazio)');
      const newDesc = newDescription ? chalk.green(newDescription) : muted('(vazio)');
      changes.push(`${muted('Descrição:')} ${oldDesc} → ${newDesc}`);
    }
    if (newAssigneeId !== undefined && newAssigneeId !== (fields.assignee?.accountId || null)) {
      const oldAssignee = fields.assignee?.displayName || muted('Não atribuído');
      const newAssignee = newAssigneeId ? chalk.green('Novo responsável') : muted('Não atribuir');
      changes.push(`${muted('Responsável:')} ${oldAssignee} → ${newAssignee}`);
    }

    if (changes.length === 0) {
      info('Nenhuma alteração realizada.');
      return;
    }

    blank();
    printBox(changes.join('\n'), { title: 'confirmar alterações' });

    const confirmed = await confirm({
      message: 'Aplicar essas alterações?',
      default: true,
    });

    if (!confirmed) {
      info('Edição cancelada.');
      return;
    }

    const spin = spinner('Atualizando issue...');
    spin.start();

    try {
      const updateFields = {};
      if (newSummary) updateFields.summary = newSummary;
      if (newDescription !== undefined) updateFields.description = newDescription;
      if (newAssigneeId !== undefined) updateFields.assigneeId = newAssigneeId;

      await updateIssue(issueKey, updateFields);
      spin.succeed(`${issueKey} atualizada com sucesso!`);
    } catch (err) {
      spin.fail('Erro ao atualizar');
      error(err.message);
      process.exitCode = 1;
    }
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}

// ─── delete ───────────────────────────────────────────────────────────

export async function jiraDelete(issueKey) {
  requireConfig();

  try {
    const issue = await getIssue(issueKey);
    const { fields } = issue;

    blank();
    warn('ATENÇÃO: Esta ação NÃO pode ser desfeita!');
    blank();
    printBox(
      `${chalk.bold(issueKey)} — ${chalk.yellow(fields.summary)}\n` +
      `${muted('Status:')} ${fields.status.name}\n` +
      `${muted('Responsável:')} ${fields.assignee?.displayName || 'Não atribuído'}\n` +
      `${muted('Repórter:')} ${fields.reporter?.displayName || '-'}`,
      { title: 'excluir issue', borderColor: 'red' }
    );

    const confirmed = await confirm({
      message: `Excluir ${issueKey} permanentemente?`,
      default: false,
    });

    if (!confirmed) {
      info('Exclusão cancelada.');
      return;
    }

    const typedConfirm = await input({
      message: `Digite ${issueKey} para confirmar:`,
      validate: (v) => v.trim() === issueKey ? true : `Digite exatamente ${issueKey}`,
    });

    if (typedConfirm.trim() !== issueKey) {
      info('Exclusão cancelada.');
      return;
    }

    const spin = spinner('Excluindo issue...');
    spin.start();

    try {
      await deleteIssue(issueKey);
      spin.succeed(`${issueKey} excluída com sucesso!`);
    } catch (err) {
      spin.fail('Erro ao excluir');
      error(err.message);
      process.exitCode = 1;
    }
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}