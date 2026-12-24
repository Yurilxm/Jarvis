const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;

/**
 * Interpreta uma URL de repositório do GitHub. Só aceita github.com por HTTPS
 * (o formato SSH é convertido): o valor vai para o `git clone`, e `file://`,
 * `ext::` ou algo começando com `-` permitiria ler arquivos ou rodar comandos.
 *
 * @param {string} raw
 * @returns {{ owner: string, repo: string, url: string }}
 */
export function parseGithubUrl(raw) {
  const value = String(raw ?? '').trim();
  const fail = (why) => { throw new Error(`URL inválida: ${why}. Use https://github.com/dono/repositorio`); };

  if (!value) fail('vazia');
  if (value.startsWith('-')) fail('não pode começar com "-"');
  // eslint-disable-next-line no-control-regex
  if (/[\s\x00-\x1f\\]/.test(value) || value.includes('--upload-pack')) fail('caracteres não permitidos');

  const ssh = value.match(/^git@github\.com:(.+)$/i);
  let parsed;
  try {
    parsed = new URL(ssh ? `https://github.com/${ssh[1]}` : value);
  } catch {
    fail('formato não reconhecido');
  }
  if (parsed.protocol !== 'https:') fail('só HTTPS é aceito');
  if (parsed.username || parsed.password) fail('não coloque usuário ou token na URL');
  if (parsed.port || !/^(www\.)?github\.com$/i.test(parsed.hostname)) fail('só repositórios do github.com');

  const [owner, repoRaw] = parsed.pathname.split('/').filter(Boolean);
  const repo = repoRaw?.replace(/\.git$/i, '');
  if (!owner || !repo || !NAME.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo) || /^\.+$/.test(repo) || repo.startsWith('-')) {
    fail('faltou dono ou repositório');
  }
  return { owner, repo, url: `https://github.com/${owner}/${repo}.git` };
}

/** O argumento parece uma URL (e não um caminho local)? */
export function looksLikeUrl(value) {
  return /^[a-z][a-z0-9+.-]*:(\/\/|:)/i.test(value) || /^git@/i.test(value);
}
