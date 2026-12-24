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

test('configuração: https obrigatório fora deste computador', () => {
  expect(getLocalAIConfig({})).toBeNull();
  expect(getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://localhost:8000/v1/', JARVIS_AI_MODEL: 'm' })).toEqual({ baseUrl: 'http://localhost:8000/v1', model: 'm', key: '' });
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://exemplo.com/v1' })).toThrow('https');
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'http://localhost.exemplo.com' })).toThrow('https');
  expect(() => getLocalAIConfig({ JARVIS_AI_BASE_URL: 'abc' })).toThrow('endereço válido');
});
