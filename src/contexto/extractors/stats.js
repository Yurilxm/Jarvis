const LANGS = {
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', php: 'PHP', rb: 'Ruby', cs: 'C#', c: 'C', cpp: 'C++',
  html: 'HTML', css: 'CSS', scss: 'SCSS', vue: 'Vue', svelte: 'Svelte', sql: 'SQL', sh: 'Shell', ps1: 'PowerShell', dart: 'Dart', swift: 'Swift',
};
const language = (p) => LANGS[p.split('.').pop().toLowerCase()];
const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;

/** Tamanho, linguagens, pastas principais e maiores arquivos de código. */
export function extractStats({ files }) {
  const byLang = {};
  const dirs = {};
  let codeBytes = 0;
  for (const { path, size } of files) {
    const lang = language(path);
    if (lang) { byLang[lang] = (byLang[lang] || 0) + size; codeBytes += size; }
    const parts = path.split('/');
    if (parts.length > 1) {
      const key = parts.slice(0, parts.length > 2 ? 2 : 1).join('/') + '/';
      dirs[key] = (dirs[key] || 0) + 1;
    }
  }
  const langs = Object.entries(byLang).sort((a, b) => b[1] - a[1]).slice(0, 8)
    .map(([l, b]) => `${l} ${Math.round((b / codeBytes) * 100)}%`);
  const tree = Object.entries(dirs).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 60).map(([d, n]) => `- ${d} (${n})`);
  const rootFiles = files.filter((f) => !f.path.includes('/')).map((f) => f.path).slice(0, 40);
  const largest = files.filter((f) => language(f.path) && !/\.min\./.test(f.path)).sort((a, b) => b.size - a.size).slice(0, 10)
    .map((f) => `${f.path} (${kb(f.size)})`);
  return {
    title: 'Estrutura',
    lines: [
      `${files.length} arquivo(s)`,
      ...(langs.length ? [`Linguagens (por tamanho): ${langs.join(', ')}`] : []),
      ...(rootFiles.length ? [`Na raiz: ${rootFiles.join(', ')}`] : []),
      ...(largest.length ? [`Maiores arquivos de código: ${largest.join(', ')}`] : []),
      ...(tree.length ? ['Pastas (arquivos):', ...tree] : []),
    ],
    shrinkable: true,
  };
}
