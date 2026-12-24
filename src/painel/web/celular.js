'use strict';
document.getElementById('parear').onsubmit = async (evento) => {
  evento.preventDefault();
  const erro = document.getElementById('erro');
  erro.textContent = '';
  try {
    const res = await fetch('/celular/parear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo: document.getElementById('codigo').value, nome: document.getElementById('nome').value }),
    });
    if (res.ok) { location.replace('/'); return; }
    erro.textContent = (await res.json()).erro;
  } catch { erro.textContent = 'Perdi o contato com o computador. Confira o cabo ou a rede.'; }
};
