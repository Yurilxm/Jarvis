# CLAUDE.md

CLI pessoal em Node.js 20+ (ESM, sem build): Git, GitHub, Jira, IA (Gemini), voz offline, contexto de projetos e e-mail. Textos e nomes de commit em português.

## Comandos

```bash
npm ci --ignore-scripts      # o postinstall altera o perfil do PowerShell
npm test                     # Jest; não usa microfone, áudio nem APIs reais
npm test -- tests/voice      # só uma parte
node src/cli.js <comando>    # rodar sem npm link
node src/cli.js voz --diagnostico
```

Não há lint. O CI roda os testes em Ubuntu (Node 20 e 22): nada pode depender de Windows sem alternativa.

## Registrar um comando

1. `src/cli.js`: ramo em `main()` e linha em `showHelpText()`.
2. `src/commands/menu.js`: catálogo, resumo e rótulo.
3. `src/cli-routing.js`: alias, se houver (o teste de rotas lista todos).
4. `src/voice/intents.js`: frases. Se pedir confirmação ou digitação, `window: true`. Inclua jeitos naturais de pedir em `tests/voice/frases-naturais.js` (o teste cobra).
5. `src/voice/tts-summaries.js`: resumo falado. `tests/voice/respostas.test.js` percorre o catálogo.

## Arquitetura

- `src/commands/`: entrada de cada comando. `src/ui.js`: toda a saída (`success`, `error`, `printBox`).
- `src/git/run.js`: único jeito de chamar o git. `src/jira/`, `src/github/`, `src/pr/`, `src/ai/`: integrações.
- `src/config/`: `paths.js` (`dataPath()`), `env.js` (credenciais), `project.js` (`.jarvis-dev.json`).
- `src/contexto/`: `url`, `clone`, `walk`, `extractors/`, `sanitize`, `render`. Só lê; nunca executa o projeto analisado.
- `src/email/`: `thunderbird` (padrão; usa `mork` e `headers`), `imap` e `settings` (`--imap`), `report`. O `X-Mozilla-Status` do mbox não é confiável em conta IMAP: lido/não lido vem do `.msf`. Nunca grave na pasta do Thunderbird. `classify` e `rules` (`~/.jarvis-dev/email-rules.yaml`) classificam localmente; na dúvida, "normal". `quarantine` guarda ordens aprovadas; quem move é `extensao/` (Thunderbird, via `native-host`), nunca o Jarvis. No terminal, a aprovação exige `--confirmar` e a palavra digitada; por voz e no painel, `src/voice/mail.js` diz quantos e quais e só move com um "sim". `requests` entende o pedido e busca, sem IA. `watch` avisa dos importantes. `body` transforma o corpo em texto para o painel: não vai a log nem à IA, com uma exceção (decisão do usuário): `translate.js`, só quando a pessoa pede a tradução, sem códigos nem links. Pendente: `review`, SQLite e IA opcional.
- `src/ai/fcc.js`: `fcc-server` do usuário. Só consulta e controla o que o Jarvis iniciou, sempre com `FCC_OPEN_BROWSER=false`; não leia nem altere `~/.fcc`.
- `src/workspace/`: `projects` (só leitura) e `agent` (abre o `fcc-claude`). O agente sempre pergunta antes de alterar: não crie modo sem perguntas, nem passe o texto da tarefa pela linha de comando.
- `src/painel/launch.js` abre o painel destacado; `shortcut.js` cria o atalho. `src/companion.js` é o resumo enviado ao PhoneBox (só contagens).
- `src/workspace/actions.js`: lista fechada de ações por projeto (painel e `jarvis projeto`). O navegador manda só nomes, nunca caminho ou argumento.
- `src/workspace/mention.js` (nome de projeto na fala, pelo som) e `details.js` (README, branches, commits; só leitura).
- `src/email/keep-open.js`: o painel mantém o Thunderbird aberto em segundo plano. `updatePanel` (`launch.js`, `/api/atualizar`) troca o painel pelo código novo, também pelo celular; `Atualizacao.kt` atualiza o aplicativo com o arquivo do computador. Mudou o Android, suba `versionCode`.
- `src/painel/version.js`: detecta painel aberto antes de uma atualização. `commands.js`: o que o quadro pode executar; comando novo pergunta antes até entrar em `READ_ONLY`.
- `src/ai/client.js` (`askAI`): textos longos, pelos `DEEP_MODELS` do proxy, depois Gemini. `FAST_MODELS` são os da voz, medidos por acerto e tempo.
- `src/ai/project-brief.js`: o que review, docs, ux e analyze mandam à IA (regras do projeto, roteiro por stack, código por risco, sem segredos). Melhorias de roteiro entram em `CHECKLISTS`, sem citar falhas abertas de projetos reais.
- `src/painel/together.js`: "abre tudo" abre painel, Thunderbird e fcc-server (com "Jarvis", só se `autoOpen` for true). `src/voice/system.js`: abre e fecha por voz. Nos testes, passe `system` falso: o de verdade fecha programas do usuário. O Thunderbird abre com `windowsHide`: chamar de novo o programa mostra a janela.
- `src/painel/brands.js` e `web/marcas.js`: ícone por domínio do remetente, sem internet e nunca para remetente suspeito.
- `src/email/extensao/`: página de eventos. Ouvinte novo é registrado na carga do arquivo; alarmes somem quando o Thunderbird fecha. Mudou, suba a versão: o usuário precisa reinstalar. Fica ligada à ponte por `connectNative`, e só move entre entrada, quarentena e lixeira: não peça `messagesDelete`.
- `src/github/ci-failure.js`: aviso de falha do Actions → registro do erro. `src/workspace/agent-request.js` guarda o pedido aceito, de uso único; `jarvis agente --pedido` abre sem perguntar, sempre no modo planejar.
- `src/voice/explain.js`: explica comandos sem IA. Comando novo com nome difícil de ouvir entra em `HEARD`.
- `src/voice/local.js`: pedidos resolvidos sem IA (`localRequest`), vários em uma frase (`splitSteps`) e se uma frase é conhecida (`isKnown`). A IA pode devolver `passos`: frases nos moldes de `STEP_FORMS`, que passam pelas mesmas regras; o que não casar é recusado. Resultado com `aside: true` é só consulta e mantém a pergunta em aberto.
- Frase nova ou erro de entendimento: acrescente em `tests/voice/rotas.js` (frase → destino), inclusive frases que não devem disparar nada.
- `src/pc/`: `system` (informações e ajustes; listas fixas), `files`, `reminders` (quem avisa é o painel), `network` e `awake` (ligar e manter acordado pelo celular), `requests` (entende o pedido) e `apps` (programas, pastas, som, tela). O nome falado só escolhe um item da lista do Windows; dado de fora entra no PowerShell por variável de ambiente. Nos testes, passe `pc` falso. Ação nova que derruba trabalho aberto pergunta antes.
- `src/pc/volume.js` lê e muda o volume real (Core Audio) e lembra do assunto por 3 minutos ("só 5"). `dates.js`: datas faladas. `calendar.js`: entende o pedido de agenda e pergunta antes de salvar.
- `src/pc/calendar-read.js`: lê a agenda pelo endereço iCal secreto (`~/.jarvis-dev/agenda.json`); nunca em log, argumento ou IA. `dictation.js`: enquanto dita, a fala é texto, não comando. `windows.js` e `disk.js` (só mede). `src/voice/routines.js`: cada passo é uma frase que passa em `isKnown`.
- `src/ai/status.js`: qual IA respondeu (`ia-estado.json`, só nomes e horários).
- `src/workspace/personal-context.js`: base de contexto em `~/.jarvis-dev/base`, sempre posta por `prepareTask`. Vai só na tarefa do agente, nunca na IA da voz nem no repositório. `new-project.js` cria a pasta e abre o agente, com confirmação.
- `src/pc/chat.js` (entende o pedido e pergunta) e `chat-window.js` (WhatsApp e Discord por UI Automation COM; `Wake` acorda a acessibilidade de programas Chromium): nunca lê mensagens, confere a janela a cada tecla e a pessoa antes de escrever. Buscar e enviar usam o modo `quieto` (mensagens diretas à janela, sem frente, teclado nem mouse) e nunca passam na frente, nem quando falham. Fechado, o WhatsApp só esconde a janela: `Hidden` a usa fora da tela. Conversa já aberta (`Aberta`) ou visível na lista dispensa a pesquisa. `ensaio: true` faz tudo menos enviar, ligar ou sair. Nos testes, passe `drive` falso.
- `src/pc/window-list.js`: janelas abertas (`Casa` compara o nome, `Frente` ignora painel e terminal). Use-a em vez de `MainWindowHandle`. `screen-control.js`: "clica em…"; os nomes lidos da tela não vão à IA nem a log, e o que a IA sugerir sempre pergunta. `screen-feed.js`: imagens para o celular.
- `src/pc/vision.js`: lê o texto da janela pelo OCR do Windows, sem disco, internet nem IA. `games.js`: menus do Valorant, sempre com pergunta e só no menu inicial; não contorne recusa do jogo. `favorites.js`: favoritos do Chrome, só leitura. `chatgpt.js`: exclui conversas pelo título, com pergunta, e confere o título na caixa do site; títulos não vão à IA nem a log.
- `Shut` (`chat-window.js`) fecha a janela aberta pelo Jarvis só depois de a página salvar; nunca deixe janela escondida para trás. Na lista do WhatsApp, só o que está visível aceita clique.
- `src/pc/calendar-write.js` salva na agenda pela página, em uma janela transparente (o navegador não desenha página fora da tela); `calendar-watch.js` avisa (guarda só o hash do que já avisou, e os compromissos que o Jarvis acabou de criar). `src/notion/`: API oficial, token em `~/.jarvis-dev/notion.json`; a área de transferência só é conferida nos 15 minutos depois de abrir a página do token.
- `src/audit.js`: `jarvis auditoria`, só consulta e roda os testes do projeto. `src/voice/failures.js` guarda as frases que falharam, só neste computador; ao corrigir uma, ponha-a em `tests/voice/rotas.js`.
- `src/tv/`: `discover` (procura na rede de casa, só pergunta), `store` (só IP privado), `control` (adb e Roku, teclas e aplicativos de lista fechada) e `requests`. A TV no adb não conta como celular (`listDevices`).
- `src/tv/reach.js` (`reachTv`): o roteador muda o endereço da TV; se ela não responde, é achada de novo pela placa (`mac`) e o endereço é guardado. Todo caminho novo até a TV passa por ele. No celular a procura continua só com um toque. TV Box no cabo e no Wi-Fi ao mesmo tempo responde com duas placas para o mesmo endereço: o celular não a alcança, e só tirar um dos dois resolve.
- `src/tv/screen.js`: a TV como segunda tela do aplicativo (`/api/tela?de=tv`, `/api/toque` com `de: "tv"`). O texto passa pelo terminal da TV: mantenha o filtro de caracteres.
- `setVolume` (`src/tv/control.js`): sem nada tocando, a tecla de volume da TV Box muda o volume dos avisos. No Android 7.1 usa `service call audio 3` (o número muda por versão: não estenda sem medir). TV Box dormindo sai da rede e não acorda por Wake-on-LAN.
- `src/tv/watch.js`: assistir pela TV Box (YouTube e Brasil TV); `watchRequest` entende, `runWatch` faz. Botões achados pelo nome interno, com `ui.js` (`uiautomator`, uma leitura por vez, 3 a 8 s com vídeo tocando). O painel de canais se fecha sozinho: gestos e leitura vão na mesma ida (`read(before)`). O Brasil TV só obedece à tecla 85, que alterna: confira o som antes. Ele bloqueia a foto da tela (`FLAG_SECURE`): não contorne; o celular recebe um desenho dos botões (`drawUi`). `channels.js`: favoritos da estrela, em `tv-canais.json`. Nomes lidos da TV não vão à IA nem a log.
- "Desliga a TV" desliga a TV Box de verdade (decisão do usuário); só o controle dela a acorda, então não teste isso em casa. A televisão Philco não respondeu ao HDMI-CEC.
- Rapidez na TV: `remote.js` escreve as teclas direto na entrada do controle, por um terminal aberto (0,1 s; `input` leva 1,2 s); `tree.js` lê o desenho da tela por `dumpsys activity top` (0,1 s, sem textos; `uiautomator` leva 3 a 11 s). Quem pula 5 s no Brasil TV é a seta, com o foco na barra: depois de um toque na tela, o foco fica na página de trás, e `skip` confere antes.
- `title-request.js`: série, temporada, episódio e minuto em um pedido. `goTo` descobre a duração pulando para o meio e lendo a posição ao reabrir. Volte ao título sempre pelo nome, nunca pelo primeiro do histórico, e meça a barra só depois de o relógio atualizar. Teste mexe no histórico da pessoa: anote episódio e minuto antes e devolva.
- `openTitle` vê primeiro o que está aberto (`current`): mesmo título só muda o tempo. `pageMark` reconhece a página pelo desenho interno, porque ler o nome com vídeo tocando leva até 11 s. `titles.js` guarda a duração já medida (`tv-titulos.json`): na segunda vez o pulo é direto. `src/ai/title-guess.js`: nome que a pesquisa não achou vai à IA (só o que foi falado), e a TV confirma.
- "Em qual episódio eu parei" (`whereRequest`, `whereStopped`): episódio pelo histórico, minuto pela pergunta "Continuar", que some em 6 s e toca sozinha: saia dela com `voltar` antes. `lastPage` é a variável do módulo; não use o nome `page` ali.
- Paridade: o que existe no celular existe no computador e vice-versa. No painel do computador a TV é o botão "Ver a TV" (`/api/tela?de=tv` e `/api/toque` com `de: 'tv'`); ver e tocar a tela do computador segue só para o celular pareado. Mudou `src/tv`, gere e suba o aplicativo.
- Canal: `onAir` antes de abrir a lateral; `favorite` olha onde a lista parou e só rola se precisar. Por 5 minutos depois de um pedido da TV (`near`, `src/tv/requests.js`), "aumenta mais" e "volta pro SBT" são da TV; citar o computador encerra o assunto.
- A TV Box atende um controlador por vez: `usingTv` (`src/phone/adb.js`) a solta após um minuto parado, para o celular poder usá-la.
- A TV sem o computador: `TvPorRede.kt` fala o protocolo do adb com chave própria do celular, `TelaTv.kt` mostra a página de `assets/tv-celular`, e o Gradle copia para ela `src/tv` e o necessário de `src/voice`. Módulo novo importado por esses arquivos precisa de substituto lá (`tests/tv-pelo-celular.test.js` cobra). Procurar a TV só no Wi-Fi e só com um toque: a operadora e a VPN também usam endereços 10.x. Quem autoriza na TV é a pessoa.
- `Notificacoes.kt`: quantas notificações, de quem e o texto (decisão do usuário); código de confirmação não sai do celular. O texto (`src/phone/notifications.js`) vira fala e cartões, nunca log, disco nem IA. Exige a permissão da pessoa. Nada desbloqueia o celular. A página roda no WebView: teste sem `localStorage` (`tests/duas-telas.test.js`).
- `src/pc/pointer.js`: mouse e teclado usados pela pessoa no celular, em um processo que fica aberto (`line-process.js`, o mesmo de `screen-feed.js`). O texto digitado não vai a log nem à conversa.
- `src/pc/subject.js`: de que assunto se falou por último ("apaga ela"). `contacts.js`: "minha mãe" → nome salvo. `scheduled-messages.js`: quem envia é o painel, uma vez só; marca `enviando` antes e, se cair no meio, avisa em vez de repetir.
- Conversa com contexto: `amends` (`handlers.js`) decide se a resposta corrige a pergunta em aberto ("Não. Só o oi") antes de o "não" valer, na voz e no painel. `chat.js` guarda o último envio (`last`): "você não enviou" confere na lista do WhatsApp (`conferir`), nunca reenvia sozinho. A IA pode propor "manda mensagem para NOME", só com palavras ditas (`saidMessage`), e sempre pergunta. Conversa real que falhou vira teste de várias falas em `tests/conversa-com-contexto.test.js`.
- `tests/setup.js` também liga `JARVIS_SEM_JANELAS` (`src/utils/hands-off.js`): nos testes nenhuma janela abre e nenhum script do Windows roda. Quem abrir programa por um caminho novo confere `handsOff()`. `src/pc/opened.js` anota cada tela de Configurações que o Jarvis abre.
- `tests/setup.js` dá uma pasta de dados temporária a todo teste. Não remova: sem ela, um teste já gravou por cima de dado real.
- `src/email/access-link.js`: "aceita o login". Só abre link HTTPS do domínio do remetente e com `dmarc=pass` na primeira linha de autenticação. O link nunca vai a log nem à IA.
- Caixinhas de e-mail no painel: `ids` em `/api/email-excluir` (só números), uma pergunta para todos. Marcado um a um pode incluir importante, com aviso na pergunta (escolha explícita da pessoa; em "Importantes" não há "Marcar todos"); com estrela, nunca. Trocar de filtro desmarca. O número mostrado é o de e-mails (`saem`), igual ao da pergunta, e não o de linhas. Depois do "sim", `_moveMail` (`hub.js`) trabalha em segundo plano, um por vez, sem deixar o painel ocupado; o item some (`saindo`) e volta se não saiu. Na extensão, `pick` procura só os e-mails da ordem: ler a pasta inteira levava 4 a 8 s. Versão antiga que ainda funciona (`WORKS_SINCE`) não bloqueia. Teste do painel lê a caixa real: use dados falsos em `/api/cartao/email`.
- Lixeirinha do painel: `/api/email-excluir` → `hub.trashMail` → `mailAction`. O navegador manda só o número do e-mail ou `grupo: 'lixo'`, e a pergunta é a mesma da voz.
- Celular: `android/` (Kotlin, um WebView; build com `gradlew :app:assembleRelease`, JDK 17), `src/painel/phones.js` (código e hash da chave), `src/phone/adb.js` (cabo), `src/painel/hear.js` (áudio → Whisper local). Do computador para o celular: `src/phone/requests.js` → evento `celular` → `Aparelho.kt`, lista fechada, e o aplicativo conta o que fez. `Conexao.kt` escolhe rede ou cabo; `Avisos.kt` escuta `/api/avisos`, que não conta como celular aberto. O painel segue só em 127.0.0.1: o cabo usa `adb reverse` e a rede é do Tailscale. Não abra porta nem aceite outro `Host`.
- `src/phonebox.js`: envio ao celular, mão única e desligado por padrão. Só contagens e avisos sem conteúdo.
- `src/checkup.js`: verificações do dia, usadas por `jarvis checkup` e pelo cartão "Hoje".

- `src/painel/`: `server` (127.0.0.1, checa Host, cookie e Origin), `hub` (conversa, usa `handleText`), `cards`, `voice` (liga e acompanha a escuta), `link` (a escuta manda mensagens ao painel e, por `/interno/responder`, o "sim" falado para a pergunta aberta nele), `web/` (cartões na lista `MODULOS` do `app.js`). Celular em `docs/celular.md`. CSP sem inline: nada de `style=` ou `onclick=` no HTML, e dado de terceiros só por `textContent`.

### Voz

`vosk/wake-loop.js` monta as dependências reais e `session.js` (`VoiceSession`) conduz: microfone → chamado → `capture.js` → `whisper.js` → `intentMatcher.js` → `handlers.js` → `runner.js` → `tts-summaries.js` → `sound.js`.

- O Vosk pequeno em português não tem "jarvis" no vocabulário. `spotter.js` usa o Whisper base para reconhecer o chamado, "Jarvis, volta" e "Jarvis, para".
- `whisper-server.js` mantém o modelo carregado (127.0.0.1, porta sorteada); se falhar, usa o whisper-cli. `gpu-setup.js` monta a versão Vulkan com binários oficiais de versão e hash fixos; não use builds de terceiros.
- `intentMatcher.js` tenta a frase, depois corrige termos ouvidos errado e por fim aceita frase quase igual.
- `assistant.js`: IA para frases fora do catálogo. Só pode ir para a IA o texto falado e, da memória curta (`rememberTurn`), frases que já foram e respostas da própria IA; de comando pronto, apenas a descrição. Nunca resultados. `assistant-providers.js` define a ordem (servidor local, Gemini). A IA escolhe um id do catálogo; o que não está em `READ_ONLY` devolve `action: "confirm"` e só roda com `confirmed`. Comando novo que altera algo fica fora de `READ_ONLY`.
- Comandos rodam em processo filho (`JARVIS_VOZ=1`, sem stdin), porque vários chamam `process.exit`. Use `isVoiceRun()` para pular banner e prompts.
- `neural.js`: voz natural (Supertonic) em processo Python próprio (`~/.jarvis-dev/voz-natural`), com `spoken-numbers.js`, porque ela tropeça em algarismos. O texto falado nunca vai a serviço externo.
- `wav.js` `boostQuiet` sobe a voz baixa antes do Whisper. Mudou limiar em `capture.js` ou `spotter.js`: meça com fala sintetizada em vários volumes e confira os falsos chamados.
- `barge-in.js`: falar por cima corta a fala, inclusive perguntas. Compara o microfone com o som que está tocando (`reference()` em `sound.js`); sem ele, aprende o volume do eco. Pergunta cortada em menos de 1,5 s exige repetir antes de aceitar o "sim" (`_ask`). Mudou limiar: meça de novo com fala sintetizada, em vários volumes, contando cortes e alarmes falsos.
- `supervisor.js` reabre microfone e Vosk. Toda etapa demorada recebe um `AbortSignal`.
- Estado em `~/.jarvis-dev/`: `voice-state.json` (pausa), `voice-live.json` (atividade), `voice-control.json` (pedidos de `--cancelar` e `--parar`).
- Teste a sessão com dependências falsas, como em `tests/voice/session.test.js`. Não grave o microfone real.

### Conversa e análise de projetos

- `src/voice/called.js` (`isCall`): chamou o Jarvis ou só falou dele ("fiquei testando o Jarvis"). O chamado precisa de dois ouvidos (`spotter.js`): o Whisper com a dica e, sem o Vosk de acordo, outra escuta sem ela (`CHECK_PROMPT`); o Vosk sozinho nunca atende. `mic-use.js`: com outro programa no microfone (ligação, áudio), só vale o nome no começo da fala, e o Jarvis se cala depois de responder. Sem pergunta em aberto, espera 8 s por outro pedido; `overheard` (`session.js`) descarta conversa com outra pessoa, que não vai ao painel. Mudou: meça com fala sintetizada, em três grupos (chama, fala dele, conversa).
- `src/pc/bookmarks.js`: "entra na minha faculdade", "abre o Coolify": o nome do favorito é a frase inteira, sem dizer "favoritos". Lido do Chrome na hora; jeito errado de ouvir entra em `ALSO`. Abre no Chrome, na conta da pessoa; YouTube e Kick seguem `OWN`. Nos testes os favoritos são os de `tests/helpers/favoritos.json`.
- `src/pc/play.js`: "hora de jogar" abre WhatsApp, Steam e Discord, confere a conta (`conta`, em `chat-window.js`, só lê o nome de usuário) e pergunta o jogo. Só sai sozinho da conta que a pessoa disse não ser dela (`discord-contas.json`, fora de log e IA). Não teste a saída de verdade.
- "Coloca na minha tela" é o painel, se ele foi o último a ser aberto (`opensPanel`, `local.js`): `--frente` traz a janela que já existe, até sobre tela cheia.
- `src/voice/followup.js`: o fio da conversa. `noteRequest` guarda o último pedido e a resposta; `retryOf` ("pronto, permiti") só repete o que está em `SAFE`; `movedToPhone` refaz no celular. O assunto do celular fica em `phoneSubject` (`src/phone/requests.js`); parte nova das configurações entra em `SECTIONS` e em `TELAS` (`Aparelho.kt`).
- Mensagem sai direto só com `sure` (`runChat`): a pessoa disse para quem e o quê, sem dúvida no nome. Marque `duvida: true` em todo pedido montado ou corrigido pelo Jarvis; vindo da IA, sempre pergunta.
- Ação que derruba trabalho (desligar, `fechar-tudo`, `fechar-terminal`) só vale com a frase inteira sendo o pedido (`ALONE`, `ALL` em `src/pc/requests.js`): o microfone pega conversa e ditado. Recusa comprida é "não" (`parseConfirmation`). `src/pc/shutdown.js` guarda o desligamento marcado, lido pela voz e pelo painel.
- `src/pc/message-text.js`: o recado escrito ("ele" → "você", pontuação, uma mensagem por pergunta em `partes`), por regra e sem IA. Entre aspas ou `LITERAL`, não mexe. Se "ele" pode ser outra pessoa, `duvida: true`.
- `savedAs` (`chat.js`): "pra minha avó, tá salva como Fulana" troca o destino e guarda o apelido. Apelido passa sempre por `nickKey`, que separa "avó" de "avô". Programa que trava vira o estado `parado`, nunca um erro geral.
- `src/voice/self-correct.js` (`settle`): a correção no meio da fala ("blues, é dark blues"), aplicada uma vez em `route`. Regra de texto falado é para todos os lugares: não a ponha em um só módulo. Pergunta a IA passa por `writeQuestion` (`message-text.js`).
- `OWN` (`src/pc/web.js`): navegador de cada site; a escolha da pessoa fica em `navegadores` no `voice.json`. `src/pc/tabs.js`: abas pelo botão da própria aba, confere o título antes de fechar; mais de uma pergunta. IA nova entra em `ASKS` (`favorites.js`): sem endereço que leve a pergunta, `SEND` escreve no campo da conversa.
- `ACCEPT` (`src/pc/apps.js`): aceita o "Fechar todas as guias?" depois do "sim" dado ao Jarvis. Espere 1 s antes de apertar e quase 2 s entre tentativas: o navegador ignora clique apressado. Nunca aceite o aviso de sair sem salvar.
- Áudio no WhatsApp (`gravar`): o Jarvis só liga a gravação, depois de se calar, e sai da conversa com `mudo`. Teste com `ensaio: true`, que não grava.
- `capture.js`: com voz ao fundo (`NoiseMeter.background()`), só conta como fala o que passa do corte (`NEAR_VOICE` do volume da pessoa); em silêncio não há corte. A sessão guarda o volume do chamado em `voiceLevel`. Mudou: meça de novo com uma segunda voz de fundo em vários volumes e com a voz caindo no fim da frase.
- Conversa que começa e para não entra na medida do ambiente: `farStart` (parte do volume do chamado) decide se uma fala de longe começa um pedido, e `far` chega ao roteador. `hearing.js`: "está captando muito" liga `vozDePerto`. Frase de fundo que a IA também não entende fica sem resposta (`LOST`).
- `spotter.js`: sem o chamado no trecho, tenta só o pedaço mais alto (`loudPart`); trecho cortado que acaba em "Jarvis" espera o seguinte. A despedida escuta o chamado (`calledAgain`).
- `followup.js`: `searchTalk` ("abre isso no Google" pesquisa o `assunto` que a IA devolveu) e `endsTalk` ("desligar" sozinho encerra a conversa). O que a IA propõe passa por `grounded` (`handlers.js`): desligar o computador, lembrete e painel só se a pessoa falou neles.
- `src/pc/notepad.js`: põe o texto de uma vez no campo do Bloco de Notas (tecla por tecla perdia letras) e confere se ficou igual. Notificações são faladas em resumo (`summary`); o texto só com `detalhe` ou de uma pessoa pedida (`fromPerson`). Resposta da IA que promete fazer algo é recusada (`promisesAction`).
- "Curte a mensagem do Bruno" (`reagir`, só WhatsApp): menu do botão direito na última mensagem recebida, clica apenas no emoji pedido (no mesmo menu existe "Apagar") e confere se apareceu. Só três: 👍, ❤️ e 😂; "agora bota um coração" vale para a mensagem que acabou de receber reação. Teste em "Eu" com `minha: true` e tire depois.
- `VoiceLink` (`src/painel/voice.js`) encerra a escuta que não carrega em 1 minuto ou não sai, e "desligar" vale mesmo carregando.
- "Visualiza a mensagem" (`acao: 'ver'`) entra na conversa e sai, sem ler, e confere se a marca de não lida sumiu (`Unread`). "Lê" e "mostra" são o texto da notificação do celular.
- `plainPerson` e `senderOf` (`contacts.js`): "um parceiro meu chamado Bruno" é Bruno. `who.js`: nome que não existe nas conversas vai à IA (só a frase, sem o recado), a resposta só vale com palavras ditas, e sempre pergunta.
- WhatsApp escondido: `Press` não abre conversa, `Tap` abre. Na pesquisa, linhas ficam com a posição antiga (`Sobreposta`): nunca clique nelas. Meça com `ensaio: true`.
- `powershell` (`apps.js`) manda script comprido em pedaços (`packScript`): o Windows recusa mais de 32 mil letras.
- `src/pc/show.js` (`showProgram`): único jeito de abrir programa, pasta ou site para a pessoa ver. Abre inteiro na tela (menos `SMALL`); com tela cheia ou vídeo na frente, abre atrás sem piscar (a janela dela fica por cima até a nova ser minimizada) e devolve o teclado. Mudou: meça de novo se algo aparece por cima. Conversa e gravação no WhatsApp abrem inteiras (`Fill`) e, em tela cheia, perguntam. Antes de abrir, procura a janela que já existe (`nomes`, `Reuse`; site: `goToTab` em `tabs.js`) e usa essa; só "abre outro…" (`novo`) cria mais uma. Maximizar passa por `Inteira` (`FILL_CODE`, `window-list.js`): sem ela o WhatsApp fica desenhado na metade, com o resto preto; confira o conteúdo, não só a janela.
- Ordem ao Jarvis nunca vira recado (já foi enviada uma): `MYSELF` e `marked` (`chat.js`) separam; recado sem marca (`fraco`) passa por `read-chat.js`, em que a IA lê a frase inteira, e sem ela o Jarvis pergunta.
- `Metade` (`FILL_CODE`): a página do WhatsApp que ainda acordava fica desenhada na metade; `Inteira` confere e tenta de novo, e `Whole` confere no fim. À vista, só clique na linha parada no mesmo lugar em duas leituras (`Parada`).
- WhatsApp coberto por outra janela não se redesenha e informa a posição antiga da linha: a conversa é sempre achada pela pesquisa e aberta pelo teclado (`Primeira`), nunca pela altura na lista; clique só em linha sem outra por cima (`Livre`). `Certo` confere quem abriu.
- `src/pc/leaving.js`: "tô saindo de casa" pergunta se desliga ou bloqueia; sem resposta em 40 s, bloqueia e apaga o monitor. Com a pergunta aberta, "desliga" é a resposta, e não o fim da conversa.
- `src/pc/notes.js`: modo anotar. A IA lê o que é falado e as linhas que o Jarvis escreveu (decisão do usuário), nunca o resto do bloco; o ditado comum continua sem IA. Escreve sem trazer a janela, e para se a aba mudou. Correção ("apaga isso e coloca…") nunca vira texto: sem a IA, ele diz que não entendeu. `kept` (`session.js`) guarda o que foi dito enquanto a frase anterior era escrita.
- `openRiot` (`src/pc/games.js`): aperta o Play do Riot Client, só nele. Menus dentro do jogo continuam perguntando. Teste real abre o jogo: feche depois. Com atualização, clica em "Atualizar" e `finishUpdate` espera em segundo plano, só olhando (`calado`), até poder apertar o Play.
- Mover janela (`moveOne`, `windows.js`) não muda o tamanho; "Chrome na esquerda" continua dividindo a tela. Volume padrão dos conjuntos: 40; hora de jogar: 70.
- Um apelido pode ser igual ao nome de outro contato: nome vindo do cartão "Mensagens" vai entre aspas (`exato`) e não passa por apelido.
- Conjuntos (`routineCards`, `src/voice/routines.js`): no topo da gaveta "Comandos"; os de `PENDING` (estudo, cheguei em casa) ficam embaixo até serem configurados com a pessoa. O clique vai por `/api/conjunto`: com a escuta livre é ela que faz (`VoiceLink.ask` → `asked`, em `session.js`), porque fala a pergunta e já ouve a resposta; sem ela, o painel fala (`aloud`). O que desliga ou bloqueia pede dois cliques. Rotina (`brief`, em `runSteps`) só fala no começo, no fim e o que deu errado.
- `src/pc/steam.js`: na tela "Quem vai jogar?" os quadros não têm nome; passa o mouse, lê e clica só no da pessoa (`steam-conta.json`). Nunca pela posição, nunca digita senha.
- A janela da Barracuda é pequena, no canto, e não entra em `$janelas` (tem dona escondida). Quem faz o login é a pessoa.
- `src/painel/messages.js`: cartão "Mensagens", com a última mensagem de cada pessoa (só na memória e na tela), atualizado sozinho a cada 5 s; o celular é perguntado a cada 30 s ou quando a contagem muda. Conta pelo título das janelas, sem abrir nada; nomes vêm do celular, só na memória. Projetos e tarefas ficam na gaveta (`NA_GAVETA`).
- Zoom de "Ver a tela": `transform` na imagem (`vista`), preso à moldura por `mostrarVista`; não volte a usar rolagem, que corta o lado esquerdo. Atalhos em lista fechada (`ATALHOS`, `pointer.js`).
- `src/audit/`: `stack` (partes do projeto e a linguagem de cada uma), `tests`, `dependencies` (npm audit ou osv.dev: só nomes e versões), `repository`, `secrets`, `all`. Usa o ambiente do próprio projeto e não instala nada. O que não deu para verificar é "atenção", nunca "ok".
- `src/ai/project-prompts.js`: pedidos de analyze, ux e check conforme `detectKinds`. Tipo novo entra em `CHECKLISTS`, `LABELS` e `ARCHITECTURE`.
- Análise não escreve no projeto: em `cli.js`, comando que só lê entra em `onlyReads`.
- Todo `spawn`/`execFile` leva `windowsHide: true`, senão pisca um terminal na tela (o painel roda sem um). `tests/auditoria-por-tipo.test.js` cobra.
- `src/workspace/pull-all.js`: só `merge --ff-only`, e pula projeto com alteração da pessoa.

## Regras de segurança

- Processo externo: `execFile`/`spawn` com array, nunca texto montado em shell. Nome de branch passa por `assertBranchName()`.
- Conteúdo que vai para a IA passa por `sanitizeDiff()`. Projeto local ou privado no `contexto` exige confirmação.
- Credenciais só em `~/.jarvis-dev/.env`. Não as mostre, registre em log, nem coloque em URL ou argumento de processo. Variável nova entra em `.env.example` com valor fictício.
- Testes usam `JARVIS_DEV_DIR` temporário para não tocar em dados reais.
- Falha de API é erro visível com `process.exitCode = 1`, nunca lista vazia.
- E-mail: nunca apagar de vez; excluir é mandar para a lixeira da conta. Tudo que move pergunta antes. E-mail importante ou com estrela nunca entra em seleção de vários. Logs sem assunto nem corpo.

## Git

Trabalhe em branch com nome em português. Não faça merge na `main` sem confirmação. O remoto do usuário é `origin`; `chefe` é de outra pessoa, não envie nada para lá.
