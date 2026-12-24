# Jarvis no celular: levantamento e arquitetura

Estado: **proposta**. Nada aqui está ligado. O painel continua acessível só neste computador (`127.0.0.1`) e recusa pedidos com outro endereço.

## O que o celular faria

O computador continua sendo o Jarvis: é nele que estão os projetos, as credenciais, o Thunderbird e o Whisper. O celular é um controle remoto, sem credenciais nem dados guardados:

1. ver os cartões (e-mail, tarefas, hoje);
2. mandar um pedido escrito ou falado e ler a resposta;
3. receber aviso de e-mail importante e do check-up.

Com o computador desligado, nada disso funciona.

## Opções para conectar

| Opção | Como funciona | A favor | Contra |
|---|---|---|---|
| **Rede privada (Tailscale)** | Os dois aparelhos entram na mesma rede privada; `tailscale serve` leva HTTPS até o painel local | Sem porta aberta no roteador, funciona fora de casa, HTTPS válido (o navegador exige para usar o microfone) | Instalar e entrar com uma conta nos dois aparelhos |
| Bot do Telegram | O Jarvis busca mensagens no Telegram | Avisos prontos, nada para instalar no celular | Pedidos e respostas passam pelos servidores do Telegram |
| Wi-Fi de casa | O painel escutaria na rede local | Sem serviço externo | Qualquer aparelho do Wi-Fi alcança a porta; sem HTTPS o microfone não funciona; não serve fora de casa |
| Endereço público (Funnel, ngrok, porta no roteador) | O painel ficaria na internet | Acesso de qualquer lugar | **Descartada**: expõe um programa que executa comandos no seu computador |

**Recomendação:** Tailscale para o painel. O Telegram pode entrar depois, só para avisos sem conteúdo ("1 e-mail importante"), se você aceitar que o texto passe por lá.

## Desenho proposto

```
celular ──HTTPS, rede privada──► tailscale serve ──► 127.0.0.1:4747 (painel)
                                                       └─ perfil "celular", com menos permissões
```

- **Desligado por padrão.** Só com `jarvis painel --celular`, e só para o endereço exato informado por você.
- **O painel continua em 127.0.0.1.** Quem recebe a rede é o Tailscale. A checagem de `Host` e `Origin` ganha esse único endereço a mais.
- **Pareamento.** O terminal mostra um código de uso único, válido por 2 minutos. O celular recebe uma chave própria, em cookie `HttpOnly`, `Secure` e `SameSite=Strict`. No computador fica só o hash.
- **Aparelhos listados e removíveis**, por exemplo `jarvis celular lista` e `jarvis celular remover <nome>`. Perdeu o aparelho, remove aqui e no Tailscale.
- **Menos permissões que o teclado.** O celular consulta livremente (a mesma lista `READ_ONLY` da voz). O que altera algo pede confirmação no celular, e quarentena, credenciais e apagar branch continuam só no terminal.
- **Limites e registro.** Limite de tentativas no pareamento e registro local de qual aparelho pediu qual comando, sem o texto dos e-mails.
- **Voz.** O navegador grava só enquanto o botão está pressionado e manda o áudio ao Whisper deste computador. O áudio não vai para a IA nem fica salvo.

## Etapas

1. **Somente leitura:** pareamento, lista de aparelhos, cartões e conversa para consultas.
2. **Aplicativo na tela inicial (PWA)** e botão de falar.
3. **Confirmações** pelo celular para ações da lista permitida.
4. **Avisos** com o celular bloqueado (push do navegador ou Telegram).

O layout atual do painel já se adapta à tela do celular, então a etapa 1 é quase toda de segurança e pareamento.

## O que preciso de você antes da etapa 1

- Confirmar o Tailscale e instalar nos dois aparelhos. Confira no site deles se o plano gratuito atende.
- Não ativar o **Funnel**, que é a parte que publica na internet.

Referência: [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
