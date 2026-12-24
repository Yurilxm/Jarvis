'use strict';
{
  const $ = (id) => document.getElementById(id);
  const conectar = async () => {
    $('erro').textContent = '';
    try {
      const res = await fetch('/celular/parear', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: $('codigo').value, nome: $('nome').value }),
      });
      if (res.ok) { location.replace('/'); return; }
      $('erro').textContent = (await res.json()).erro;
    } catch { $('erro').textContent = 'Perdi o contato com o computador. Confira o cabo ou a rede.'; }
  };
  $('parear').onsubmit = (evento) => { evento.preventDefault(); conectar(); };
  // Pelo cabo, o computador entrega o código ao aplicativo. Depois do #, não vai em pedido nenhum
  const dados = new URLSearchParams(location.hash.slice(1));
  if (dados.get('nome')) $('nome').value = dados.get('nome');
  if (/^\d{6}$/.test(dados.get('codigo') ?? '')) {
    history.replaceState(null, '', '/celular');
    $('codigo').value = dados.get('codigo');
    conectar();
  }
}
