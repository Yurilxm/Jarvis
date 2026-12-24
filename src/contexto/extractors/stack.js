const FRAMEWORKS = {
  next: 'Next.js', react: 'React', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@angular/core': 'Angular',
  express: 'Express', fastify: 'Fastify', '@nestjs/core': 'NestJS', electron: 'Electron', vite: 'Vite',
  typescript: 'TypeScript', prisma: 'Prisma', tailwindcss: 'Tailwind CSS',
  django: 'Django', flask: 'Flask', fastapi: 'FastAPI', sqlalchemy: 'SQLAlchemy', celery: 'Celery',
  laravel: 'Laravel', rails: 'Rails',
};
const MANIFESTS = {
  'package.json': 'Node.js', 'requirements.txt': 'Python', 'pyproject.toml': 'Python', Pipfile: 'Python',
  'go.mod': 'Go', 'Cargo.toml': 'Rust', 'composer.json': 'PHP', Gemfile: 'Ruby', 'pom.xml': 'Java (Maven)',
  'build.gradle': 'Java/Kotlin (Gradle)', 'build.gradle.kts': 'Kotlin (Gradle)', 'pubspec.yaml': 'Dart/Flutter',
};
const MAX_MANIFESTS = 6;
const MAX_DEPS = 40;

/** Nomes de pacotes de um requirements.txt. */
export function parseRequirements(text) {
  return text.split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*([=<>~!]=?\s*[\w.*]+)?/))
    .filter(Boolean)
    .map((m) => m[1] + (m[2] ? ' ' + m[2].replace(/\s/g, '') : ''));
}

function describePackageJson(text) {
  let pkg;
  try { pkg = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return ['package.json ilegível']; }
  const list = (o) => Object.entries(o && typeof o === 'object' ? o : {}).slice(0, MAX_DEPS).map(([k, v]) => `${k} ${v}`);
  const out = [];
  if (pkg.name) out.push(`Pacote: ${pkg.name}${pkg.version ? ' ' + pkg.version : ''}`);
  if (pkg.engines?.node) out.push(`Node: ${pkg.engines.node}`);
  if (pkg.type) out.push(`Módulos: ${pkg.type}`);
  if (pkg.bin) out.push(`Executáveis: ${typeof pkg.bin === 'string' ? pkg.name : Object.keys(pkg.bin).join(', ')}`);
  if (list(pkg.dependencies).length) out.push(`Dependências: ${list(pkg.dependencies).join(', ')}`);
  if (list(pkg.devDependencies).length) out.push(`Dependências de desenvolvimento: ${list(pkg.devDependencies).join(', ')}`);
  for (const [name, cmd] of Object.entries(pkg.scripts || {}).slice(0, 25)) out.push(`Script \`${name}\`: \`${String(cmd).slice(0, 160)}\``);
  return out;
}

/** Linguagem, frameworks, dependências e scripts, lidos dos manifestos. */
export function extractStack({ files, read }) {
  const manifests = files
    .filter((f) => MANIFESTS[f.path.split('/').pop()])
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  const lines = [];
  const frameworks = new Set();

  for (const { path } of manifests.slice(0, MAX_MANIFESTS)) {
    const name = path.split('/').pop();
    const text = read(path) ?? '';
    lines.push(`**${path}** (${MANIFESTS[name]})`);
    let details = [];
    if (name === 'package.json') details = describePackageJson(text);
    else if (name === 'requirements.txt') {
      const deps = parseRequirements(text);
      if (deps.length) details = [`Dependências: ${deps.slice(0, MAX_DEPS).join(', ')}`];
    } else if (name === 'go.mod') details = text.split('\n').filter((l) => /^(module|go) /.test(l)).map((l) => l.trim());
    lines.push(...details.map((d) => `- ${d}`));

    const lower = text.toLowerCase();
    for (const [dep, label] of Object.entries(FRAMEWORKS)) {
      if (new RegExp(`(^|["'\\s/])${dep.replace(/[/@]/g, '\\$&')}(?=["'\\s=<>~!\\[]|$)`, 'm').test(lower)) frameworks.add(label);
    }
  }
  if (frameworks.size) lines.unshift(`Frameworks e ferramentas: ${[...frameworks].join(', ')}`, '');
  const docker = files.filter((f) => /(^|\/)(Dockerfile|(docker-)?compose\.ya?ml)$/i.test(f.path)).map((f) => f.path);
  if (docker.length) lines.push(`Docker: ${docker.join(', ')}`);
  return { title: 'Stack', lines };
}
