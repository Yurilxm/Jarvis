import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { confirm, input, select } from '@inquirer/prompts';
import { runMergeFlow } from '../commit/merge.js';
import {
  printBanner,
  info,
  success,
  warn,
  error,
  dim,
  blank,
  accent,
  chalk,
} from '../ui.js';

export async function runRelease() {
  printBanner();
  info('Preparando nova release...\n');

  const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  // A versão alterada é a do Jarvis; sem isto, commit, tag e push iriam para
  // o repositório da pasta em que o comando foi chamado.
  process.chdir(rootDir);
  const pkgPath = path.join(rootDir, 'package.json');
  const readmePath = path.join(rootDir, 'README.md');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const current = pkg.version;
  info(`Versão atual: ${accent(current)}`);

  const bump = await select({
    message: 'Tipo de versão:',
    choices: [
      { name: `patch  (${semverBump(current, 'patch')})  — correção de bug`, value: 'patch' },
      { name: `minor  (${semverBump(current, 'minor')})  — nova funcionalidade`, value: 'minor' },
      { name: `major  (${semverBump(current, 'major')})  — mudança incompatível`, value: 'major' },
      { name: 'personalizado', value: 'custom' },
      { name: 'Cancelar', value: 'cancel' },
    ],
  });

  if (bump === 'cancel') {
    info('Release cancelada.');
    return;
  }

  let newVersion;
  if (bump === 'custom') {
    newVersion = await input({
      message: 'Informe a nova versão:',
      validate: (v) => /^\d+\.\d+\.\d+$/.test(v) ? true : 'Formato inválido. Use: X.Y.Z',
    });
  } else {
    newVersion = semverBump(current, bump);
  }

  const tagName = `v${newVersion}`;
  blank();
  warn(`Versão atual:  ${current}`);
  info(`Nova versão:   ${chalk.green(newVersion)}`);
  info(`Tag:           ${chalk.green(tagName)}`);

  const confirmed = await confirm({
    message: 'Criar release?',
    default: false,
  });

  if (!confirmed) {
    info('Release cancelada.');
    return;
  }

  // Escreve package.json APENAS se a versao realmente mudou.
  // Reescrever com JSON.stringify() sempre altera bytes (line endings,
  // trailing newline) e deixa o git com falso "modified".
  let pkgChanged = false;
  if (pkg.version !== newVersion) {
    pkg.version = newVersion;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');
    pkgChanged = true;
  }

  // Escreve README APENAS se o texto realmente mudar.
  let readmeChanged = false;
  if (fs.existsSync(readmePath)) {
    const readme = fs.readFileSync(readmePath, 'utf-8');
    const updated = readme.replace(/\*\*Versão:\*\* \d+\.\d+\.\d+/, `**Versão:** ${newVersion}`);
    if (updated !== readme) {
      fs.writeFileSync(readmePath, updated, 'utf-8');
      readmeChanged = true;
    }
  }

  if (pkgChanged || readmeChanged) {
    success('package.json e README atualizados.');
  } else {
    dim('  Versao ja e a nova. Nada a atualizar nos arquivos.');
  }

  // Verifica se ha alteracao REAL no staging.
  // git status --porcelain pode reportar falso positivo por line endings,
  // entao usamos git diff --cached --quiet (fonte da verdade).
  let hasChanges = pkgChanged || readmeChanged;
  if (hasChanges) {
    try {
      execSync('git add package.json README.md', { windowsHide: true, encoding: 'utf-8', stdio: 'pipe' });
    } catch {
      // se git add falhar, mantem flag original
    }
    try {
      // retorna 0 se NADA staged, 1 se algo staged
      execSync('git diff --cached --quiet package.json README.md', { windowsHide: true, stdio: 'pipe' });
      hasChanges = false;
    } catch {
      hasChanges = true;
    }
  }

  if (hasChanges) {
    try {
      execSync(`git commit -m "chore: bump version to ${tagName}"`, { windowsHide: true, encoding: 'utf-8', stdio: 'inherit' });
      success('Commit criado.');
    } catch (err) {
      error(`Erro ao criar commit: ${err.message}`);
      process.exit(1);
    }
  } else {
    dim('  Nada a commitar. Criando apenas a tag.');
  }

  try {
    execSync(`git tag ${tagName}`, { windowsHide: true, encoding: 'utf-8', stdio: 'inherit' });
    success(`Tag ${tagName} criada.`);
  } catch (err) {
    error(`Erro ao criar tag: ${err.message}`);
    process.exit(1);
  }

  const shouldPush = await confirm({
    message: 'Fazer push do commit, tag e merge?',
    default: true,
  });

  if (shouldPush) {
    try {
      execSync('git push', { windowsHide: true, encoding: 'utf-8', stdio: 'inherit' });
      execSync(`git push origin ${tagName}`, { windowsHide: true, encoding: 'utf-8', stdio: 'inherit' });
      success('Push realizado com sucesso!');

      // Inicia o merge dev → main e volta para dev
      blank();
      info('Iniciando merge dev → main...');
      await runMergeFlow();
    } catch (err) {
      error(`Erro ao fazer push: ${err.message}`);
      dim('O commit e a tag foram criados localmente.');
      process.exit(1);
    }
  } else {
    dim('Push não realizado. Execute git push e git push origin tag manualmente.');
  }
}

export function semverBump(version, bump) {
  const parts = version.split('.').map(Number);
  while (parts.length < 3) parts.push(0);
  if (bump === 'patch') { parts[2]++; parts[1] = parts[1] || 0; parts[0] = parts[0] || 0; }
  if (bump === 'minor') { parts[1]++; parts[2] = 0; }
  if (bump === 'major') { parts[0]++; parts[1] = 0; parts[2] = 0; }
  return parts.join('.');
}
