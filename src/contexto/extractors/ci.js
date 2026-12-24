const OTHERS = {
  '.gitlab-ci.yml': 'GitLab CI', Jenkinsfile: 'Jenkins', '.circleci/config.yml': 'CircleCI',
  'azure-pipelines.yml': 'Azure Pipelines', 'render.yaml': 'Render', 'vercel.json': 'Vercel',
  'netlify.toml': 'Netlify', 'fly.toml': 'Fly.io', Procfile: 'Procfile',
};
const EVENTS = ['push', 'pull_request', 'schedule', 'workflow_dispatch', 'release'];

/** Integração contínua e deploy, pelos arquivos de configuração. */
export function extractCi({ files, read }) {
  const lines = [];
  for (const { path } of files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)).slice(0, 15)) {
    const text = read(path) ?? '';
    const name = text.match(/^name:\s*['"]?([^'"\r\n]+)/m)?.[1].trim();
    const events = EVENTS.filter((e) => new RegExp(`^\\s{0,4}(- )?${e}:?\\s*$|^on:.*\\b${e}\\b`, 'm').test(text));
    lines.push(`- ${path}${name ? `: ${name}` : ''}${events.length ? ` (${events.join(', ')})` : ''}`);
  }
  for (const [file, label] of Object.entries(OTHERS)) {
    if (files.some((f) => f.path === file)) lines.push(`- ${file}: ${label}`);
  }
  return { title: 'CI e deploy', lines: lines.length ? lines : ['Nenhuma configuração encontrada.'] };
}
