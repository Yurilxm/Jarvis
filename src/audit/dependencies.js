import fs from 'node:fs';
import path from 'node:path';
import { installedPython, projectPython } from './stack.js';

/**
 * Falhas conhecidas nas dependências de um projeto que não é Node, pela base
 * pública OSV (osv.dev, do Google). Vão só nomes e versões de pacotes, como faz
 * o npm audit; nada do código.
 */
const OSV = 'https://api.osv.dev/v1';
const MAX_PACKAGES = 900;
const MAX_DETAILS = 60;
/** O PowerShell antigo grava "pip freeze > requirements.txt" em UTF-16. */
const read = (file) => {
  try {
    const buf = fs.readFileSync(file);
    return buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le').slice(1) : buf.toString('utf-8').replace(/^\uFEFF/, '');
  } catch { return ''; }
};

/** @returns {{ ecosystem: string, packages: { name: string, version: string }[], loose: number }} `loose`: sem versão fixa e sem ambiente para saber qual é */
export function listPackages({ kind, dir }, root = dir) {
  const uniq = (l) => [...new Map(l.map((p) => [`${p.name}@${p.version}`, p])).values()].slice(0, MAX_PACKAGES);
  if (kind === 'python' || kind === 'django') {
    const env = projectPython(dir, root);
    const installed = new Map((env ? installedPython(env.site) : []).map((p) => [p.name, p.version]));
    const files = fs.readdirSync(dir).filter((f) => /^requirements[\w.-]*\.txt$/.test(f));
    const packages = [];
    let loose = 0;
    const toml = read(path.join(dir, 'pyproject.toml')).match(/^dependencies\s*=\s*\[([\s\S]*?)^\s*\]/m)?.[1] ?? '';
    const lines = [...files.flatMap((f) => read(path.join(dir, f)).split(/\r?\n/)), ...[...toml.matchAll(/["']([^"'\n]+)["']/g)].map((m) => m[1])];
    for (const line of lines) {
      const m = line.trim().match(/^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(?:(==)\s*([\w.!+-]+))?(?=\s*(?:[;#<>=~!,]|$))/);
      if (!m) continue; // comentário, opção ou endereço
      const name = m[1].replace(/[_.]+/g, '-').toLowerCase();
      const version = m[3] ?? installed.get(name);
      if (version) packages.push({ name, version }); else loose++;
    }
    return { ecosystem: 'PyPI', packages: uniq(packages), loose, missing: !files.length && !/^\[project\]|^\[tool\.poetry/m.test(read(path.join(dir, 'pyproject.toml'))) && !fs.existsSync(path.join(dir, 'Pipfile')) };
  }
  if (kind === 'php') {
    let lock = {};
    try { lock = JSON.parse(read(path.join(dir, 'composer.lock'))); } catch { /* sem trava de versões */ }
    return { ecosystem: 'Packagist', packages: uniq((lock.packages ?? []).map((p) => ({ name: p.name, version: String(p.version).replace(/^v/, '') }))), loose: lock.packages ? 0 : 1 };
  }
  if (kind === 'rust') return { ecosystem: 'crates.io', packages: uniq([...read(path.join(dir, 'Cargo.lock')).matchAll(/name = "([^"]+)"\r?\nversion = "([^"]+)"\r?\nsource = /g)].map(([, name, version]) => ({ name, version }))), loose: 0 };
  if (kind === 'go') return { ecosystem: 'Go', packages: uniq([...read(path.join(dir, 'go.mod')).matchAll(/^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/\S+)\s+v(\S+)/gm)].map(([, name, version]) => ({ name, version }))), loose: 0 };
  return { ecosystem: '', packages: [], loose: 0 };
}

const newer = (a, b) => { const [x, y] = [a, b].map((v) => String(v).split(/[.+-]/).map((n) => Number.parseInt(n, 10) || 0)); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
const SEVERITY = { CRITICAL: 3, HIGH: 2, MODERATE: 1, MEDIUM: 1, LOW: 0 };

/** @returns {Promise<{ name: string, version: string, total: number, severity: string, fixed: string|null }[]>} do mais grave para o menos */
export async function knownVulnerabilities({ ecosystem, packages }, { get = fetch } = {}) {
  const post = async (url, body) => { const r = await get(url, { ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`A base de falhas respondeu ${r.status}`); return r.json(); };
  const { results = [] } = await post(`${OSV}/querybatch`, { queries: packages.map((p) => ({ package: { name: p.name, ecosystem }, version: p.version })) });
  if (results.length !== packages.length) throw new Error('A base de falhas devolveu uma resposta incompleta');
  const hits = packages.map((p, i) => ({ ...p, ids: (results[i]?.vulns ?? []).map((v) => v.id) })).filter((p) => p.ids.length);
  const ids = [...new Set(hits.flatMap((h) => h.ids))].slice(0, MAX_DETAILS);
  const details = new Map(await Promise.all(ids.map(async (id) => [id, await post(`${OSV}/vulns/${encodeURIComponent(id)}`).catch(() => null)])));
  return hits.map(({ ids: mine, name, version }) => {
    const known = mine.map((id) => details.get(id)).filter(Boolean);
    // A mesma falha aparece com vários números (GHSA, PYSEC, CVE): conta uma vez
    const groups = [];
    for (const id of mine) { const all = new Set([id, ...(details.get(id)?.aliases ?? [])]); const same = groups.find((g) => [...all].some((x) => g.has(x))); if (same) all.forEach((x) => same.add(x)); else groups.push(all); }
    const severity = known.map((d) => d.database_specific?.severity).filter((s) => s in SEVERITY).sort((a, b) => SEVERITY[b] - SEVERITY[a])[0] ?? '';
    // Para cada falha, a menor correção acima da versão usada; vale a maior delas
    const fixes = known.map((d) => (d.affected ?? []).filter((a) => a.package?.name?.toLowerCase() === name.toLowerCase()).flatMap((a) => (a.ranges ?? []).filter((r) => r.type !== 'GIT').flatMap((r) => r.events ?? [])).map((e) => e.fixed).filter((f) => f && newer(f, version) > 0).sort(newer)[0]).filter(Boolean).sort(newer);
    return { name, version, total: groups.length, severity, fixed: fixes.at(-1) ?? null };
  }).sort((a, b) => (SEVERITY[b.severity] ?? -1) - (SEVERITY[a.severity] ?? -1) || b.total - a.total);
}

export const SEVERITY_PT = { CRITICAL: 'crítica', HIGH: 'alta', MODERATE: 'média', MEDIUM: 'média', LOW: 'baixa', critical: 'crítica', high: 'alta', moderate: 'média', low: 'baixa', info: 'informativa' };
