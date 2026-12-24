import { isIgnored, filterIgnoredFiles, loadIgnore } from '../config/ignore.js';

// Padrões de conteúdo suspeito no diff (segunda camada, após o ignore de arquivos)
const SENSITIVE_PATTERNS = [
  // Bloco inteiro da chave; se o END não estiver no trecho, remove as linhas base64.
  /-----BEGIN[^\n]*PRIVATE KEY-----[\s\S]*?-----END[^\n]*PRIVATE KEY-----/g,
  /-----BEGIN[^\n]*PRIVATE KEY-----(?:\r?\n[+\- ]?[A-Za-z0-9+/=]{16,})*/g,
  /(api_key|apikey|api-key)\s*[=:]\s*['"][A-Za-z0-9_\-]{20,}['"]/gi,
  /(secret|token|password)\s*[=:]\s*['"][^'"\n]+['"]/gi,
  // Formato .env / YAML, sem aspas: MINHA_SENHA=valor
  /\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|SENHA|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*[ \t]*=[ \t]*(?!process\.env|import\.meta|os\.)[^\s'"$`(){}\[\];,]{12,}/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:[^\s@/'"]+@/gi, // usuário:senha em URL
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bAKIA[A-Z0-9]{16}\b/g,
  /\bATATT[A-Za-z0-9_\-=]{20,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/g,
  /AQ\.[A-Za-z0-9_\-]{20,}/g,
];

/**
 * Verifica se um caminho de arquivo é sensível / ignorado.
 * @param {string} filePath
 * @returns {boolean}
 */
export function isSensitiveFile(filePath) {
  return isIgnored(filePath);
}

/**
 * Remove trechos com conteúdo sensível do diff.
 *
 * @param {string} diffContent
 * @returns {{ sanitized: string, warnings: string[] }}
 */
export function sanitizeDiff(diffContent) {
  const warnings = [];
  let sanitized = String(diffContent ?? '');

  for (const pattern of SENSITIVE_PATTERNS) {
    // Todos os padrões são globais: trocar só a primeira ocorrência deixaria
    // os demais segredos seguirem para a IA.
    const next = sanitized.replace(pattern, '[REMOVIDO - CONTEÚDO SENSÍVEL]');
    if (next !== sanitized) {
      warnings.push(`Conteúdo sensível detectado e removido (padrão: ${pattern})`);
      sanitized = next;
    }
  }

  return { sanitized, warnings };
}

/**
 * Filtra arquivos ignorados / sensíveis da lista.
 * @param {string[]} files
 * @returns {{ safe: string[], blocked: string[], ignoreSource?: string }}
 */
export function filterSensitiveFiles(files) {
  return filterIgnoredFiles(files);
}

export { loadIgnore, filterIgnoredFiles, isIgnored };
