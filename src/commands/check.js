import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askAI } from '../ai/client.js';
import {
  printBanner,
  printBox,
  info,
  success,
  warn,
  error,
  dim,
  blank,
  spinner,
  chalk,
} from '../ui.js';

const SCAN_IGNORE = [
  '**/.git/**', '**/node_modules/**', '**/venv/**', '**/.venv/**', '**/__pycache__/**',
  '**/migrations/**', '**/staticfiles/**', '**/media/**', '**/dist/**', '**/coverage/**',
  '**/*.jpg', '**/*.jpeg', '**/*.png', '**/*.gif', '**/*.ico', '**/*.webp', '**/*.woff*', '**/*.ttf', '**/*.eot',
  '**/*.zip', '**/*.onnx', '**/*.bin', '**/package-lock.json',
];

/**
 * Executa um comando e devolve o stdout mesmo com exit code 1, que é como
 * npm audit e secretlint sinalizam que ENCONTRARAM algo.
 */
function captureFindings(command, options) {
  try {
    return execSync(command, options);
  } catch (err) {
    const stdout = String(err.stdout || '').trim();
    if (stdout) return stdout;
    throw err;
  }
}

/**
 * Achata a saída JSON do secretlint: um item por segredo encontrado.
 * O conteúdo do arquivo (sourceContent) é descartado de propósito.
 * @param {string} raw
 * @returns {{ filePath: string, line: number|null, message: string, ruleId: string }[]}
 */
export function parseSecretlintOutput(raw) {
  const files = JSON.parse(raw);
  return files.flatMap((file) => (file.messages || []).map((m) => ({
    filePath: file.filePath,
    line: m.loc?.start?.line ?? null,
    message: m.messageId || 'segredo detectado',
    ruleId: String(m.ruleId || '').split('/').pop(),
  })));
}

/** @param {{ noAi?: boolean }} [opts] - noAi: só as ferramentas, sem mandar os achados à IA */
export async function runCheck({ noAi = false } = {}) {
  printBanner();
  info('Executando verificações de segurança...\n');

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const cwd = process.cwd();
  const hasPackageJson = fs.existsSync(path.join(cwd, 'package.json'));
  
  // Caminho absoluto para o binário do secretlint no Jarvis
  const jarvisRoot = path.resolve(__dirname, '..', '..');
  const secretlintBin = path.join(jarvisRoot, 'node_modules', '.bin', 'secretlint');
  const secretlintCmd = process.platform === 'win32' ? `${secretlintBin}.cmd` : secretlintBin;
  
  // Caminho absoluto para a regra recomendada
  const rulesPath = path.join(jarvisRoot, 'node_modules', '@secretlint', 'secretlint-rule-preset-recommend');
  
  let toolOutputs = '';

  // 1. npm audit (apenas em projetos Node.js)
  if (hasPackageJson) {
    const spinAudit = spinner('Executando npm audit...');
    spinAudit.start();
    try {
      const auditOutput = captureFindings('npm audit --json', { encoding: 'utf-8', stdio: 'pipe', cwd, maxBuffer: 20 * 1024 * 1024 });
      const auditJson = JSON.parse(auditOutput);
      if (auditJson.error) throw new Error(auditJson.error.summary || 'npm audit falhou');
      if (auditJson.vulnerabilities && Object.keys(auditJson.vulnerabilities).length > 0) {
        toolOutputs += `\n\n### npm audit (vulnerabilidades em dependências)\n`;
        for (const [pkg, details] of Object.entries(auditJson.vulnerabilities)) {
          toolOutputs += `- **${pkg}** (${details.severity}): ${details.title || details.name}\n`;
          if (details.via && Array.isArray(details.via)) {
            for (const via of details.via) {
              if (typeof via === 'object' && via.title) {
                toolOutputs += `  - ${via.title}\n`;
              }
            }
          }
        }
        spinAudit.succeed(`${Object.keys(auditJson.vulnerabilities).length} vulnerabilidades encontradas.`);
      } else {
        spinAudit.succeed('Nenhuma vulnerabilidade conhecida encontrada.');
        toolOutputs += '\n\n### npm audit\nNenhuma vulnerabilidade conhecida em dependências.';
      }
    } catch (err) {
      spinAudit.fail('Falha ao executar npm audit. O projeto pode não ter dependências instaladas.');
      toolOutputs += '\n\n### npm audit\nFalha na execução.';
    }
  }

  // 2. secretlint (scanner de segredos)
  const spinSecret = spinner('Executando scanner de segredos (secretlint)...');
  spinSecret.start();
  
  // Configuração temporária fora do projeto analisado (o comando é somente leitura).
  const userConfigPath = path.join(cwd, '.secretlintrc.json');
  const userIgnorePath = path.join(cwd, '.secretlintignore');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-check-'));

  try {
    let configPathToUse = userConfigPath;
    if (!fs.existsSync(userConfigPath)) {
      configPathToUse = path.join(tempDir, 'secretlintrc.json');
      fs.writeFileSync(configPathToUse, JSON.stringify({ rules: [{ id: rulesPath }] }), 'utf-8');
    }

    let ignorePathToUse = userIgnorePath;
    if (!fs.existsSync(userIgnorePath)) {
      ignorePathToUse = path.join(tempDir, 'secretlintignore');
      fs.writeFileSync(ignorePathToUse, SCAN_IGNORE.join('\n'), 'utf-8');
    }

    let rawOutput;
    let realFailure = false;
    let failureDetail = '';

    try {
      rawOutput = captureFindings(`"${secretlintCmd}" "**/*" --format json --secretlintrc "${configPathToUse}" --secretlintignore "${ignorePathToUse}"`, {
        encoding: 'utf-8',
        stdio: 'pipe',
        cwd,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      });
    } catch (execErr) {
      realFailure = true;
      failureDetail = execErr.stderr || execErr.message || 'motivo desconhecido';
    }

    if (realFailure) {
      spinSecret.fail('Scanner de segredos não pôde ser executado.');
      toolOutputs += `\n\n### secretlint\nFalha real na execução (não foi possível verificar segredos): ${failureDetail}`;
    } else {
      try {
        const realFindings = rawOutput.trim() ? parseSecretlintOutput(rawOutput) : [];
        
        if (realFindings.length > 0) {
          toolOutputs += `\n\n### secretlint (possíveis segredos no código)\n`;
          for (const finding of realFindings) {
            toolOutputs += `- **${path.relative(cwd, finding.filePath)}${finding.line ? `:${finding.line}` : ''}**: ${finding.message} (regra: ${finding.ruleId})\n`;
          }
          spinSecret.warn(`${realFindings.length} segredos ou chaves expostas encontrados.`);
        } else {
          spinSecret.succeed('Nenhum segredo ou chave exposta encontrada.');
          toolOutputs += '\n\n### secretlint\nNenhum segredo ou chave exposta encontrado.';
        }
      } catch (parseErr) {
        spinSecret.fail('Erro ao processar resultados do scanner.');
        toolOutputs += '\n\n### secretlint\nErro ao analisar a saída da ferramenta.';
      }
    }
  } catch (err) {
    spinSecret.fail('Scanner de segredos não pôde ser executado.');
    toolOutputs += `\n\n### secretlint\nFalha na execução: ${err.message}`;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  // Os achados aparecem mesmo que a IA esteja fora do ar.
  blank();
  printBox(toolOutputs.trim(), { title: 'achados', borderColor: 'yellow' });

  if (!hasPackageJson) dim('  Dependências não verificadas: só projetos com package.json são cobertos.');
  if (noAi) {
    info('Checagem automática concluída, sem IA. Ela não substitui uma auditoria.');
    return;
  }

  // Montar prompt para a IA contextualizar os achados
  const prompt = `Você é um especialista em segurança de software. 
Recebi os seguintes resultados de ferramentas de verificação automática no meu projeto:

${toolOutputs}

Com base APENAS nesses resultados, explique em português claro:
1. Quais são os riscos mais importantes e por quê.
2. Se algum dos achados parece ser um falso positivo.
3. Ações recomendadas para resolver os problemas (priorize os mais críticos).

Regras:
- Não sugira ferramentas adicionais.
- Não faça diagnósticos sem base nos dados fornecidos.
- Se não houver achados, diga que está tudo limpo.`;

  const spinAI = spinner('Consultando a IA para explicar os resultados...');
  spinAI.start();
  try {
    const analysis = await askAI(prompt);
    spinAI.succeed('Análise concluída!');

    blank();
    printBox(analysis, { title: '🔒 Resultados da Verificação de Segurança', borderColor: 'cyan' });
    
    // Aviso obrigatório
    blank();
    warn('Aviso importante:');
    dim('Esta análise é baseada em ferramentas automatizadas (npm audit, secretlint) e IA.');
    dim('Ela NÃO substitui uma auditoria de segurança profissional, especialmente em projetos');
    dim('que processam pagamentos ou dados sensíveis de clientes.');
    blank();
  } catch (err) {
    spinAI.fail('Erro ao comunicar com a IA');
    error(err.message);
  }
}