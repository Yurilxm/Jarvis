import fs from 'node:fs';
import path from 'node:path';

/** O que não deveria estar no Git, e o básico que falta. Só consulta. */
const SECRET_FILE = /(^|\/)(\.env(\.(?!example|sample|template|dist|exemplo)[\w-]+)?|id_rsa|id_ed25519|.*\.(pem|p12|pfx|keystore|jks)|credentials\.json|service-account.*\.json)$/i;
const DATABASE = /\.(sqlite3?|db|mdb)$/i;
const HEAVY = /(^|\/)(node_modules|venv|\.venv|__pycache__|\.gradle|\.next)\//;

export async function checkRepository({ cwd, exec, item }) {
  const git = async (...args) => exec('git', args, { cwd, timeout: 30000 });
  const tracked = await git('ls-files', '-z');
  const found = [];
  const some = (l) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` e mais ${l.length - 5}` : ''}`;
  if (!tracked.ok) found.push(item('atencao', 'O projeto não está no Git', 'Sem ele não há histórico para voltar atrás. Na pasta: jarvis init'));
  else {
    const list = tracked.saida.split('\0').map((f) => f.trim()).filter(Boolean);
    // Um certificado dentro do venv é da biblioteca, não uma senha
    const own = list.filter((f) => !HEAVY.test(f));
    const secrets = own.filter((f) => SECRET_FILE.test(f));
    const banks = own.filter((f) => DATABASE.test(f));
    const heavy = [...new Set(list.map((f) => f.match(HEAVY)?.[2]).filter(Boolean))];
    if (secrets.length) found.push(item('erro', 'Arquivo de senha ou chave dentro do Git', `${some(secrets)}\nTire do Git, ponha no .gitignore e troque a senha: ela continua no histórico`));
    if (banks.length) found.push(item('atencao', 'Banco de dados dentro do Git', `${some(banks)}\nPode ter dados de pessoas`));
    if (heavy.length) found.push(item('atencao', 'Pastas geradas dentro do Git', `${heavy.join(', ')}: ponha no .gitignore`));
    const extra = await git('ls-files', '--others', '--exclude-standard', '--directory', '-z');
    const loose = extra.saida.split('\0').map((f) => f.trim()).filter((f) => /(^|\/)(node_modules|venv|\.venv)\/$/.test(f));
    if (loose.length) found.push(item('atencao', 'Falta uma linha no .gitignore', `${some(loose)} aparece como arquivo novo e iria inteiro no próximo commit`));
  }
  if (!fs.readdirSync(cwd).some((f) => /^readme(\.|$)/i.test(f))) found.push(item('atencao', 'Não tem README', 'Para criar: jarvis docs'));
  return found.length ? found : [item('ok', 'Git e arquivos do projeto em ordem')];
}

/** Dependência que falta no ambiente deste computador não é defeito do código. */
export function djangoDown(out, item) {
  const lost = out.match(/No module named '([^'.]+)/)?.[1];
  if (lost) return item('atencao', `O Django não abre: falta "${lost}" no ambiente deste computador`, 'No ambiente do projeto: pip install -r requirements.txt');
  return item('erro', 'O Django não abriu', out.trim().split('\n').slice(-3).join('\n').slice(0, 500));
}

/** Só leitura: o próprio Django diz o que falta para ir ao ar e se há modelo sem migração. */
export async function checkDjango({ dir, python, exec, item }) {
  if (!python) return [];
  const env = { PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' };
  const run = (...args) => exec(python.exe, ['manage.py', ...args], { cwd: dir, timeout: 60000, env });
  const [deploy, migrations] = await Promise.all([run('check', '--deploy'), run('makemigrations', '--check', '--dry-run')]);
  const found = [];
  if (!/System check identified/.test(deploy.saida)) return [djangoDown(deploy.saida, item)];
  if (/^\s*(Migrations for|- (Create|Add|Alter|Remove|Delete|Rename))/m.test(migrations.saida)) found.push(item('atencao', 'Há mudança em modelo sem migração', migrations.saida.trim().split('\n').slice(0, 6).join('\n')));
  const ids = [...deploy.saida.matchAll(/\((security\.W\d+)\) ([^\n]+)/g)].map((m) => m[2].split(/(?<=\.)\s/)[0]);
  if (ids.length) found.push(item('info', `Com a configuração deste computador, o Django lista ${ids.length} ${ids.length === 1 ? 'ajuste' : 'ajustes'} para produção`, `${ids.slice(0, 6).join('\n')}\nSe a produção usa outra configuração, confira lá`));
  return found.length ? found : [item('ok', 'O Django não vê problema na configuração')];
}
