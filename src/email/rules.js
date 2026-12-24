import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { dataPath } from '../config/paths.js';

export const DEFAULT_RULES = Object.freeze({ importante: {}, normal: {}, lixo: {} });

export const rulesPath = () => dataPath('email-rules.yaml');

const TEMPLATE = `# Regras do "jarvis email clean". Valem antes da classificação automática.
#
# remetentes: endereço exato (ana@exemplo.com) ou domínio (exemplo.com, que
#             inclui mkt.exemplo.com).
# assuntos:   trecho do assunto, sem diferenciar maiúsculas nem acentos.
#
# Se um e-mail combinar com mais de uma categoria, "importante" vence, depois
# "normal". Apague o # da frente para ativar uma linha.

importante:
  remetentes:
    # - minha-empresa.com.br
  assuntos:
    # - rematrícula

normal:
  remetentes:
    # - github.com
  assuntos:

lixo:
  remetentes:
    # - loja-que-eu-nao-leio.com
  assuntos:
    # - vaga recomendada
`;

/** Cria o arquivo de exemplo, sem tocar em um que já exista. @returns {boolean} true se criou */
export function createRulesFile(file = rulesPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, TEMPLATE, { encoding: 'utf-8', flag: 'wx' });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

/**
 * Lê as regras da pessoa. Arquivo ausente vale como vazio; arquivo com erro
 * interrompe, porque ignorá-lo classificaria errado sem ninguém perceber.
 */
export function loadRules(file = rulesPath()) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return DEFAULT_RULES;
    throw err;
  }
  const fail = (why) => { throw new Error(`Erro em ${file}: ${why}`); };
  let data;
  try {
    data = parse(text) ?? {};
  } catch (err) {
    return fail(err.message.split('\n')[0]);
  }
  if (typeof data !== 'object' || Array.isArray(data)) fail('o arquivo precisa ter as categorias importante, normal e lixo.');

  const rules = { importante: {}, normal: {}, lixo: {} };
  for (const [category, value] of Object.entries(data)) {
    if (!Object.hasOwn(rules, category)) fail(`categoria desconhecida "${category}". Use importante, normal ou lixo.`);
    for (const [field, list] of Object.entries(value ?? {})) {
      if (field !== 'remetentes' && field !== 'assuntos') fail(`"${field}" em ${category}. Use remetentes ou assuntos.`);
      if (list === null) continue;
      if (!Array.isArray(list)) fail(`${category}.${field} precisa ser uma lista, com "- " em cada linha.`);
      rules[category][field] = list.filter((v) => v !== null).map(String);
    }
  }
  return rules;
}
