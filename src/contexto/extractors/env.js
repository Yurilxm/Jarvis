import { isEnvExample } from '../sanitize.js';

/** Nomes das variáveis de um .env de exemplo, nunca os valores. */
export function parseEnvNames(text) {
  const names = text.split(/\r?\n/)
    .map((l) => l.match(/^\s*#?\s*(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=/)?.[1])
    .filter(Boolean);
  return [...new Set(names)];
}

/** Variáveis de ambiente declaradas nos arquivos de exemplo. */
export function extractEnv({ files, read }) {
  const lines = files.filter((f) => isEnvExample(f.path)).slice(0, 5).flatMap(({ path }) => {
    const names = parseEnvNames(read(path) ?? '');
    return names.length ? [`${path} (só os nomes): ${names.map((n) => `\`${n}\``).join(', ')}`] : [];
  });
  return { title: 'Variáveis de ambiente', lines: lines.length ? lines : ['Nenhum .env.example encontrado.'] };
}
