import { describe, test, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import http from 'node:http';
import { generateWithLocal, getLocalAIConfig, listLocalModels } from '../src/ai/local.js';

let server;
let config;
let seen;
let reply;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      const [status, data] = reply(seen.at(-1));
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  config = { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'nvidia/modelo', key: 'k' };
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => { seen = []; });
const content = (text) => [200, { choices: [{ message: { content: text } }] }];

describe('servidor local compatível com OpenAI', () => {
  test('manda o pedido e tira o raciocínio da resposta', async () => {
    reply = () => content('<think>hum</think>\n{"tipo":"nada"}');
    expect(await generateWithLocal('oi', { config, json: true })).toBe('{"tipo":"nada"}');
    expect(seen[0]).toMatchObject({ url: '/v1/chat/completions', auth: 'Bearer k', body: { model: 'nvidia/modelo', response_format: { type: 'json_object' } } });
  });

  test('servidor que não aceita response_format: tenta sem', async () => {
    reply = ({ body }) => (body.response_format ? [400, { error: 'x' }] : content('ok'));
    expect(await generateWithLocal('oi', { config, json: true })).toBe('ok');
  });

  test('erro e resposta vazia são erros, e o status chega a quem chama', async () => {
    reply = () => [429, { error: 'cota' }];
    await expect(generateWithLocal('oi', { config })).rejects.toMatchObject({ status: 429 });
    reply = () => content('');
    await expect(generateWithLocal('oi', { config })).rejects.toThrow('não devolveu texto');
  });

  test('lista os modelos', async () => {
    reply = () => [200, { data: [{ id: 'a' }, { id: 'b' }] }];
    expect(await listLocalModels(config)).toEqual(['a', 'b']);
  });
});

test('só o endereço ganha /v1; caminho informado é respeitado', () => {
  const base = (u) => getLocalAIConfig({ JARVIS_AI_BASE_URL: u }).baseUrl;
  expect(base('http://127.0.0.1:8082')).toBe('http://127.0.0.1:8082/v1');
  expect(base('http://127.0.0.1:8082/')).toBe('http://127.0.0.1:8082/v1');
  expect(base('http://127.0.0.1:8082/api/v2')).toBe('http://127.0.0.1:8082/api/v2');
});

test('sem modelo definido, escolhe um rápido uma vez só', async () => {
  const fast = 'claude-3-freecc-no-thinking/open_router/nvidia/nemotron-3.5-lightning:free';
  reply = ({ url }) => (url.endsWith('/models') ? [200, { data: [{ id: 'enorme' }, { id: fast }] }] : content('ok'));
  for (let i = 0; i < 2; i++) await generateWithLocal('oi', { config: { ...config, model: '' } });
  expect(seen.filter((s) => s.url.endsWith('/models'))).toHaveLength(1);
  expect(seen.at(-1).body.model).toBe(fast);
});

test('configuração: https obrigatório fora deste computador', () => {
  expect(getLocalAIConfig({})).toBeNull();
  expect(getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://localhost:8000/v1/', JARVIS_AI_MODEL: 'm' })).toEqual({ baseUrl: 'http://localhost:8000/v1', model: 'm', key: '' });
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://exemplo.com/v1' })).toThrow('https');
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://localhost.exemplo.com' })).toThrow('https');
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'abc' })).toThrow('endereço válido');
});
