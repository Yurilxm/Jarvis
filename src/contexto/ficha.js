import fs from 'node:fs';
import path from 'node:path';
import { countTests, KIND_LABEL, projectParts } from '../audit/stack.js';
import { runGit } from '../workspace/git-info.js';

/** Ficha viva: o estado do projeto agora, medido no Git e nos arquivos. Só leitura; nada é executado. */
const MAX_CHANGES = 10;
const MAX_COMMITS = 5;
const STALE = 20;
const RULES = ['CLAUDE.md', 'AGENTS.md'];

const read = (file) => { try { return fs.readFileSync(file, 'utf-8'); } catch { return ''; } };

/** O arquivo de regras do projeto. Atalho não vale: poderia apontar para fora dele. @returns {string|null} */
export const rulesFile = (root) => RULES.find((n) => { try { return fs.lstatSync(path.join(root, n)).isFile(); } catch { return false; } }) ?? null;

/** @returns {'principal'|'parte'|null} o quanto o projeto é de celular, pelo que há na pasta e não pelo nome */
export function mobileKind(root, parts = projectParts(root)) {
  const isMobile = ({ kind, dir }) => (kind === 'node' ? /"(expo|react-native)"\s*:/.test(read(path.join(dir, 'package.json')))
    : kind === 'gradle' && ['.', 'app'].some((d) => ['build.gradle', 'build.gradle.kts'].some((f) => read(path.join(dir, d, f)).includes('com.android.'))));
  const mobile = parts.filter(isMobile);
  if (!mobile.length) return null;
  return mobile.some((p) => p.rel === '') || mobile.length === parts.length ? 'principal' : 'parte';
}

/** Comandos declarados no package.json ou o padrão da ferramenta. */
function commandsOf({ kind, dir }) {
  if (kind === 'node') {
    let scripts = {};
    try { scripts = JSON.parse(read(path.join(dir, 'package.json')).replace(/^\uFEFF/, '')).scripts ?? {}; } catch { /* package.json ilegível */ }
    return ['test', 'lint', 'typecheck', 'build'].filter((s) => Object.hasOwn(scripts, s)).map((s) => (s === 'test' ? 'npm test' : `npm run ${s}`));
  }
  return { django: ['python manage.py test'], python: ['python -m pytest'], gradle: ['gradlew test'], go: ['go test ./...'], rust: ['cargo test'], dotnet: ['dotnet test'], maven: ['mvn test'] }[kind] ?? [];
}

async function gitLines(root, rules, git) {
  try {
    if ((await git(root, ['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') throw new Error('fora do Git');
  } catch {
    return ['- **Git:** esta pasta não é um repositório, ou o Git não respondeu.'];
  }
  try {
    const [head, ...files] = (await git(root, ['-c', 'core.quotepath=false', 'status', '--porcelain', '--branch', '--', '.'])).split('\n').filter(Boolean);
    const branch = head.replace(/^## (No commits yet on )?/, '');
    const lines = [
      `- **Branch:** ${branch.split('...')[0].split(' ')[0]}${branch.match(/ \[.*\]$/)?.[0] ?? ''}`,
      files.length ? `- **Sem commit:** ${files.length} arquivo(s). Avise antes de mexer neles.` : '- **Sem commit:** nada',
      ...files.slice(0, MAX_CHANGES).map((f) => `  - \`${f.trim()}\``),
      ...(files.length > MAX_CHANGES ? [`  - e mais ${files.length - MAX_CHANGES}`] : []),
    ];
    if (/^## No commits yet/.test(head)) return [...lines, '- **Commits:** nenhum ainda'];
    const log = (await git(root, ['log', `-${MAX_COMMITS}`, '--format=%cs %s'])).split('\n').filter(Boolean);
    lines.push('- **Últimos commits:**', ...log.map((l) => `  - ${l.slice(0, 140)}`));
    if (rules) {
      const last = (await git(root, ['log', '-1', '--format=%H', '--', rules])).trim();
      const behind = last ? Number(await git(root, ['rev-list', '--count', `${last}..HEAD`])) : null;
      lines.push(behind === null ? `- **Regras:** \`${rules}\`, ainda sem commit`
        : `- **Regras:** \`${rules}\`, ${behind} commit(s) desde a última mudança${behind >= STALE ? '. Pode estar desatualizado: confira no código' : ''}`);
    }
    return lines;
  } catch (err) {
    return [`- **Git:** não consegui ler o estado (${String(err.message).split('\n')[0].slice(0, 120)}).`];
  }
}

/** @returns {Promise<string>} Markdown, ainda sem passar pelo filtro de segredos */
export async function liveCard(root, { name = path.basename(root), git = runGit, date = new Date() } = {}) {
  const parts = projectParts(root);
  const rules = rulesFile(root);
  const where = (p) => (p.rel ? ` em \`${p.rel}\`` : '');
  const audit = ['AUDITORIA.md', 'docs/AUDITORIA.md'].find((f) => fs.existsSync(path.join(root, f)));
  return [
    `- **Projeto:** ${name}, medido em ${date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`,
    ...(parts.length ? parts.map((p) => {
      const commands = commandsOf(p);
      return `- **Parte:** ${KIND_LABEL[p.kind]}${where(p)}, ${countTests(p)} arquivo(s) de teste${commands.length ? `. Comandos: ${commands.map((c) => `\`${c}\``).join(', ')}` : ''}`;
    }) : ['- **Partes:** nenhuma linguagem reconhecida']),
    ...(await gitLines(root, rules, git)),
    ...(rules ? [] : ['- **Regras:** o projeto não tem `CLAUDE.md` nem `AGENTS.md`']),
    ...(audit ? [`- **Auditoria:** existe \`${audit}\`. O conteúdo não veio, porque pode citar falhas abertas.`] : []),
    '- Nenhum teste foi executado para esta ficha.',
  ].join('\n');
}
