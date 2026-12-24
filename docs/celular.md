# Jarvis no celular: levantamento e arquitetura

Estado: a **etapa 0** (avisos pelo PhoneBox) está pronta e desligada por padrão. O resto é proposta. O painel do Jarvis continua acessível só neste computador (`127.0.0.1`).

## Preciso do cabo USB?

**Não.** Nem para a etapa 0, nem para as seguintes. O USB só serviria para o PhoneBox instalar o aplicativo sozinho e acender a tela, e exigiria ativar a depuração USB, que dá ao computador muito controle sobre o telefone. Sem cabo, a depuração fica desligada.

## Avaliação do PhoneBox

[PhoneBox](https://github.com/ersinkoc/phonebox) mostra um painel no Android com dados do computador. Avaliado em 24/12/2026 pela documentação do projeto; não foi instalado nem testado aqui.

| Ponto | Avaliação |
|---|---|
| Encaixe | Bom para **avisos e números**: tem um endereço local que recebe valores e notificações de outros programas |
| Licença e custo | MIT, grátis, sem conta nem nuvem |
| Conexão | USB, Wi-Fi pareado por QR ou Tailscale. O Wi-Fi vem desligado |
| Conversa com o Jarvis | Não tem. Para perguntar pelo celular ainda seria preciso o desenho próprio, abaixo |
| Atenção | O programa para Windows ainda não é assinado, então o SmartScreen pode avisar. O autor alerta para um site falso com minerador: baixe só das *releases* do repositório |
| Atenção | Ele também faz muito mais que mostrar dados (atalhos, controle do computador, aprovar pedidos de agentes). Deixe essas funções **desligadas** |

**Decisão sugerida:** usar o PhoneBox só para avisos e contagens, e manter o protocolo próprio para consultas, se ainda fizer falta.

## Etapa 0: avisos no celular, sem USB

1. Leia e rode o instalador do repositório oficial no computador, ou baixe o agente das *releases*.
2. No celular, instale o APK da mesma página de *releases*.
3. No computador, abra `http://127.0.0.1:8765`, em **Settings → General → Wi-Fi & Tailscale**, ligue **Let the phone connect without the USB cable**, salve e reinicie o agente.
4. Clique em **Pair a phone over Wi-Fi**, leia o QR code no celular e confira o código.
5. No editor de páginas, adicione widgets **Pushed value** com as chaves `jarvis-emails`, `jarvis-tarefas` e `jarvis-atencao`, e um widget **Notifications**.
6. No terminal: `jarvis celular testar`. Se o aviso chegar, `jarvis celular ligar` e reabra o painel.

Fora de casa, instale o Tailscale nos dois aparelhos; o PhoneBox oferece esse endereço também. Não use o Funnel.

O Jarvis envia só contagens e "Chegou 1 e-mail importante", sem assunto, remetente ou título, e só enquanto o painel está aberto. Não recebe nada do celular. Os números somem após 15 minutos sem atualização. Para parar: `jarvis celular desligar`.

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

## O que já está pronto no código

- `src/companion.js`: o contrato da primeira etapa. A lista de consultas permitidas tem só `resumo`, que leva contagens, sem assunto, remetente ou título, porque pode aparecer na tela bloqueada:

```json
{ "versao": 1, "em": 0, "email": { "naoLidos": 0, "importantes": 0, "sincronizadoEm": 0 }, "tarefas": { "ativas": 0 }, "hoje": { "atencao": 0 } }
```

- `src/email/watch.js`: descobre e-mails importantes novos. Hoje avisa no Windows por `src/utils/notify.js`; o aviso ao celular entra no mesmo ponto (`startRoutine`, em `src/commands/painel.js`).

- `src/phonebox.js`: envia essas contagens ao PhoneBox deste computador, depois de `jarvis celular ligar`.

Nenhum deles abre porta. Mudança incompatível no formato aumenta `versao`.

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
