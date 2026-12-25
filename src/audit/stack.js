import fs from 'node:fs';
import path from 'node:path';

/** Do que um projeto é feito, parte por parte: backend em uma pasta, site em outra. Só leitura. */
const SKIP = /^(node_modules|venv|\.venv|env|\.git|dist|build|out|target|vendor|coverage|\.next|\.expo|\.gradle|__pycache__|staticfiles|media|assets|site-packages)$/;
const MAX_DEPTH = 2;
const TEST_FILE = {
  python: /^(test_.*|.*_test|tests)\.py$/, go: /_test\.go$/, dotnet: /Tests?\.cs$/, gradle: /Test\.(kt|java)$/, maven: /Test\.java$/, php: /Test\.php$/, rust: /\.rs$/, node: /[._-](test|spec)\.[cm]?[jt]sx?$/,
};
export const KIND_LABEL = { node: 'Node.js', django: 'Django', python: 'Python', go: 'Go', rust: 'Rust', gradle: 'Android ou Java (Gradle)', maven: 'Java (Maven)', php: 'PHP', dotnet: '.NET', site: 'site estático' };

const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const read = (file) => { try { return fs.readFileSync(file, 'utf-8'); } catch { return ''; } };

function kindsOf(names) {
  const has = (re) => names.some((n) => re.test(n));
  return [
    ...(names.includes('package.json') ? ['node'] : []),
    ...(names.includes('manage.py') ? ['django'] : has(/^(requirements[\w.-]*\.txt|pyproject\.toml|setup\.py|Pipfile)$/) ? ['python'] : []),
    ...(names.includes('go.mod') ? ['go'] : []), ...(names.includes('Cargo.toml') ? ['rust'] : []),
    ...(has(/^(settings|build)\.gradle(\.kts)?$/) ? ['gradle'] : []), ...(names.includes('pom.xml') ? ['maven'] : []),
    ...(names.includes('composer.json') ? ['php'] : []), ...(has(/\.(sln|csproj)$/) ? ['dotnet'] : []),
  ];
}

/** @returns {{ kind: string, dir: string, rel: string }[]} vazio se nada foi reconhecido */
export function projectParts(root) {
  const parts = [];
  const visit = (dir, depth, seen) => {
    const entries = list(dir);
    const names = entries.filter((e) => e.isFile()).map((e) => e.name);
    // A pasta de dentro de um projeto da mesma linguagem é pedaço dele: app/ de um Gradle, por exemplo
    const own = kindsOf(names).filter((k) => !seen.includes(k) || (k === 'node' && read(path.join(dir, 'package-lock.json'))));
    for (const kind of own) parts.push({ kind, dir, rel: path.relative(root, dir).replace(/\\/g, '/') });
    if (depth >= MAX_DEPTH) return;
    // O Expo gera a pasta android sozinho
    const generated = own.includes('node') && /"(expo|react-native)"\s*:/.test(read(path.join(dir, 'package.json')));
    for (const e of entries) if (e.isDirectory() && !e.isSymbolicLink() && !SKIP.test(e.name) && !(generated && /^(android|ios)$/.test(e.name))) visit(path.join(dir, e.name), depth + 1, [...seen, ...own]);
  };
  visit(root, 0, []);
  if (!parts.length) {
    const names = list(root).filter((e) => e.isFile()).map((e) => e.name);
    if (names.some((n) => /\.py$/.test(n))) parts.push({ kind: 'python', dir: root, rel: '' });
    else if (names.some((n) => /\.html?$/.test(n))) parts.push({ kind: 'site', dir: root, rel: '' });
  }
  return parts;
}

/** Quantos arquivos de teste há na parte, sem entrar em dependências. */
export function countTests({ kind, dir }) {
  const re = TEST_FILE[kind === 'django' ? 'python' : kind];
  if (!re) return 0;
  let n = 0;
  const visit = (d, depth) => {
    for (const e of list(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 8 && !SKIP.test(e.name)) visit(full, depth + 1); } else if (re.test(e.name) && (kind !== 'rust' || /#\[(tokio::)?test\]/.test(read(full))) && (!/^(python|django)$/.test(kind) || /\bdef test/.test(read(full)))) n++;
    }
  };
  visit(dir, 0);
  return n;
}

/** O Python do próprio projeto, com as dependências dele. @returns {{ exe: string, site: string }|null} */
export function projectPython(dir, root) {
  for (const base of new Set([dir, root])) for (const name of ['venv', '.venv', 'env']) {
    const home = path.join(base, name);
    const exe = [path.join(home, 'Scripts/python.exe'), path.join(home, 'bin/python')].find((f) => fs.existsSync(f));
    if (!exe) continue;
    const lib = list(path.join(home, 'lib')).find((e) => /^python/i.test(e.name));
    const site = [path.join(home, 'Lib/site-packages'), ...(lib ? [path.join(home, 'lib', lib.name, 'site-packages')] : [])].find((f) => fs.existsSync(f)) ?? '';
    return { exe, site };
  }
  return null;
}

/** Nome e versão do que está instalado no ambiente, lidos do nome das pastas. */
export function installedPython(site) {
  return list(site).map((e) => e.name.match(/^(.+?)-([^-]+)\.dist-info$/)).filter(Boolean).map(([, name, version]) => ({ name: name.replace(/_/g, '-').toLowerCase(), version }));
}
