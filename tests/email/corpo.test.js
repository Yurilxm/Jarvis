import { describe, test, expect } from '@jest/globals';
import { extractBody, htmlToText } from '../../src/email/body.js';

const raw = (s) => Buffer.from(s.replace(/\n/g, '\r\n'), 'utf-8').toString('latin1');

describe('corpo do e-mail', () => {
  test('texto em quoted-printable e latin1', () => {
    expect(extractBody(raw('Content-Type: text/plain; charset=iso-8859-1\nContent-Transfer-Encoding: quoted-printable\n\nOl=E1, a=\nmigo')).text).toBe('Olá, amigo');
  });

  test('multipart aninhado: prefere texto, lista anexo, ignora imagem', () => {
    const b64 = Buffer.from('Reunião às 10h. '.repeat(8)).toString('base64');
    const mail = raw(`Content-Type: multipart/mixed; boundary="A"\n\nprólogo\n--A\nContent-Type: multipart/alternative; boundary=B\n\n--B\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n${b64}\n--B\nContent-Type: text/html\n\n<p>html</p>\n--B--\n--A\nContent-Type: application/pdf; name="x.pdf"\nContent-Disposition: attachment; filename="=?UTF-8?Q?or=C3=A7amento.pdf?="\n\nAAAA\n--A--\nfim`);
    const r = extractBody(mail);
    expect(r.text).toMatch(/^Reunião às 10h/);
    expect(r.text).not.toMatch(/html|AAAA|prólogo|fim/);
    expect(r.attachments).toEqual(['orçamento.pdf']);
  });

  test('HTML vira texto: sem script, estilo, imagem nem rastreamento; link mostra o destino real', () => {
    const t = extractBody(raw('Content-Type: text/html; charset=utf-8\n\n<style>p{}</style><script>alert(1)</script><p>Ol&aacute; &amp; bem-vindo&nbsp;!</p><ul><li>um<li>dois</ul><img src="https://rastreia.example/p.gif?id=1"><a href="https://golpe.example/x?token=abc">www.banco.com.br</a>')).text;
    expect(t).toContain('Olá & bem-vindo !');
    expect(t).toContain('• um\n• dois');
    expect(t).toContain('www.banco.com.br [link: golpe.example]');
    expect(t).not.toMatch(/alert|rastreia|token|p\{/);
  });

  test('destino com usuário falso e entidades inválidas', () => {
    expect(htmlToText('<a href="https://banco.com@golpe.example/">x</a>')).toContain('[link: golpe.example]');
    expect(htmlToText('&#0;&#xD800;&#x1F600;&constructor;')).toBe('😀&constructor;');
  });

  test('link com aspas, sem texto ou com outro protocolo', () => {
    expect(htmlToText('<a class="b" href=\'https://a.example/x\'>Ver <b>já</b></a>')).toBe('Ver já [link: a.example] ');
    expect(htmlToText('<a href="https://a.example"><img src=x></a>')).toBe('');
    expect(htmlToText('<a href="javascript:alert(1)">x</a> 1 < 2')).toBe('x 1 < 2');
  });

  test('caracteres invisíveis e que invertem o texto somem; mensagem quebrada não derruba', () => {
    expect(extractBody(raw('\n\u202Eoi\u200B\u200C')).text).toBe('oi');
    expect(extractBody('').text).toBe('');
    expect(extractBody(raw('Content-Type: multipart/mixed; boundary=A\n\n--A\nContent-Type: text/plain\n\ncortad')).text).toBe('cortad');
    let deep = 'Content-Type: text/plain\n\nfim';
    for (let i = 0; i < 50; i++) deep = `Content-Type: multipart/mixed; boundary=b${i}\n\n--b${i}\n${deep}\n--b${i}--`;
    expect(extractBody(raw(deep)).text).toBe('');
  });

  test('HTML hostil enorme não trava', () => {
    const start = Date.now();
    for (const s of ['<a href="', '<style>', '<!--', '<a href=https://a.b/>x', '<', '<a', '&', ' ', '=\n', '<a href="' + ' '.repeat(50)]) extractBody(`Content-Type: text/html\n\n${s.repeat(40000)}`);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
