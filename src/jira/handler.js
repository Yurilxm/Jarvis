import {
  jiraList,
  jiraView,
  jiraStatus,
  jiraMove,
  jiraCreate,
  jiraEdit,
  jiraDelete,
} from './flow.js';
import {
  jiraListMine,
  jiraListOf,
  jiraResumo,
  jiraExport,
} from './assignee.js';
import { error, dim } from '../ui.js';

/**
 * @param {string} sub
 * @param {string} [arg]
 * @param {string[]} [rest] - args adicionais (pra mine/of/resumo)
 */
export async function handleJiraCommand(sub, arg, rest = []) {
  if (!sub) {
    return await jiraList('active');
  }

  if (sub === 'list') {
    if (arg === 'mine') {
      const filter = rest[0] || 'active';
      return await jiraListMine(filter);
    }

    if (arg === 'of') {
      const last = rest[rest.length - 1];
      const isFilter = ['active', 'done', 'all'].includes(last);
      const who = isFilter ? rest.slice(0, -1).join(' ') : rest.join(' ');
      const filter = isFilter ? last : 'active';

      if (!who) {
        error('Informe o nome ou @username.');
        dim('  Ex: jarvis jira list of "Yuri Lima"');
        process.exit(1);
      }
      return await jiraListOf(who, filter);
    }

    return await jiraList(arg || 'active');
  }

  if (sub === 'resumo') {
    if (!arg || arg === 'mine') {
      return await jiraResumo('me');
    }
    if (arg === 'of') {
      const who = rest.join(' ');
      if (!who) {
        error('Informe o nome ou @username.');
        process.exit(1);
      }
      return await jiraResumo(who);
    }
    const who = [arg, ...rest].join(' ');
    return await jiraResumo(who);
  }

  if (sub === 'export') {
    // Normaliza: se arg for --out, o path comeca em rest[0]
    let effArg = arg;
    let effRest = rest;
    let directOut = null;

    if (effArg === '--out') {
      directOut = effRest.join(' ') || null;
      effArg = null;
      effRest = [];
    }

    const outIdx = effRest.indexOf('--out');
    let outPath = directOut;
    let nameArgs = effRest;
    if (outIdx !== -1) {
      outPath = effRest.slice(outIdx + 1).join(' ') || null;
      nameArgs = effRest.slice(0, outIdx);
    }

    nameArgs = nameArgs.filter((a) => a !== '--clip');

    let who = 'me';
    if (effArg === 'of') {
      who = nameArgs.join(' ');
      if (!who) {
        error('Informe o nome ou @username.');
        process.exit(1);
      }
    } else if (effArg && effArg !== 'mine' && effArg !== '--clip') {
      who = [effArg, ...nameArgs].join(' ');
    }

    return await jiraExport(who, { out: outPath });
  }

  if (sub === 'view') {
    if (!arg) { error('Chave da issue e obrigatoria.'); process.exit(1); }
    return await jiraView(arg);
  }

  if (sub === 'status') {
    if (!arg) { error('Chave da issue e obrigatoria.'); process.exit(1); }
    return await jiraStatus(arg);
  }

  if (sub === 'move') {
    if (!arg) { error('Chave da issue e obrigatoria.'); process.exit(1); }
    return await jiraMove(arg);
  }

  if (sub === 'create') return await jiraCreate();

  if (sub === 'edit') {
    if (!arg) { error('Chave da issue e obrigatoria.'); process.exit(1); }
    return await jiraEdit(arg);
  }

  if (sub === 'delete') {
    if (!arg) { error('Chave da issue e obrigatoria.'); process.exit(1); }
    return await jiraDelete(arg);
  }

  error('Subcomando desconhecido: ' + sub);
  dim('Use: list [active|done|all|mine|of <nome>], resumo [mine|of <nome>], view <issue>, status <issue>, move <issue>, create, edit <issue>, delete <issue>');
  process.exit(1);
}
