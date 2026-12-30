/**
 * Setup global dos testes — evita process.exit do env.js / github client.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sempre uma pasta só do teste, mesmo que ele esqueça: os dados da pessoa ficam em ~/.jarvis-dev
process.env.JARVIS_DEV_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-teste-'));
const pasta = process.env.JARVIS_DEV_DIR;
process.once('exit', () => fs.rmSync(pasta, { recursive: true, force: true }));
// A pasta de contexto da pessoa também não entra nos testes
process.env.JARVIS_CONTEXTO_DIR = path.join(pasta, 'contexto-ia');
// Nenhum teste abre janela, digita ou fecha programa de quem está usando o computador
process.env.JARVIS_SEM_JANELAS = '1';
// Favoritos de mentira: os do Chrome de quem roda o teste mudariam o resultado
process.env.JARVIS_FAVORITOS = path.join(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/i, '')), 'helpers', 'favoritos.json');
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-gemini-key-for-jest';
process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
process.env.GITHUB_TOKEN = process.env.GITHUB_TOKEN || 'gho_test_token_for_jest_123456789012';
process.env.JIRA_DOMAIN = process.env.JIRA_DOMAIN || 'example.atlassian.net';
process.env.JIRA_EMAIL = process.env.JIRA_EMAIL || 'dev@example.com';
process.env.JIRA_API_TOKEN = process.env.JIRA_API_TOKEN || 'jira-test-token';
process.env.GEMINI_DAILY_LIMIT = process.env.GEMINI_DAILY_LIMIT || '20';
process.env.GEMINI_WARNING_THRESHOLD = process.env.GEMINI_WARNING_THRESHOLD || '15';
