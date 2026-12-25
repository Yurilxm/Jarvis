import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGit } from '../workspace/git-info.js';
import { walk } from '../contexto/walk.js';

/** Senhas e chaves no código, pelo secretlint. Só os arquivos que iriam para o Git: dependências e o .env ignorado ficam fora. */
const RULES = fileURLToPath(new URL('../../node_modules/@secretlint/secretlint-rule-preset-recommend', import.meta.url));
const SKIP = /(^|\/)(node_modules|venv|\.venv|env|site-packages|__pycache__|migrations|staticfiles|media|dist|build|coverage|\.git|\.gradle|\.next|vendor)\/|\.(jpe?g|png|gif|ico|webp|woff2?|ttf|eot|zip|onnx|bin|mp[34]|wav|pdf|exe|dll|apk|jar)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock)$/i;
const MAX_BYTES = 1024 * 1024;

export async function filesToScan(root) {
  let list;
  try { list = (await runGit(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])).split('\0'); } catch { list = walk(root).files.map((f) => f.path); }
  return [...new Set(list)].filter((f) => f && !SKIP.test(f)).map((f) => path.join(root, f)).filter((f) => { try { const s = fs.lstatSync(f); return s.isFile() && s.size > 0 && s.size < MAX_BYTES; } catch { return false; } });
}

/** @returns {Promise<string>} JSON do secretlint; o segredo sai mascarado */
export async function scanSecrets(root) {
  const files = await filesToScan(root);
  if (!files.length) return '[]';
  const { createEngine } = await import('@secretlint/node');
  const own = path.join(root, '.secretlintrc.json');
  const engine = await createEngine({ cwd: root, formatter: 'json', color: false, maskSecrets: true, ...(fs.existsSync(own) ? { configFilePath: own } : { configFileJSON: { rules: [{ id: RULES }] } }) });
  return (await engine.executeOnFiles({ filePathList: files })).output || '[]';
}
