import { execSync } from 'node:child_process';
import { git, assertBranchName } from './run.js';

/**
 * Retorna o nome da branch atual.
 * @returns {string}
 */
export function getCurrentBranch() {
  return execSync('git branch --show-current', { windowsHide: true, encoding: 'utf-8' }).trim();
}

/**
 * Lista todas as branches locais.
 * @returns {string[]}
 */
export function listBranches() {
  const output = execSync('git branch', { windowsHide: true, encoding: 'utf-8' }).trim();
  return output
    .split('\n')
    .map(line => line.replace(/^\*?\s+/, ''));
}

/**
 * Verifica se a branch atual tem um remote configurado para push.
 * @param {string} branch
 * @returns {string|null} Nome do remote ou null
 */
export function getPushRemote(branch) {
  try {
    return git(['config', '--get', `branch.${branch}.remote`]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Verifica se existem alterações não commitadas (incluindo untracked).
 * @returns {boolean}
 */
export function hasUncommittedChanges() {
  const output = execSync('git status --porcelain', { windowsHide: true, encoding: 'utf-8' }).trim();
  return output.length > 0;
}

/**
 * Troca para uma branch.
 * @param {string} branchName
 * @returns {{ success: boolean, message: string }}
 */
export function switchBranch(branchName) {
  try {
    git(['checkout', assertBranchName(branchName)]);
    return { success: true, message: `Troca para '${branchName}' realizada.` };
  } catch (error) {
    return { success: false, message: error.stderr?.trim() || error.message };
  }
}

/**
 * Cria um commit vazio (útil para bootstrap de branches).
 * @param {string} message
 * @returns {{ success: boolean, message: string }}
 */
export function createEmptyCommit(message = 'chore: initial commit') {
  try {
    git(['commit', '--allow-empty', '-m', message]);
    return { success: true, message: 'Commit inicial criado.' };
  } catch (error) {
    return { success: false, message: error.stderr?.trim() || error.message };
  }
}

/**
 * Cria uma nova branch a partir da branch atual.
 * @param {string} branchName
 * @returns {{ success: boolean, message: string }}
 */
export function createBranch(branchName) {
  try {
    git(['branch', assertBranchName(branchName)]);
    return { success: true, message: `Branch '${branchName}' criada.` };
  } catch (error) {
    return { success: false, message: error.stderr?.trim() || error.message };
  }
}

/**
 * Faz merge de uma branch na branch atual.
 * @param {string} sourceBranch - Branch de origem
 * @returns {{ success: boolean, message: string, conflicted: boolean }}
 */
export function mergeBranch(sourceBranch) {
  try {
    const output = git(['merge', assertBranchName(sourceBranch)]);
    return { success: true, message: output.trim(), conflicted: false };
  } catch (error) {
    // O git escreve "CONFLICT ..." no stdout, não no stderr.
    const detail = [error.stdout, error.stderr]
      .map((part) => String(part || '').trim())
      .filter(Boolean)
      .join('\n') || error.message;
    const conflicted = detail.includes('CONFLICT') || detail.includes('Automatic merge failed');
    return { success: false, message: detail, conflicted };
  }
}

/**
 * Verifica se a branch local tem commits não enviados para o remote.
 * @param {string} branch
 * @returns {boolean}
 */
export function hasUnpushedCommits(branch) {
  try {
    const output = git(['log', `origin/${branch}..${branch}`, '--oneline']).trim();
    return output.length > 0;
  } catch {
    // Se o remote não existir, considera que tem commits não enviados
    return true;
  }
}