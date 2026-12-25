import fs from 'node:fs';
import path from 'node:path';
import { countTests, projectPython } from './stack.js';

/** Como testar cada linguagem com as ferramentas do próprio projeto. Nada é instalado. */
const TOOL = { go: ['go', ['test', './...']], rust: ['cargo', ['test', '--quiet']], dotnet: ['dotnet', ['test', '--nologo']], maven: ['mvn', ['-q', 'test']], php: ['php', ['vendor/bin/phpunit']] };
const MANUAL = { gradle: './gradlew test', maven: 'mvn test' };
const read = (file) => { try { return fs.readFileSync(file, 'utf-8'); } catch { return ''; } };
const files = (n) => `${n} ${n === 1 ? 'arquivo de teste' : 'arquivos de teste'}`;

/** O Django cria um banco de teste ao lado do real. Só vale se esse banco estiver neste computador. */
const DATABASE = "from django.conf import settings as s; print('BANCO=' + ('local' if all(('sqlite' in d.get('ENGINE','')) or (d.get('HOST') or '') in ('','localhost','127.0.0.1','::1') for d in s.DATABASES.values()) else 'fora'))";

function failures(out) {
  const names = [...out.matchAll(/^\s*(?:(?:FAILED|ERROR|FAIL):? (.+)|--- FAIL: (\S+).*|test (\S+) \.\.\. FAILED)$/gm)].map((m) => (m[1] ?? m[2] ?? m[3]).trim().slice(0, 160));
  return [...new Set(names)].slice(0, 10).join('\n') || out.trim().split('\n').slice(-6).join('\n').slice(0, 700);
}

/** @returns {Promise<object[]>} itens da auditoria de uma parte que não é Node */
export async function testPart(part, { root, exec, item }) {
  const { kind, dir } = part;
  const count = countTests(part);
  if (kind === 'site') return [item('info', 'Site sem testes automáticos', 'É normal em página estática. O que vale conferir está em: jarvis ux')];
  if (!count) return [item('atencao', 'Não há testes automáticos', 'Uma mudança pode quebrar algo sem ninguém perceber. Peça ao agente testes para as partes que não podem falhar')];
  const finish = (r, tool) => {
    if (r.ok) return item('ok', 'Todos os testes passaram', r.saida.match(/\b\d+ passed[^\n=]*/)?.[0].trim() ?? r.saida.match(/^Ran \d+ tests?/m)?.[0].replace('Ran', '').trim() ?? files(count));
    if (r.tempo) return item('erro', 'Os testes passaram de 4 minutos e foram interrompidos');
    if (r.falta) return item('atencao', `Há ${files(count)}, mas falta o programa para rodar`, `Não achei "${tool}" neste computador`);
    if (/ModuleNotFoundError|ImportError|No module named/.test(r.saida) && !/\b\d+ (passed|failed)\b/.test(r.saida)) { const lost = r.saida.match(/No module named '([^'.]+)/)?.[1]; return item('atencao', `Os testes não chegaram a rodar: falta ${lost ? `"${lost}"` : 'uma dependência'} no ambiente`, 'No ambiente do projeto: pip install -r requirements.txt'); }
    return item('erro', 'Há testes falhando', failures(r.saida));
  };
  if (kind === 'python' || kind === 'django') {
    const python = projectPython(dir, root);
    if (!python) return [item('atencao', `Há ${files(count)}, mas o projeto está sem ambiente Python neste computador`, 'Na pasta dele: python -m venv venv, ative e instale o requirements.txt')];
    const pytest = fs.existsSync(path.join(python.site, 'pytest'));
    const env = { PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' };
    if (kind === 'django') {
      const { saida } = await exec(python.exe, ['manage.py', 'shell', '-c', DATABASE], { cwd: dir, timeout: 60000, env });
      const banco = saida.match(/BANCO=(\w+)/)?.[1];
      if (banco === 'fora') return [item('atencao', `Há ${files(count)}, mas não rodei`, 'O banco configurado fica em outro computador, e os testes criam um banco lá. Aponte para um banco local e peça de novo')];
      if (!banco) return [item('atencao', `Há ${files(count)}, que não rodaram`, 'O Django não abre: veja o motivo em Projeto')];
    }
    const usesPytest = pytest && (kind === 'python' || fs.existsSync(path.join(dir, 'pytest.ini')) || /\[tool\.pytest/.test(read(path.join(dir, 'pyproject.toml'))) || /\[tool:pytest\]/.test(read(path.join(dir, 'setup.cfg'))));
    if (!usesPytest && kind === 'python' && fs.existsSync(path.join(dir, 'pytest.ini'))) return [item('atencao', `Há ${files(count)}, mas o pytest não está instalado no ambiente`, 'No ambiente do projeto: pip install pytest')];
    const args = usesPytest ? ['-m', 'pytest', '-q', '-p', 'no:cacheprovider'] : kind === 'django' ? ['manage.py', 'test', '--noinput'] : ['-m', 'unittest', 'discover'];
    return [finish(await exec(python.exe, args, { cwd: dir, env }), 'python')];
  }
  if (kind === 'php' && !fs.existsSync(path.join(dir, 'vendor/bin/phpunit'))) return [item('atencao', `Há ${files(count)}, mas faltam as dependências`, 'Na pasta do projeto: composer install')];
  if (!TOOL[kind] || (process.platform === 'win32' && kind === 'maven')) return [item('info', `Há ${files(count)}, que não rodo daqui`, `Na pasta do projeto: ${MANUAL[kind]}`)];
  const [tool, args] = TOOL[kind];
  return [finish(await exec(tool, args, { cwd: dir }), tool)];
}
