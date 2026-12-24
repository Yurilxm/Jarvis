const TEST_FILE = /(^|\/)(test_[^/]+\.py|tests?\.[cm]?[jt]sx?|[^/]+_test\.(py|go|rb)|tests?\.py|tests_[^/]+\.py|[^/]+\.(test|spec)\.[cm]?[jt]sx?|[^/]+Test\.(java|kt|php))$/;
const CONFIGS = [
  [/(^|\/)jest\.config\.\w+$/, 'Jest'], [/(^|\/)vitest\.config\.\w+$/, 'Vitest'],
  [/(^|\/)playwright\.config\.\w+$/, 'Playwright'], [/(^|\/)cypress\.config\.\w+$/, 'Cypress'],
  [/(^|\/)(pytest\.ini|conftest\.py)$/, 'pytest'], [/(^|\/)phpunit\.xml(\.dist)?$/, 'PHPUnit'],
];

/** Onde estão os testes e com que ferramenta rodam. Não os executa. */
export function extractTests({ files }) {
  const tests = files.filter((f) => TEST_FILE.test(f.path));
  const tools = CONFIGS.filter(([re]) => files.some((f) => re.test(f.path))).map(([, name]) => name);
  if (tests.length === 0) return { title: 'Testes', lines: ['Nenhum arquivo de teste encontrado.'] };

  const dirs = {};
  for (const { path } of tests) {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
    dirs[dir] = (dirs[dir] || 0) + 1;
  }
  const top = Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d, n]) => `${d} (${n})`);
  return {
    title: 'Testes',
    lines: [`${tests.length} arquivo(s) de teste em: ${top.join(', ')}`, ...(tools.length ? [`Ferramentas: ${tools.join(', ')}`] : [])],
  };
}
