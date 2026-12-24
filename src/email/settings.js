import '../config/env.js'; // carrega ~/.jarvis-dev/.env

export const YAHOO_IMAP = { host: 'imap.mail.yahoo.com', port: 993, secure: true };

/**
 * Credenciais do Yahoo, só de variáveis de ambiente.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ user: string, pass: string }}
 */
export function getEmailCredentials(env = process.env) {
  const user = (env.YAHOO_EMAIL || '').trim();
  const pass = (env.YAHOO_APP_PASSWORD || '').replace(/\s/g, ''); // o Yahoo mostra em blocos
  const missing = [!user && 'YAHOO_EMAIL', !pass && 'YAHOO_APP_PASSWORD'].filter(Boolean);
  if (missing.length) {
    throw new Error(`Falta configurar ${missing.join(' e ')} em ~/.jarvis-dev/.env. Use uma senha de app do Yahoo, não a senha da conta.`);
  }
  return { user, pass };
}
