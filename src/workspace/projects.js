import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getManagedProjects, getWorkspaceRoot } from '../config/preferences.js';
import { runGit } from './git-info.js';
import { discoverProjects, isGitRoot } from '../utils/project-scanner.js';
import { normalize } from '../voice/intentMatcher.js';

/** Pasta de projetos: a configurada ou a que contém o próprio Jarvis. */
export const workspaceRoot = () => getWorkspaceRoot() ?? path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));

/** @returns {{ name: string, path: string }[]} repositórios da pasta de projetos e os adicionados com `jarvis add` */
export function listWorkspace({ root = workspaceRoot(), managed = getManagedProjects() } = {}) {
  const found = discoverProjects(root, { maxDepth: 2 }).projects.map((p) => ({ name: p.name, path: p.absolutePath }));
  const known = new Set(found.map((p) => p.path.toLowerCase()));
  for (const p of managed) if (!known.has(p.path.toLowerCase()) && isGitRoot(p.path)) found.push(p);
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** Só leitura. @returns {Promise<{ branch: string, changes: number, lastCommit: number|null }|null>} null se o git falhou */
export async function projectState(dir) {
  try {
    const [status, log] = await Promise.all([
      runGit(dir, ['status', '--porcelain', '--branch']),
      runGit(dir, ['log', '-1', '--format=%ct']).catch(() => ''),
    ]);
    const [head, ...files] = status.split('\n').filter(Boolean);
    const branch = head.replace(/^## (No commits yet on )?/, '').split('...')[0].split(' ')[0];
    return { branch, changes: files.length, lastCommit: Number(log.trim()) * 1000 || null };
  } catch {
    return null;
  }
}

/** "nick site" encontra "Nick_site". @returns {object[]} vazio se nenhum; mais de um se ambíguo */
export function findProject(text, projects) {
  const key = (s) => normalize(String(s).replace(/[_-]+/g, ' ')).replace(/\s+/g, '');
  const wanted = key(text);
  if (!wanted) return [];
  const exact = projects.filter((p) => key(p.name) === wanted);
  return exact.length ? exact : projects.filter((p) => key(p.name).includes(wanted));
}
