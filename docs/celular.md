# Jarvis no celular

O aplicativo mostra no Android o mesmo painel do computador: a conversa, os cartões de e-mail, tarefas e projetos, os comandos e as confirmações. O que você faz em um aparece no outro. Só no celular há o botão **Falar**, que responde em voz alta, e **Ver a tela**, que mostra a tela do computador (só para ver).

O Jarvis continua rodando no computador, onde estão os projetos, o Thunderbird e a voz. **O computador precisa estar ligado e com o painel aberto.**

## Instalar com o cabo USB

1. No celular: **Configurações > Sobre o telefone**, toque 7 vezes em **Número da versão**. Depois, em **Opções do desenvolvedor**, ligue **Depuração USB**.
2. Conecte o cabo e toque em **Permitir** no celular.
3. No computador: `jarvis celular instalar`. Ele gera o aplicativo, instala, abre e conecta sozinho, sem digitar código.
4. Se não conectar, ele mostra um código: no aplicativo, toque em **Usar cabo USB** e digite. Também dá para dizer "Jarvis, conecta meu celular".

É preciso ter o JDK 17 e o Android SDK no computador, os mesmos do Veto. Depois, com o cabo conectado e o painel aberto, a ligação volta sozinha. Para parar: `jarvis celular sem-cabo`.

A Depuração USB dá bastante controle a quem conecta o celular em um computador autorizado. Se for usar só o Tailscale, pode desligá-la depois de instalar.

## Usar sem cabo, também fora de casa

1. Instale o [Tailscale](https://tailscale.com) no computador e no celular e entre com a mesma conta.
2. No computador: `jarvis celular tailscale`. Se pedir, autorize o HTTPS na página que ele indicar.
3. No aplicativo, digite o endereço mostrado (termina em `.ts.net`) e toque em **Conectar sem cabo**.
4. Se pedir o código: `jarvis celular parear`, ou diga "Jarvis, conecta meu celular".

O Tailscale cria uma rede só dos seus aparelhos. Não ative o **Funnel**, que publica na internet.

## Perdeu o celular?

`jarvis celular lista` mostra os aparelhos e `jarvis celular remover <nome>` tira o acesso na hora. Remova também no Tailscale.

## Segurança

- O painel escuta só em `127.0.0.1`. Pelo cabo, o `adb reverse` leva o endereço local do celular ao do computador; sem cabo, quem recebe a conexão é o Tailscale. Nenhuma porta é aberta na rede ou no roteador.
- O código tem 6 números, vale 2 minutos, uma vez, e trava após 5 erros. O celular recebe uma chave própria em cookie `HttpOnly`; no computador fica só o hash.
- O que altera algo pergunta antes, como no computador. Encerrar o painel só é possível no computador.
- O áudio vai ao Whisper do seu computador, não à IA, e é apagado em seguida.
- A imagem da tela não é gravada. Ela mostra tudo o que estiver aberto, inclusive senhas visíveis.
- O aplicativo só abre o endereço do cabo ou um `.ts.net`, e não entra em cópias de segurança. Quem usa seu celular desbloqueado usa o Jarvis: vale protegê-lo com o Veto.

## O que ainda não faz

Avisos com o aplicativo fechado, controlar o mouse e funcionar com o computador desligado.

## PhoneBox

`jarvis celular ligar | desligar | testar` mantém o envio opcional de contagens ao [PhoneBox](https://github.com/ersinkoc/phonebox), sem assunto nem remetente. Com o aplicativo próprio, ele não é necessário.
