# Jarvis no celular

O aplicativo mostra no Android o mesmo painel do computador: a conversa, os cartões de e-mail, tarefas e projetos, os comandos e as confirmações. O que você faz em um aparece no outro. Só no celular há o botão **Falar**, que responde em voz alta, e **Ver a tela**, que mostra a tela do computador e deixa usar o mouse e o teclado dele.

O Jarvis continua rodando no computador, onde estão os projetos, o Thunderbird e a voz. **O computador precisa estar ligado.** A janela do painel não: depois de parear, o botão Fechar deixa o Jarvis em segundo plano, e você pode pedir do celular "abre o Jarvis no computador". Para ele subir junto com o Windows: `jarvis voz --instalar-startup`.

## Instalar com o cabo USB

1. No celular: **Configurações > Sobre o telefone**, toque 7 vezes em **Número da versão**. Depois, em **Opções do desenvolvedor**, ligue **Depuração USB**.
2. Conecte o cabo e toque em **Permitir** no celular.
3. No computador: `jarvis celular instalar`. Ele gera o aplicativo, instala, abre e conecta sozinho, sem digitar código.
4. Se não conectar, ele mostra um código: digite-o no aplicativo. Também dá para dizer "Jarvis, conecta meu celular".

É preciso ter o JDK 17 e o Android SDK no computador, os mesmos do Veto. Depois, com o cabo conectado e o painel aberto, a ligação volta sozinha. Para parar: `jarvis celular sem-cabo`.

A Depuração USB dá bastante controle a quem conecta o celular em um computador autorizado. Se for usar só o Tailscale, pode desligá-la depois de instalar.

## Usar sem cabo, também fora de casa

1. Instale o [Tailscale](https://tailscale.com) no computador e no celular e entre com a mesma conta.
2. No computador: `jarvis celular tailscale`. Na primeira vez ele abre uma página do Tailscale: clique em **Enable** e rode de novo.
3. Gere e envie o aplicativo: `jarvis celular instalar --gerar` (cabo) ou `jarvis celular enviar --gerar` (sem cabo). Ele já sai com o endereço dentro e abre direto. Em um aplicativo gerado antes, use **Mudar o endereço**.
4. Se pedir o código: `jarvis celular parear`, ou diga "Jarvis, conecta meu celular".

Ao abrir, o aplicativo tenta a rede e o cabo ao mesmo tempo e usa o que responder. O celular pareado pelo cabo entra pela rede sem outro código. Se o computador estiver desligado, ele continua tentando, e tenta na hora quando o Wi-Fi ou os dados voltam.

O Tailscale cria uma rede só dos seus aparelhos. Não ative o **Funnel**, que publica na internet.

## Do computador para o celular

Peça no computador: "prepara uma mensagem no WhatsApp do celular dizendo já chego" (abre o WhatsApp com o texto pronto; você escolhe a pessoa e envia), "abre o YouTube no meu celular", "cadê o meu celular?" (toca mesmo no silencioso), "bateria do celular", "coloca o volume do celular em 30", "liga a lanterna do celular".

Isso funciona com o Jarvis aberto na tela do celular. Para valer também com ele fechado, veja a próxima seção.

## Pedidos com o aplicativo fechado

"Abre o WhatsApp no meu celular" funciona com o Jarvis fechado, desde que ele tenha estas permissões. No aplicativo, toque em **Ajustes**:

1. **Avisos com o Jarvis fechado:** ligue.
2. **Abrir aplicativos de longe:** permita. O Android chama de "aparecer sobre outros apps". Sem isso, chega um aviso, e você toca nele para abrir.
3. **Chamar pelo botão do celular:** escolha o Jarvis como assistente digital. Segure o botão de início ou o de ligar, e ele abre ouvindo. Quando você para de falar, o pedido é enviado.

## Avisos com o aplicativo fechado

Toque em **Ajustes** e ligue os avisos. Chegam lembretes e e-mails importantes, direto do seu computador, sem outro serviço no meio. O Android mostra um aviso fixo enquanto isso está ligado. Na tela bloqueada, conforme a configuração do celular, o conteúdo fica escondido. Com o computador desligado não há avisos.

## Ligar e desligar o computador

**Desligar ou dormir:** peça "desliga o computador", "suspende o computador" ou "hora de dormir" (que também desliga a TV Box). Ele pergunta antes.

**Ligar:** com o computador desligado, abra o aplicativo e toque em **Ligar o computador**. O botão aparece depois da primeira conexão e usa o Wake-on-LAN:

- O celular precisa estar no Wi-Fi de casa e o computador, no cabo de rede e na tomada. De fora de casa, é preciso outro aparelho sempre ligado nela.
- Acordar do modo dormir é o mais confiável, e o Jarvis volta na hora. Prefira dormir a desligar.
- Para ligar do zero, ative na BIOS a opção de ligar pela rede (Wake on LAN, Power On By PCI-E ou parecido) e desative ErP. Se não funcionar, desligue a Inicialização Rápida do Windows.
- Ligado do zero, o Jarvis só sobe depois que alguém entra no Windows.
- Acordado do modo dormir, o Jarvis liga o monitor assim que o aplicativo se conecta.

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

- Ouvir "Jarvis" o tempo todo no celular: o microfone ficaria sempre ligado e gastaria bateria. Use o botão de assistente.
- Ligar o computador de fora de casa.
- Enviar mensagens pelo WhatsApp do celular sozinho: ele deixa o texto pronto.

## PhoneBox

`jarvis celular ligar | desligar | testar` mantém o envio opcional de contagens ao [PhoneBox](https://github.com/ersinkoc/phonebox), sem assunto nem remetente. Com o aplicativo próprio, ele não é necessário.

## Usar o computador pela tela

Toque em **Ver a tela**. A imagem se atualiza sozinha e o botão **Falar** fica junto: diga "clica em Entrar" ou "escreve oi no campo Pesquisar" e acompanhe. A resposta e as perguntas aparecem embaixo da imagem.

Com **Usar como mouse** ligado, o gesto vale no computador, sem perguntar:

| Gesto | No computador |
|---|---|
| Um toque | Clique |
| Dois toques | Duplo clique, sempre no mesmo ponto |
| Segurar | Botão direito |
| Deslizar | Rolar |
| **Arrastar** e deslizar | Arrasta, uma vez |

**Tela cheia** deita a imagem e esconde o resto; o botão Voltar do Android sai dela. Afaste dois dedos para dar zoom onde quiser e deslize para andar até qualquer canto; **Ampliar** faz o mesmo com um toque. Na tela cheia, **Teclado** abre um campo no alto: escreva e toque em **Enviar** (digita e aperta Enter), ou use Copiar, Colar, Ctrl Enter e as outras teclas da fileira. O campo de texto serve para **Pedir ao Jarvis** ou **Digitar no computador**, onde o cursor estiver. O que você digita ali não vai à conversa, a log nem à IA.

Janelas abertas como administrador não aceitam toque nem teclado de fora: é uma proteção do Windows.

## Conjuntos

Em **Comandos**, no alto, ficam os conjuntos: hora de jogar, trabalhar, descansar, dormir, cinema e saindo de casa. **Fazer agora** faz tudo; os que desligam ou bloqueiam algo pedem dois toques.

**Hora de dormir** e **Saindo de casa** desligam a TV Box e perguntam se é para desligar, suspender ou só bloquear o computador. Responda no próprio aplicativo, falando ou escrevendo. Sem resposta em 40 segundos, ele só bloqueia e apaga o monitor. Se escolher desligar, há um minuto para dizer "cancela o desligamento".

## Atualizar pelo próprio celular

Versão atual do aplicativo: **1.10.6**. Os conjuntos vêm do computador; esta versão entende "deixe ligar a TV" como "desligar" também com o computador desligado.

Em **Ajustes**, no aplicativo:

- **Jarvis do computador → Atualizar:** troca o painel pela versão mais nova, sem ir ao computador. A tela do celular volta sozinha em alguns segundos. Quando há versão nova, o botão **Atualizar agora** também aparece no alto.
- **Aplicativo → Atualizar:** baixa do seu computador a versão nova do aplicativo. Na primeira vez o Android pede para permitir instalações do Jarvis; depois, só a confirmação. Vale da versão 1.6.0 em diante.

## Instalar ou atualizar sem cabo

Com o Tailscale ligado nos dois e o painel aberto, rode `jarvis celular enviar` no computador. Ele mostra um endereço que termina em `/aplicativo`: abra no Chrome do celular, baixe e toque em Instalar.

## O que funciona em cada lugar

| | Computador | Celular, com o computador ligado | Celular, com o computador desligado |
|---|---|---|---|
| Pedidos por voz ou escritos | Sim | Os mesmos | Só os da TV |
| E-mail, projetos, agenda, mensagens | Sim | Sim, no mesmo painel | Não: ficam no computador |
| Ver e controlar a TV Box | Sim, em **Ver a TV** | Sim, em **Ver a tela** → **TV** | Sim |
| Título ouvido errado, corrigido pela IA | Sim | Sim | Não |

## Ver a TV pelo celular

Em **Ver a tela**, toque em **TV**. Funciona com TV Box Android que aceite depuração pela rede:

1. Na TV Box, abra Configurações, Sobre, e aperte OK sete vezes em **Número da versão**.
   Se nada acontecer, o fabricante escondeu essa opção. Em uma HTV H6+, o aplicativo **Developer Tools**, da Play Store, abriu a tela; sem ela, o Jarvis não controla a TV Box.
2. Volte, entre em **Opções do desenvolvedor** e ligue **Depuração USB** (e **Depuração de rede**, se houver).
3. Diga ao Jarvis: "procura a TV na rede". Na TV, marque **Sempre permitir** e confirme.

Com isso ligado, outros aparelhos do seu Wi-Fi podem pedir para controlar a TV Box. Só aceite o pedido que você fez.

### Com o computador desligado

O aplicativo abre direto no controle da TV. Na primeira vez:

1. Com a TV Box ligada e o celular no Wi-Fi de casa, toque em **Procurar a TV**.
2. Na televisão, marque **Sempre permitir** e confirme com o controle.

Depois é só abrir: dá para ver a tela, usar os botões, escrever ou tocar em **Falar**. O reconhecimento de voz é o do Android. Para ir direto à TV com o computador ligado, toque em **TV** no alto do painel, ou segure o ícone do Jarvis e escolha **TV**. A TV Box atende um aparelho por vez: o aplicativo pede a vez e o computador a solta na hora; se ele estiver no meio de um pedido, o celular entra assim que acabar. Ao sair da tela da TV, ela volta para o computador em alguns segundos. Vale da versão 1.10.5 em diante, com o painel atualizado. Ligar a TV Box desligada só funciona pelo controle dela.

## Configurações do celular

"Abre as configurações de som do meu celular" vai direto à parte certa: tela, som, Wi-Fi, Bluetooth, bateria, aplicativos, notificações, armazenamento, localização, segurança, acessibilidade, data, idioma e sobre o telefone. Logo depois de falar do celular, basta "abre as configurações nessa parte" ou "entra na opção tela". O Jarvis abre a tela, mas não toca nos botões dela. Vale da versão 1.8.0 em diante.

## Notificações e tempo de tela

Em **Ajustes**, toque em **Ver notificações** e em **Mudar o tempo de tela** e permita no Android. O Jarvis diz quem escreveu e o quê, e mostra cartões na conversa. O texto não é gravado nem vai para a IA, e códigos de confirmação não saem do celular. Ele acende a tela, mas desbloquear continua só com a sua digital ou senha.
