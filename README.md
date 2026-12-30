# 🤖 Jarvis Dev

Assistente pessoal e de desenvolvimento, por voz, painel, terminal e aplicativo Android.

- **Para programar:** commits com IA, branches, Pull Requests, Jira, revisão de código, documentação, auditoria e um agente que já abre com o contexto do projeto.
- **Para o dia a dia:** programas, janelas, mensagens, agenda, e-mail, lembretes e TV, falando com ele.
- **Privacidade:** a escuta, a transcrição e a voz funcionam offline. Enviar mensagem, excluir ou desligar pede confirmação.

O controle do computador, o painel em segundo plano e a voz natural foram feitos para o Windows. Os comandos de desenvolvimento também rodam no Linux.

**Versão:** 2.2.0

## 🚀 Funcionalidades

### Commits com IA
- Analisa alterações com Gemini API e gera mensagens no formato Conventional Commits
- Permite escolher entre commitar todos os arquivos alterados (`git add .`) ou selecionar manualmente quais arquivos incluir
- Sanitiza dados sensíveis antes de enviar informações à IA (`.env`, tokens e chaves)
- Fluxo interativo para aprovar, editar, gerar novamente ou cancelar
- Adiciona assinatura automática no corpo do commit
- Sugestão de nova versão do Jarvis só aparece quando o comando é executado dentro do próprio repositório do Jarvis — nunca em outros projetos

### Revisão de código com IA
- Analisa alterações locais (todas ou apenas staged) usando IA em modo somente leitura
- Identifica potenciais problemas, riscos e sugere melhorias antes do commit
- Nunca modifica código — apenas imprime a análise no terminal

### Documentação automática
- Gera ou atualiza `README.md` do projeto usando IA
- Gera ou atualiza `CHANGELOG.md` com base nas alterações
- Coleta contexto do projeto (árvore de diretórios + arquivos relevantes por módulo)
- Prioriza arquivos por relevância arquitetural (não apenas por tamanho)
- Mostra diff visual do que será alterado antes de salvar
- Fluxo de aprovação igual ao commit (aprovar, editar, gerar novamente ou cancelar)

### Gestão de branches e Release
- `main` protegida, com confirmação extra
- `dev` como branch de desenvolvimento padrão
- Criação, listagem e troca de branches com verificações de segurança
- Sugere criar branch quando tenta trocar para uma inexistente
- Fluxo de release automatizado com criação de tag, push e merge automático de `dev` → `main`

### Pull Requests do GitHub
- Lista, visualiza e revisa Pull Requests com IA
- Permite aprovar, comentar, solicitar alterações, fazer checkout, merge ou fechar PRs
- Permite testar localmente a branch de uma PR antes de aprová-la
- Verificação prévia da presença de `GITHUB_TOKEN` com orientação direta caso ausente
- Todas as ações importantes exigem confirmação explícita

### Integração com Jira
- Lista issues do projeto (`active`, `done`, `all`), além de `jarvis jira list mine` e `jarvis jira list of <nome>`
- Resumo agregado por status (`jarvis jira resumo [mine|of <nome>]`) e exportação em Markdown (`jarvis jira export [mine|of <nome>] [--out <path>]`) com limpeza automática de arquivos antigos (> 30 dias)
- Exibe detalhes de uma issue com descrição formatada
- Move issues entre status (To Do, In Progress, Done)
- Cria novas tasks com suporte a IA para título e descrição, edição multilinha (clipboard, editor externo `.md` ou inline), escolha de status desejado antes da confirmação final e pré-visualização truncada
- Edita título, descrição ou responsável de issues existentes com pré-visualização
- Exclui issues permanentemente com confirmação dupla (digitação da chave)
- Atribuição dinâmica de responsáveis (busca da API do Jira)
- Cria branches automaticamente ao iniciar uma issue
- Configuração interativa por projeto via `jarvis config`, arquivo `.jarvis-dev.json`, ou fallback global em `~/.jarvis/preferences.json`

### Relatórios de desenvolvimento (novo na 2.1)
- `jarvis report <issue>` — relatório cruzando a issue do Jira + commits + diffs do histórico, uma única chamada à IA
- `jarvis report --since 7d` — relatório de commits por período, sem depender de issue
- Salva em `reports/<chave>-<data>.md` (e adiciona `reports/` ao `.gitignore` automaticamente)

### OCR híbrido (novo na 2.1)
- `jarvis transcrever <imagem>` — extrai texto de imagens
- Motor local (RapidOCR via Python) por padrão — offline, sem API, sem cota
- Fallback automático para Gemini Vision quando a leitura local tem qualidade ruim (detectada por heurísticas)
- Flags: `--local` (força só local) e `--ia` (força só Gemini)
- Copia para o clipboard e/ou salva em `transcricoes/<nome>-<timestamp>.txt`
- Cache de modelos em `~/.jarvis-dev/`

### Jarvis Voz (novo na 2.1, expandido na 2.2)
- Wake word contínua com Vosk e Whisper base (offline, sem API key). O modelo pequeno do Vosk não conhece a palavra "Jarvis", então o Whisper confere os trechos de fala
- Todo comando termina em uma resposta falada, inclusive erro, cancelamento e tempo esgotado
- Comandos que pedem confirmação ou digitação (commit, merge, criar task...) abrem uma janela; nunca rodam às cegas a partir da fala
- "Jarvis, para" interrompe a fala ou o comando; `--status` mostra o que ele está fazendo; `--diagnostico` diz o que corrigir
- Modo sessão: depois de falar "Jarvis", continua escutando por 30s (configurável via `sessionTimeoutMs`) sem precisar repetir a wake word
- Transcrição de fala com `whisper.cpp` local (suporte a `--model` no `jarvis voz`)
- Pause/resume por voz ou CLI (`--pausar [30m|2h|...]`, `--voltar`, `--status` e retomada por voz)
- Voz natural offline (Supertonic, `jarvis voz --voz-natural`), escolhida no painel em Ajustes e usada também no celular
- TTS neural offline via Piper (`pt_BR-faber-medium`, `--setup --engine piper`) com fallback para SAPI e cancelamento por voz durante a fala
- Saudações adaptativas por período do dia sem repetição consecutiva (`buildGreeting`)
- Intent matcher em português (aceita variações, conjugações e cortesias)
- Execução direta após reconhecer (`--confirm` opcional)
- Pode abrir o resultado em nova aba/janela do terminal (`voiceOutputMode`, incluindo `session-window`)
- Reconexão automática do microfone e do Vosk
- Instalação no startup do Windows (`jarvis voz --instalar-startup`)

### Contexto para IA
- `jarvis contexto [url|pasta]` gera um CONTEXT.md compacto (stack, estrutura, testes, CI, commits, README) sem executar nada do projeto
- `jarvis contexto <projeto> --pacote criar|feature|auditoria --copiar` junta seu modo de trabalho, o roteiro da tarefa, as regras e o estado atual do projeto, pronto para colar em qualquer IA

### E-mail do Yahoo
- No painel, marque vários e-mails e exclua todos com uma pergunta só. Vão para a lixeira da conta, nunca são apagados de vez
- `jarvis email quarentena` simula e, com confirmação, tira o lixo antigo da entrada. `jarvis email watch` avisa dos importantes
- `jarvis email clean` lê os não lidos pela cópia local do Thunderbird e classifica em importante, normal e lixo, em modo somente leitura

### Painel local
- `jarvis painel` abre no navegador o Jarvis no centro (conversa e estado da voz), os e-mails, suas tarefas do Jira e o check-up de hoje. Só funciona neste computador, e no aplicativo do seu celular

### TV e celular
- Controla a TV Box: filmes, séries, episódio, minuto, canais, volume e YouTube, por voz, pelo painel ou pelo aplicativo
- "Em qual episódio eu parei em Naruto?" responde o episódio, o minuto e se já é hora do próximo
- O aplicativo Android mostra o mesmo painel do computador e, com o computador desligado, continua controlando a TV

### Computador por voz
- Abre e fecha programas, abas e janelas, usando o que já está aberto em vez de abrir outro
- Envia mensagens, reage e visualiza conversas no WhatsApp, sem tirar você do que está fazendo

### Segurança
- Nenhuma ação destrutiva é executada sem confirmação
- Analisar um projeto não grava nada nele
- Nenhum comando em segundo plano abre janela na sua tela
- Proteção da branch `main`
- Nenhum merge ou push é realizado automaticamente sem autorização
- Dados sensíveis são sanitizados antes de serem enviados à IA
- Arquivos sensíveis são ignorados automaticamente, com regras adicionais via `.jarvisignore`
- O diretório `.jarvis/` (histórico de comandos e cache local) é ignorado automaticamente pelo Git em todos os repositórios onde o Jarvis é usado
- Arquivos exportados do Jira (`jira-exports/`) não são adicionados automaticamente ao Git; revise o conteúdo antes de versionar ou compartilhar
- Nenhum ID de usuário, projeto ou configuração específica fica hardcoded no código

### Análise de projeto com IA
- Reconhece o tipo do projeto e adapta a análise: Django, API, robô em Python, dados, programa de computador, React, React Native, Android, Node.js, Docker, Go, Java, PHP, .NET, Rust e banco de dados
- Analisa a arquitetura completa do projeto (`jarvis analyze`)
- Revisa usabilidade e acessibilidade das telas (`jarvis ux`); sem telas, avalia o uso pelo terminal, pela API e pelas mensagens
- Verifica dependências de Node, Python, PHP, Go e Rust, segredos expostos, o que não devia estar no Git e a configuração do Django (`jarvis check`)
- Scanner de segredos integrado (`secretlint`) com explicação dos achados por IA

### Interface
- Banner ASCII dinâmico com a versão atual
- Menu interativo via `@clack/prompts` (autocomplete estável) ao rodar `jarvis`
- Modo CLI configurável: só lista os comandos sem abrir o menu
- Spinners para indicar operações em andamento
- Caixas formatadas para melhorar a leitura
- Sistema de ajuda organizado por categorias

### Workspace e múltiplos projetos
- Detecta repositórios Git em subpastas (`jarvis scan`)
- Lista de projetos gerenciados (`jarvis add`, `jarvis use`)
- Ao selecionar um projeto, abre o caminho em nova aba do Windows Terminal (padrão)
- Preferências globais em `~/.jarvis/preferences.json`

### Histórico de eventos
- `jarvis history` — timeline de commits e pushes feitos pelo Jarvis
- `jarvis history sync` — sincroniza commits manuais (feitos fora do Jarvis)
- Distingue origem de cada evento (`jarvis` vs `git`)
- Agrupa por chave de issue do Jira quando a branch tem o padrão `feature/SDG-71-...`

### Testes
- `npm test` roda a suíte Jest, sem microfone, áudio nem APIs reais. Cobre: fluxo de commit (mensagem, assinatura, seleção manual de arquivos), Git (status, diff, branch), Gemini (retry, multimodal), Jira (client, config, criação/edição/exclusão, fallback global, listagem mine/of, resumo, export, report), GitHub PR, gestão de projetos e workspace, menu interativo, roteamento de CLI, preferências, sanitização de dados sensíveis, geração de prompts (review/docs), versionamento semântico, controle de uso/cota, abertura de terminal, ignore de arquivos, OCR híbrido (RapidOCR local + fallback IA, detecção de qualidade) e voz (Vosk, wake words, listener, intent matcher, greeting, pause/resume, Piper, modo sessão, terminal output)

## 🛠️ Requisitos

### Obrigatórios
- Node.js 20 ou superior
- Git instalado e configurado
- Windows, macOS ou Linux

### Para OCR local (opcional)
- Python 3.10+ (recomendado: 3.12)
- Pacotes: `pip install rapidocr onnxruntime`

### Para transcrição de voz (opcional)
- `ffmpeg` (grava áudio do microfone)
- `whisper.cpp` (transcrição de fala local)

### Para wake word e TTS local (opcional)
- Python 3.10+ (recomendado: 3.12)
- Pacotes: `pip install vosk` e `pip install piper-tts` (com `ffplay` para reprodução)
- Modelo Vosk em português (baixado via `jarvis voz --setup --engine vosk`) e modelo Piper (`jarvis voz --setup --engine piper`)

### No Windows
- PowerShell (recomendado) e, para abrir projetos em aba, Windows Terminal

## 📦 Instalação

```bash
git clone [https://github.com/Yurilxm/Jarvis.git](https://github.com/Yurilxm/Jarvis.git)
cd Jarvis
npm run bootstrap
```

O comando `npm run bootstrap` automatiza a inicialização do ambiente:
- Instala dependências e realiza o `npm link`
- No Windows: ajusta a `ExecutionPolicy`, instala o shim e registra o script no perfil do PowerShell
- No Linux: executa o script de onboarding do ambiente
- Se nenhuma credencial for detectada, abre automaticamente a tela de configuração de credenciais pessoais (`.env`)

Você também pode rodar o setup manual a qualquer momento:

```bash
npm run setup
# ou
jarvis setup
```

Depois disso, o comando `jarvis` estará disponível em qualquer terminal e poderá ser utilizado em qualquer projeto Git.

### Onboarding no servidor compartilhado

Cada desenvolvedor deve usar seu próprio usuário no servidor.

Para configurar:
1. Conecte-se ao servidor com seu usuário.
2. Execute:
```bash
jarvis-onboarding
```
O script irá:
- Configurar a identidade do Git (`user.name` e `user.email`);
- Gerar uma chave SSH para o Gitea;
- Exibir a chave pública para cadastro no Gitea;
- Testar a conexão SSH;
- Configurar credenciais pessoais via `jarvis config credentials`;
- Instalar o wrapper de shell para `cd` automático.

Após adicionar a chave no Gitea (conforme instruções exibidas pelo script), teste:

```bash
jarvis status
jarvis c
jarvis use
```

- **Windows (máquinas locais):** execute `npm run bootstrap` ou `jarvis setup` para liberar o comando `jarvis` sem `.cmd`, registrar no perfil do PowerShell e instalar o autocomplete/wrapper.
- **Linux (servidor):** o onboarding já instala o wrapper e define `projectOpenMode` como `shell-cd`. Caso queira alterar para abrir em outra janela, use `jarvis config`.

## ⚙️ Configuração

A configuração do Jarvis é dividida em camadas, cada uma com um propósito claro:

| Configuração | Arquivo | Conteúdo | Versiona no Git? |
| :--- | :--- | :--- | :--- |
| Usuário (credenciais) | `~/.jarvis-dev/.env` | Chaves de API, tokens, credenciais | ❌ Nunca |
| Preferências globais | `~/.jarvis/preferences.json` | Menu, workspace, projetos, fallback Jira | ❌ Local |
| Voz | `~/.jarvis-dev/voice.json` | Caminhos de binários, modelo, sessão, microfone, TTS | ❌ Local |
| OCR | `~/.jarvis-dev/ocr.json` | Python detectado para RapidOCR | ❌ Local |
| Projeto | `.jarvis-dev.json` | Projeto Jira, branches, convenções | ✅ Sim (se seguro) |

### 1. Configuração do usuário (`.env`)

Crie o arquivo `.env` na sua pasta pessoal:
- Linux/macOS: `~/.jarvis-dev/.env`
- Windows: `C:\Users\seu-usuario\.jarvis-dev\.env`

Você pode criá-lo manualmente ou ir direto para o assistente de credenciais usando:

```bash
jarvis config credentials
```

Ou através do menu interativo de `jarvis config` selecionando `"Credenciais — configurar .env pessoal"`.

Edite com suas credenciais:

```env
# Gemini API — obrigatória para funcionalidades de IA
GEMINI_API_KEY=sua-chave-do-gemini
# Modelo Gemini — opcional (padrão: gemini-flash-latest)
GEMINI_MODEL=gemini-flash-latest
# GitHub — necessário para os comandos de Pull Request
GITHUB_TOKEN=ghp_seu-token
# Jira — necessário para os comandos do Jira
JIRA_DOMAIN=sua-empresa.atlassian.net
JIRA_EMAIL=seu-email@empresa.com
JIRA_API_TOKEN=seu-token-jira
# Yahoo — opcional, só para jarvis email clean --imap (senha de app, não a senha da conta)
YAHOO_EMAIL=seu-email@yahoo.com.br
YAHOO_APP_PASSWORD=sua-senha-de-app
```

Variáveis opcionais: `GEMINI_DAILY_LIMIT`, `GEMINI_WARNING_THRESHOLD`, `JARVIS_DEV_DIR` (troca a pasta `~/.jarvis-dev`) e `JARVIS_DEBUG=1` (mostra o erro técnico completo).

### 2. Configuração do projeto (`.jarvis-dev.json`)

Você pode configurar o arquivo `.jarvis-dev.json` do seu projeto de forma interativa através do comando:

```bash
jarvis config
```

Se executado fora de um repositório Git, o `jarvis config` ajusta as opções contextualmente e permite configurar um fallback global do Jira — salvo em `~/.jarvis/preferences.json`, junto das demais preferências — usado automaticamente quando não há `.jarvis-dev.json` local.

Ou, se preferir, crie o arquivo `.jarvis-dev.json` manualmente na raiz do seu projeto:

```json
{
  "jira": {
    "projectKey": "SDG",
    "projectId": "10033",
    "issueType": "Tarefa"
  },
  "git": {
    "protectedBranch": "main",
    "developmentBranch": "dev"
  }
}
```

| Campo | Descrição | Exemplo |
| :--- | :--- | :--- |
| `jira.projectKey` | Chave do projeto no Jira | `"SDG"` |
| `jira.projectId` | ID numérico do projeto | `"10033"` |
| `jira.issueType` | Tipo de issue ao criar tasks | `"Tarefa"` |
| `git.protectedBranch` | Branch protegida | `"main"` |
| `git.developmentBranch` | Branch de desenvolvimento | `"dev"` |

Se o arquivo `.jarvis-dev.json` não existir, os comandos Git funcionam normalmente. Para o Jira, o Jarvis busca a configuração nesta ordem: `.jarvis-dev.json` do projeto → fallback global em `~/.jarvis/preferences.json` (`jiraProjectKey`, `jiraProjectId`, `jiraIssueType`) → solicitação interativa, se nada estiver configurado.

#### Preferências globais (`jarvis config`)

Além do `.jarvis-dev.json`, o `jarvis config` permite ajustar (salvos em `~/.jarvis/preferences.json`):

| Preferência | Opções | Padrão |
| :--- | :--- | :--- |
| Ao abrir `jarvis` sem args | `menu` (interativo Clack) ou `commands` (só lista CLI) | `menu` |
| Estilo do menu | `live` ou `classic` (ambos Clack autocomplete) | `live` |
| Ao selecionar projeto | `new-tab`, `new-window`, `shell-cd`, `none` | `new-tab` |
| Workspace / projetos | pasta-pai, lista gerenciada, seletor no lançamento | — |

Como descobrir o `projectId`:

```bash
jarvis jira list
```

Se ainda não tiver o `.jarvis-dev.json`, o comando exibirá uma mensagem com instruções. Você também pode consultar o administrador do Jira ou verificar a URL ao acessar o projeto no navegador.

### 3. Configuração de voz (`~/.jarvis-dev/voice.json`)

Criado automaticamente por `jarvis voz --setup` e `jarvis voz --config`. Edite manualmente se precisar:

```json
{
  "audioDevice": "Microphone Array (Realtek Audio)",
  "whisperPath": "C:\\Users\\voce\\whisper.cpp\\Release\\whisper-cli.exe",
  "modelPath": "C:\\Users\\voce\\whisper.cpp\\models\\ggml-small.bin",
  "voskModelPath": "C:\\Users\\voce\\.jarvis-dev\\vosk-models\\vosk-model-small-pt-0.3",
  "voskPythonCmd": "py",
  "voskPythonArgs": ["-3.12"],
  "engine": "whisper",
  "wakeKeyword": "jarvis",
  "language": "pt",
  "whisperThreads": 4,
  "commandMaxMs": 12000,
  "commandSilenceMs": 1500,
  "sessionTimeoutMs": 30000,
  "voiceOutputMode": "session-window",
  "greetOnWake": true,
  "greetingName": "Yuri",
  "wakeGreeting": "",
  "wakeFarewell": "Precisando é só chamar",
  "followUpEnabled": false,
  "followUpPhrase": "Mais alguma coisa?",
  "ttsEngine": "piper",
  "piperModelPath": "C:\\Users\\voce\\.jarvis-dev\\piper-models\\pt_BR-faber-medium.onnx"
}
```

| Campo | Descrição | Padrão |
| :--- | :--- | :--- |
| `audioDevice` | Nome do microfone (Windows) | auto-detectado |
| `whisperPath` | Caminho do `whisper-cli.exe` | detectado pelo setup |
| `modelPath` | Caminho do modelo `.bin` do whisper | detectado pelo setup |
| `voskModelPath` | Caminho do modelo Vosk | detectado pelo setup |
| `voskPythonCmd` / `voskPythonArgs` | Comando Python para o Vosk | detectado pelo setup |
| `engine` | Engine principal (`"whisper"` ou `"vosk"`) | `"whisper"` |
| `wakeKeyword` | Palavra de ativação | `"jarvis"` |
| `language` | Idioma do whisper | `"pt"` |
| `whisperThreads` | Threads de CPU para o whisper | `4` |
| `commandMaxMs` | Tempo máximo de gravação de um comando | `12000` |
| `commandSilenceMs` | Silêncio (em ms) para encerrar a gravação | `1100` |
| `dictationIdleMs` | Silêncio (em ms) para encerrar o modo ditado | `90000` |
| `sessionTimeoutMs` | Duração da sessão após wake word (em ms) | `30000` |
| `voiceOutputMode` | `same-terminal`, `new-tab`, `new-window` ou `session-window` | `session-window` |
| `greetOnWake` | Fala saudação/despedida na ativação/encerramento | `true` |
| `greetingName` | Nome usado nas variações de saudação | `null` |
| `wakeGreeting` | Saudação fixa customizada (vazio usa variações por período) | `""` |
| `wakeFarewell` | Frase falada ao encerrar a sessão de voz | `"Precisando é só chamar"` |
| `ttsEnabled` | `false` desliga a fala | `true` |
| `ttsMaxChars` | Tamanho máximo de cada fala, em caracteres | `300` |
| `wakeAssist` | Usa o Whisper base para reconhecer "Jarvis" | `true` |
| `wakeVariants` | Palavras extras que o Vosk ouve no lugar de "Jarvis" | `[]` |
| `voiceThreshold` | Volume mínimo de voz, de 0 a 1 | calculado pelo ruído |
| `speakListLimit` | Listas até este tamanho são lidas; acima, ele pergunta | `5` |
| `slowNotice` | Diz "Tá rodando, um instante" em comando demorado | `true` |
| `commandTimeoutMs` | Tempo máximo de um comando por voz | `300000` |
| `followUpEnabled` | Pergunta se há mais algum comando após executar ação | `false` |
| `followUpPhrase` | Texto falado quando `followUpEnabled` está ativo | `"Mais alguma coisa?"` |
| `ttsEngine` | Voz da resposta: `"natural"`, `"piper"` ou `"sapi"` | `"piper"` |
| `piperModelPath` | Caminho do modelo `.onnx` do Piper | detectado pelo setup |

### 4. Configuração de OCR (`~/.jarvis-dev/ocr.json`)

Criado automaticamente na primeira execução de `jarvis transcrever`. Guarda o Python detectado (com a biblioteca RapidOCR):

```json
{
  "pythonCmd": "py",
  "pythonArgs": ["-3.12"],
  "pythonLabel": "py -3.12",
  "detectedAt": "2026-10-01T12:00:00.000Z"
}
```

### 5. Configure o perfil do desenvolvedor (opcional)

```bash
jarvis profile setup
```

O Jarvis tentará identificar automaticamente os dados do desenvolvedor usando o perfil do Git e a conta autenticada do GitHub.

## 🔑 Onde obter as chaves

| Serviço | Local |
| :--- | :--- |
| Gemini API | https://aistudio.google.com/apikey |
| GitHub Token | https://github.com/settings/tokens |
| Jira API Token | https://id.atlassian.com/manage-profile/security/api-tokens |

Para usar os comandos de Pull Request, o token do GitHub precisa ter permissões suficientes para acessar e gerenciar os repositórios utilizados.

## 📋 Uso e Comandos

Rode `jarvis` sem argumentos para o menu (ou a lista de comandos, conforme a preferência). Comandos diretos sempre funcionam: `jarvis status`, `jarvis commit`, etc. Force o menu com `jarvis menu` e a lista com `jarvis help`.

### Projeto

| Comando | Descrição |
| :--- | :--- |
| `jarvis init` | Inicializa um repositório Git |
| `jarvis status` | Mostra o status do repositório |
| `jarvis pull` | Atualiza a branch atual usando `git pull` |
| `jarvis pull --todos` | Atualiza todos os projetos. Só avança quando não há nada seu no caminho; o resto ele pula e diz o motivo |
| `jarvis update` | Atualiza o Jarvis usando `git pull` e `npm install` |
| `jarvis config` | Configura projeto e preferências (menu, workspace, abertura de pasta) |
| `jarvis config credentials` | Abre diretamente a configuração das credenciais pessoais (`.env`) |
| `jarvis today` | Exibe o resumo do dia (issues, PRs, status) |
| `jarvis scan [n]` | Varre subpastas e lista repos Git (até `n` níveis, padrão 4) |
| `jarvis add [path]` | Valida a pasta e adiciona à lista de projetos gerenciados |
| `jarvis use` | Seleciona um projeto e abre o caminho no terminal |
| `jarvis setup` | Setup Windows: libera `jarvis` sem `.cmd`, instala shim e perfil PS |
| `jarvis menu` | Abre o menu interativo |
| `jarvis help` | Lista os comandos no terminal |

### Commit

| Comando | Descrição |
| :--- | :--- |
| `jarvis commit` | Analisa as alterações, permite escolher todos os arquivos ou selecionar manualmente, e gera uma mensagem de commit com IA |
| `jarvis merge [origem] [destino]` | Faz merge entre branches (padrão: `dev` → `main`) |
| `jarvis release` | Executa o fluxo de release (tag, push e merge `dev` → `main`) |
| `jarvis undo` | Desfaz o último commit (soft reset) |

### Branches

| Comando | Descrição |
| :--- | :--- |
| `jarvis branch list` | Lista as branches locais |
| `jarvis branch create <nome>` | Cria uma nova branch |
| `jarvis branch switch <nome>` | Troca para outra branch |

### Revisão e Documentação

| Comando | Descrição |
| :--- | :--- |
| `jarvis review` | Revisa alterações com IA (somente leitura) |
| `jarvis review staged` | Revisa apenas o que está staged |
| `jarvis review projeto` | Avalia o projeto inteiro com IA (somente leitura) |
| `jarvis docs` | Gera/atualiza `README.md` com IA |
| `jarvis docs changelog` | Gera/atualiza `CHANGELOG.md` com IA |

A revisão leva as regras do projeto (`CLAUDE.md`, `AGENTS.md`), um roteiro do que costuma dar errado na stack (Django, Expo, Android, Node, web) e o número real das linhas. Cada problema precisa de `arquivo:linha` e de uma situação concreta; o que não coube é listado. O changelog usa os commits desde a última versão.
| `jarvis analyze` | Analisa arquitetura do projeto (somente leitura) |
| `jarvis ux` | Analisa a experiência de uso, com ou sem telas (somente leitura) |
| `jarvis check` | Verifica dependências, segredos no código, Git e configuração. `--sem-ia` não envia os achados à IA |
| `jarvis agenda [amanha\|semana\|conectar\|desconectar]` | Compromissos do Google Agenda |
| `jarvis rotina [nome\|criar\|apagar]` | Vários pedidos com um nome |
| `jarvis tv [procurar\|usar\|ligar\|desligar]` | Controla a TV ou a TV Box da rede de casa |
| `jarvis disco` | O que mais ocupa o disco, sem apagar nada |
| `jarvis celular enviar` | Atualiza o aplicativo no celular sem cabo, pelo Tailscale |
| `jarvis celular instalar` | Gera o aplicativo Android, instala pelo cabo e mostra o código para parear |
| `jarvis celular [parear\|cabo\|tailscale\|lista\|remover]` | Conexões do celular. Veja `docs/celular.md` |

### Pull Requests

| Comando | Descrição |
| :--- | :--- |
| `jarvis pr list` | Lista as Pull Requests abertas |
| `jarvis pr view <n>` | Mostra os detalhes de uma Pull Request |
| `jarvis pr diff <n>` | Mostra as alterações de uma Pull Request |
| `jarvis pr review <n>` | Analisa uma Pull Request usando IA |
| `jarvis pr checkout <n>` | Faz checkout da branch de uma Pull Request |
| `jarvis pr approve <n>` | Aprova uma Pull Request |
| `jarvis pr request-changes <n>` | Solicita alterações em uma Pull Request |
| `jarvis pr comment <n>` | Adiciona um comentário a uma Pull Request |
| `jarvis pr merge <n>` | Faz merge de uma Pull Request |
| `jarvis pr close <n>` | Fecha uma Pull Request sem realizar merge |

### Jira

| Comando | Descrição |
| :--- | :--- |
| `jarvis jira list [active|all|done]` | Lista issues do Jira por status |
| `jarvis jira list mine [done|all]` | Lista issues atribuídas a você |
| `jarvis jira list of <nome> [active|done|all]` | Lista issues atribuídas a outra pessoa |
| `jarvis jira resumo [mine|of <nome>]` | Resumo por status das tasks com total |
| `jarvis jira export [mine|of <nome>] [--out <path>]` | Exporta tasks em Markdown (limpa arquivos > 30 dias) |
| `jarvis jira view <issue>` | Mostra os detalhes de uma issue |
| `jarvis jira move <issue>` | Move uma issue para outro status |
| `jarvis jira create` | Cria uma nova task, com IA, edição multilinha, status desejado e fluxo de revisão |
| `jarvis jira edit <issue>` | Edita título, descrição ou responsável de uma issue |
| `jarvis jira delete <issue>` | Exclui uma issue permanentemente |
| `jarvis report <issue>` | Gera relatório de desenvolvimento (Jira + commits + diffs) |
| `jarvis report --since 7d` | Gera relatório de commits de um período (sem issue) |

### OCR

| Comando | Descrição |
| :--- | :--- |
| `jarvis transcrever <imagem>` | Extrai texto da imagem com OCR híbrido (RapidOCR local + Gemini Vision) |
| `jarvis transcrever <imagem> --local` | Força o OCR local (sem IA) |
| `jarvis transcrever <imagem> --ia` | Força transcrição via Gemini Vision |
| `jarvis tr <imagem>` | Alias de `transcrever` |

### Voz

| Comando | Descrição |
| :--- | :--- |
| `jarvis voz "frase"` | Simula o reconhecimento de voz (modo simulação) |
| `jarvis voz --ouvir` | Push-to-talk: grava, transcreve e executa |
| `jarvis voz --wake` | Escuta contínua da wake word (Vosk) com modo sessão |
| `jarvis voz --voz-natural` | Instala a voz mais humana, com 10 opções. Offline, cerca de 400 MB |
| `jarvis voz --setup [--engine whisper|vosk|piper]` | Baixa e configura whisper.cpp, Vosk ou Piper |
| `jarvis voz --setup --gpu` | Whisper na placa de vídeo (Vulkan, Windows x64) com o modelo large-v3-turbo |
| `jarvis voz --config` | Configura caminhos, microfone e idioma manualmente |
| `jarvis voz --listar-microfones` | Lista microfones disponíveis (Windows) |
| `jarvis voz --pausar [30m|2h|...]` | Pausa o listener de voz |
| `jarvis voz --voltar` | Retoma o listener pausado |
| `jarvis voz --status` | Mostra o que o listener está fazendo (aguardando, escutando, transcrevendo, processando, falando, pausado, erro) |
| `jarvis voz --cancelar` | Interrompe a fala ou o comando em andamento |
| `jarvis voz --parar` | Encerra o listener |
| `jarvis voz --diagnostico` | Confere cada peça da voz e diz o que corrigir |
| `jarvis voz --instalar-startup` | Fica ouvindo desde o login, sem janela |
| `jarvis voz --remover-startup` | Remove wake word do startup |

### Histórico

| Comando | Descrição |
| :--- | :--- |
| `jarvis history` | Mostra o histórico de eventos do Jarvis |
| `jarvis history sync` | Sincroniza commits manuais (feitos fora do Jarvis) |

### Perfil

| Comando | Descrição |
| :--- | :--- |
| `jarvis profile setup` | Configura o perfil do desenvolvedor |
| `jarvis profile show` | Mostra o perfil atualmente configurado |
| `jarvis profile edit` | Permite editar manualmente o perfil |

### Outros

| Comando | Descrição |
| :--- | :--- |
| `jarvis ignore` | Gerencia a lista de arquivos ignorados com IA ou manualmente |

### Contexto para IA

| Comando | Descrição |
| :--- | :--- |
| `jarvis contexto` | Gera o CONTEXT.md da pasta atual |
| `jarvis contexto https://github.com/dono/repo` | Clona em pasta temporária, analisa e apaga |
| `jarvis contexto topx --pacote feature --objetivo "..." --copiar` | Monta um pacote para colar em qualquer IA |

Opções: `--max-chars N` (20000), `--max-commits N` (50), `--out <arquivo>`, `--copiar`, `--sem-ia`, `--objetivo "texto"` (gera também PROMPT.md) e `--com-regras` (anexa `~/.jarvis-dev/ai-rules.md`). Sem `--out`, salva em `~/.jarvis-dev/contexts/<dono>__<repo>/`. Em projeto local ou privado, a IA só recebe o contexto se você confirmar.

**Pacote para qualquer IA.** `--pacote` aceita `criar`, `feature` ou `auditoria`, e o projeto pode ser uma pasta ou o nome dele. Ele junta o objetivo, os seus textos (`nucleo.md` e `roteiros/<tipo>.md`), a ficha viva do projeto (branch, alterações, commits e testes, medidos na hora), o `CLAUDE.md` ou `AGENTS.md`, o guia Android se o projeto for de celular e os títulos dos seus padrões. Os textos ficam em `~/contexto-ia`, ou na pasta de `JARVIS_CONTEXTO_DIR`.

- Nenhuma IA é chamada e nada é gravado no projeto. O pacote envia o texto só quando você o cola em algum lugar.
- Cada parte tem um limite de tamanho. O que não coube é avisado na tela e no próprio texto.
- `criar` sem indicar um projeto não leva nada da pasta atual.
- Em projeto com só uma parte de celular, cite o aplicativo Android no objetivo para levar o guia.

### E-mail (Yahoo)

| Comando | Descrição |
| :--- | :--- |
| `jarvis email clean [--limit N] [--categoria nome] [--conta nome] [--imap]` | Classifica os não lidos em importante, normal e lixo. Nada é movido, apagado ou marcado como lido |
| `jarvis email regras` | Cria e confere o arquivo de regras `~/.jarvis-dev/email-rules.yaml` |

1. Instale o Thunderbird, adicione a conta e espere a caixa de entrada baixar.
2. Teste com `jarvis email clean --limit 20`.

Nenhuma credencial é necessária: o Jarvis só lê os arquivos do perfil, mesmo com o Thunderbird aberto. O que é lido ou não vem do índice `INBOX.msf`; os cabeçalhos vêm do `INBOX`. E-mails novos aparecem depois que o Thunderbird sincroniza.

A classificação é feita no computador, com base no remetente, no assunto e nos cabeçalhos de envio em massa. Cada e-mail mostra o motivo. Suas regras valem primeiro:

```yaml
importante:
  remetentes:
    - minha-empresa.com.br      # domínio, inclui subdomínios
  assuntos:
    - rematrícula               # trecho do assunto
lixo:
  remetentes:
    - loja-que-nao-leio.com
```

Remetente que não passa na verificação do Yahoo (DMARC) nunca aparece como importante, porque pode ser falso.

- `--categoria lixo`: mostra só uma categoria.
- `--conta gmail`: escolhe a conta quando há mais de uma.
- `--imap`: conecta direto ao Yahoo, sem o Thunderbird. Exige `YAHOO_EMAIL` e `YAHOO_APP_PASSWORD` (senha de app) em `~/.jarvis-dev/.env`.

#### Quarentena (tirar o lixo antigo da entrada)

| Comando | Descrição |
| :--- | :--- |
| `jarvis email quarentena` | **Simulação** (padrão): mostra o que sairia da entrada |
| `jarvis email quarentena --instalar` | Gera a extensão do Thunderbird (uma vez só) |
| `jarvis email quarentena --confirmar` | Move, depois de você digitar `mover`, e espera o resultado |
| `jarvis email quarentena --mensagem <id> --confirmar` | Um e-mail escolhido. É o que abre com "tira esse e-mail da entrada" |
| `jarvis email quarentena --status` | Mostra o que falta na ligação com o Thunderbird e as últimas ordens |
| `jarvis email quarentena --desfazer` | Simula a volta; com `--confirmar`, devolve |
| `jarvis email quarentena --cancelar` | Desiste de uma ordem que ainda não rodou |

Filtros: `--limite N` (padrão 100), `--dias N` (padrão 7) e `--remetente loja.com`.

- **Só neste computador:** a classificação, a simulação e a ordem aprovada.
- **Também no Yahoo:** a mudança. A conta é IMAP, então o e-mail sai da entrada no site e no celular e vai para a pasta "Jarvis Quarentena".
- Quem move é o Thunderbird, por uma extensão sem acesso à internet e sem permissão de apagar ou enviar. O Jarvis continua sem gravar nada nos arquivos dele.
- Só entram e-mails classificados como lixo, não lidos e sem estrela. O que você ler ou marcar antes da execução fica onde está.
- Comece com `--limite 1` e confira no site do Yahoo antes de mover mais.

Quem move é o Thunderbird, então ele precisa estar aberto. Se estiver fechado, o `--confirmar` o abre e espera a extensão responder antes de pedir a palavra.

A extensão 1.2.0 procura só os e-mails escolhidos, em vez de ler a caixa inteira. A 1.1.0 continua funcionando, mais devagar. O Jarvis refaz o arquivo sozinho quando muda, mas a instalação no Thunderbird é sua: diga "instala a extensão" ou rode `jarvis email quarentena --instalar`, e instale por cima da antiga.

**Por voz ou no painel**, nada precisa ser digitado. O Jarvis diz quantos e quais e-mails são, e só move com o seu "sim":

| Diga | O que acontece |
|---|---|
| "Limpa meus e-mails" | Propagandas não lidas com mais de 7 dias vão para a quarentena |
| "É tudo lixo, exclui" | O que está na quarentena vai para a lixeira |
| "Apaga esse e-mail", "apaga os e-mails do LinkedIn" | Vão para a lixeira |
| "Traz os e-mails de volta" | Desfaz a última mudança |
| "Como está a quarentena?" | Quantos e-mails estão lá |

Excluir é mandar para a lixeira da conta: o Jarvis nunca apaga de vez. O Yahoo esvazia a lixeira sozinho depois de alguns dias, e aí não há volta. Ao mover vários de uma vez, os importantes e os com estrela ficam de fora.

### Check-up e avisos

| Comando | Descrição |
| :--- | :--- |
| `jarvis auditoria [projeto]` | Testa de verdade: saúde do Jarvis, frases que falharam, testes e segurança. `--rapida` pula os testes |
| `jarvis auditoria --todos` | Confere todos os projetos e mostra primeiro os que mais precisam de atenção, sem rodar os testes |
| `jarvis auditoria --corrigir` | Abre o agente com o que foi achado: ele planeja, cria testes e só altera com a sua aprovação |
| `jarvis checkup` | O que merece atenção hoje: e-mail, Jira, Git e GitHub |
| `jarvis checkup --notificar` | Também mostra uma notificação do Windows |
| `jarvis email watch` | Avisa quando chega e-mail importante (Ctrl+C encerra) |

Tudo é só leitura. Com o painel aberto, o check-up roda sozinho uma vez por dia, a partir das 8h, e os e-mails importantes novos aparecem na conversa. Use `jarvis painel --avisos` para receber também as notificações.

### Painel

| Comando | Descrição |
| :--- | :--- |
| `jarvis painel` | Abre o painel em `http://127.0.0.1:4747` |
| `jarvis painel --sem-voz` | Abre sem ligar o microfone (o normal é já abrir ouvindo) |
| `jarvis painel --encerrar` | Encerra de vez |
| `jarvis painel --abrir` | Abre como aplicativo, sem prender o terminal. Se já estiver no ar, só abre a janela |
| `jarvis atalho` | Cria o ícone do Jarvis na área de trabalho e no menu Iniciar (`--remover` desfaz) |

Opções: `--porta N` e `--sem-navegador`. Ctrl+C fecha. **Fechar** só some com a janela: o Jarvis continua ouvindo, e "Jarvis, abre a interface" a traz de volta. **Desligar** encerra de vez e pede um segundo clique. O atalho liga os avisos. Por voz: "Jarvis, abre o painel".

O que você escreve no painel passa pelo mesmo núcleo da voz: mesmos comandos, mesma IA e mesmas confirmações. A conversa por voz aparece nele mesmo quando a escuta foi iniciada em outro terminal. Cada cartão é uma linha da lista `MODULOS` em `src/painel/web/app.js`, o que facilita criar outros. O painel só aceita conexões deste computador, exige o link gerado pelo comando e guarda a conversa apenas na memória. Pelo celular, o aplicativo mostra o mesmo painel, com botão de falar e a tela do computador: veja [docs/celular.md](docs/celular.md).

Clique em "importantes", "normais" ou "lixo" para filtrar a lista. Marque as caixinhas e use **Excluir marcados** para tirar vários de uma vez. A conta é de e-mails, não de linhas: os repetidos aparecem em uma linha só ("3 iguais") e saem juntos, menos entre os importantes, em que sai um por vez. A lixeirinha exclui um e-mail, e no lixo há "Excluir todos". Tudo pergunta antes e manda para a lixeira da conta, onde dá para desfazer. Depois do "sim", eles somem da lista na hora e o resto acontece em segundo plano: você já pode fazer outro pedido.

**Ver a TV** mostra a tela da TV Box, com os botões do controle, igual ao aplicativo do celular.

Clique em um e-mail da lista para lê-lo ao lado. É só leitura: ele continua como não lido, as imagens não são carregadas, os links mostram só o site e nada vai para a IA. Clique em um projeto para ver a situação, copiar o contexto, fazer a checagem de segurança ou abrir o agente.

O botão **Comandos** lista tudo o que o Jarvis faz, com busca, copiar e executar. Consultas rodam direto; o resto pergunta antes e abre uma janela. O detalhe de um projeto mostra o resumo do README, as branches e os últimos commits; **Ler README** abre o arquivo inteiro.

O ícone do e-mail sai do domínio do remetente, com desenhos que já vêm no Jarvis: nada é buscado na internet. Sem marca conhecida, aparecem as iniciais. Remetente não confirmado nunca ganha ícone de marca.

Se o Jarvis for atualizado com o painel aberto, um aviso aparece no topo. `jarvis painel --abrir` fecha o antigo e abre o atual.

### Jarvis sempre ouvindo

Com `jarvis voz --instalar-startup`, o Jarvis ouve desde o login, sem janela. Diga "Jarvis" e peça: ele atende com a interface fechada. "Abre a interface" (ou "o onboard", "o painel") mostra a janela, e "abre tudo" traz também o Thunderbird e, se for a sua IA local, o `fcc-server`. Se preferir que só dizer "Jarvis" já abra tudo, use `"autoOpen": true` em `~/.jarvis-dev/voice.json`. Se a escuta cair, ela volta sozinha.

Ao abrir, o painel ocupa a tela inteira (F11 esconde também a barra do Windows) e abre o Thunderbird em segundo plano, para os e-mails se atualizarem sozinhos; se ele fechar, volta em até 5 minutos. Dito "fecha o Thunderbird", ele fica fechado até o painel abrir de novo.

Para interromper uma resposta, é só falar por cima. Vale também nas perguntas: se você cortar logo no começo e disser "sim", o Jarvis repete a pergunta antes de fazer.

O Thunderbird e o `fcc-server` rodam em segundo plano, sem janela; só o painel aparece. Para ver o Thunderbird, clique no ícone dele ou diga "abre o Thunderbird". Se você fechar essa janela, ele encerra e volta escondido no próximo "abre tudo".

Para fechar, peça: "fecha o Thunderbird", "desliga o servidor de IA" ou "fecha o painel" (a escuta continua). O Thunderbird é fechado como no X, sem forçar.

### Controlar o computador (Windows)

Por voz, no painel ou pelo celular:

- **Abrir e fechar:** "abre a Steam", "abre o jogo Terraria", "abre o YouTube", "fecha o Brave". Só abre o que o Windows e a Steam já listam; o nome falado nunca vira caminho nem comando. Fechar é como clicar no X: o programa ainda pergunta se quer salvar.
- **Navegador:** "entra no YouTube lá no Brave", "pesquisa Linkin Park no YouTube", "usa sempre o Brave". Se ele errar, corrija: "eu falei no Brave, não no Chrome", e ele refaz e passa a usar esse.
  Para fechar um navegador com várias abas, ele diz quantas são e pergunta; com o seu "sim", aceita também o aviso "Fechar todas as guias?".
  Google e as IAs abrem no Chrome; YouTube, Kick e Twitch, no Brave. "Aonde você abriu?" responde em qual foi.
- **Reagir:** "curte a última mensagem da Ana", "agora bota um coração", "reage com o riso na mensagem do Bruno". São três reações: 👍, ❤️ e 😂.
- **Abas:** "quantas abas tem no Brave?", "fecha as três primeiras abas", "apaga a primeira aba do Brave", "fecha a aba do YouTube", "fecha as outras abas", "abre outra aba no Chrome". Para fechar mais de uma, ele diz quais são e pergunta.
- **Pastas:** "abre a pasta downloads", "abre a pasta nick site", "abre o explorador".
- **Som e música:** "quanto está o volume", "aumenta 5", "volume em 30", "tira o som", "próxima música", "pausa a música". A resposta traz o valor lido do Windows.
- **Agenda:** "coloca dentista na agenda dia 3 às 15h" pergunta e salva no Google Agenda, no navegador em que a sua conta está aberta. O painel avisa 30 e 5 minutos antes e quando aparece um compromisso novo.
- **Mudar a agenda:** "apaga a consulta de amanhã", "me avisa às 6 da manhã", "me avisa uma hora antes da consulta".
- **Mensagem com hora marcada:** "agenda uma mensagem no WhatsApp para a Ana amanhã às 9 dizendo bom dia". Também "à meia-noite" e "mais tarde às 10". O computador precisa estar ligado e desbloqueado, com o painel aberto; se passar 15 minutos da hora, ele não envia e avisa.
- **Notion:** "liga o meu Notion" abre a página do token no aplicativo (uma vez só). Crie, copie, e o Jarvis percebe e liga sozinho: ele só confere a área de transferência nos 15 minutos seguintes ao pedido. Depois: "quais são minhas tarefas no Notion", "coloca comprar café no Notion", "marca comprar café como concluída no Notion", "apaga comprar café do Notion" (vai para a lixeira do Notion).
- **Mexer na janela aberta:** "clica em Entrar", "clica no primeiro vídeo", "escreve react no campo de pesquisa", "aperta enter", "rola para baixo", "fecha essa janela". Botão que envia, apaga ou compra pergunta antes.
- **Favoritos do Chrome:** "abre a pasta IA dos favoritos" diz o que tem nela e pergunta qual abrir; "vai lá na IA e entra no Kimi" abre direto. Também basta o nome: "entra na minha faculdade", "abre o Coolify", "abre meu Drive". Abre no Chrome, na conta em que você já entrou.
- **Limpar o ChatGPT:** "exclui do ChatGPT a conversa capital da França". Pode dizer mais de uma. Ele pergunta com os títulos antes, porque lá não há lixeira.
- **Perguntar a outra IA:** "entra no ChatGPT e escreve qual a capital da França". Funciona com ChatGPT, Claude, Gemini, Perplexity, DeepSeek, Copilot e Kimi, e com mais de uma: "abre o ChatGPT e pergunta X, depois abre o Gemini e pergunta Y". Se a página não aceitar (sem conta aberta, por exemplo), ele copia o texto para você colar.
- **Menus do Valorant:** "abre o Valorant e procura partida", "abre a loja do Valorant". Ele lê a tela com o leitor de texto do Windows, sem enviar imagem, e pergunta antes. Só clica com o menu inicial na tela. A Riot pode punir contas por programas que clicam sozinhos: use por sua conta. O clique traz o jogo para a frente por um instante.
- **Corrigir a pesquisa:** "apaga o primeiro Martim e coloca React" refaz a última pesquisa.
- **Print no WhatsApp:** "tira um print e manda pra Ana no WhatsApp", ou "tira um print do painel e manda pra mim mesmo". Pergunta e envia.
- **Mensagem e ligação:** "manda OK pro Felipe no WhatsApp", "liga para a Ana no Discord", "abre a conversa com o Felipe". Ele procura a pessoa no programa pelo som do nome ("Felipe" também acha Fellipe), diz o nome completo e o texto, e só envia ou liga depois do seu "sim". Se houver mais de um, pergunta qual. Tudo em segundo plano: a janela não aparece e você continua usando o computador. Só ligação e imagem usam a janela à vista. Ele não lê suas mensagens, mas abrir a conversa a marca como lida.
- **Áudio no WhatsApp:** "abre a conversa com a Ana e liga o áudio pra eu gravar". Ele abre a conversa e liga a gravação; você fala e clica em enviar.
- **Corrigir no meio da fala:** "pesquisa blues, quer dizer, dark blues" vale só o final. Funciona em mensagem, pesquisa, IA e programa.
- **Trocar a conta do Discord:** "desloga do Discord" abre as configurações, e você clica em Sair. Senha é sempre com você.
- **Aceitar um acesso:** "aceita o login do Discord" acha o e-mail e abre o botão de confirmar no navegador, depois do seu "sim". Só vale com remetente confirmado e link do mesmo site. Serve para outros serviços.
- **Lugar errado:** "não, no PC" ou "não, no celular" repete o último "abre" no outro aparelho.
- **Computador:** "bloqueia o computador", "minimiza tudo". Desligar e reiniciar perguntam antes e dão um minuto: "cancela o desligamento".

### Falar com naturalidade

**O assunto continua.** Depois de pedir algo no celular, "abre as configurações nessa parte" e "entra na opção tela" seguem no celular. Depois de falar de um projeto, "agora faz o check nele" vale para ele.

| Você diz | O que acontece |
|---|---|
| "Pronto, permiti. Vê agora" | Repete o pedido que esperava a permissão |
| "Tenta de novo" | Repete a última consulta. Mensagem e exclusão nunca se repetem assim |
| "Isso, no meu celular" | Refaz o pedido no celular, e não no computador |
| "Você pode fazer auditoria de outros projetos?" | Responde e pergunta qual; diga só o nome |
| "Faz o git pull em todos os projetos" | Atualiza cada um, sem mexer no que é seu |
| "Abre o painel", "a interface", "o onboarding", "o assistente pessoal", "abrir Jarvis" | Abre o painel |

**Fechar e desligar.** "Fecha tudo" diz quais programas vai fechar e pergunta; o painel e o terminal ficam. "Fecha tudo menos o Chrome" poupa um. "Fecha o terminal" pergunta à parte. O computador só desliga se a frase for só isso: conversa comprida que cita desligar não conta. "Você vai desligar o PC?" responde sim ou não. "Desliga o monitor" e "liga o monitor" funcionam por voz e pelo celular.

**Recados bem escritos.** "Manda mensagem pro meu irmão perguntando como ele tá e que horas ele vai voltar" vira duas mensagens: "E aí, mano, tudo bem?" e "Que horas você vai voltar?". Ele põe maiúscula, vírgula, ponto e interrogação. Para ir palavra por palavra, diga "escreve exatamente assim".

**Os últimos e-mails.** "Apaga os últimos cinco e-mails do lixo" mostra quais são e pergunta antes de mandar para a lixeira.

**Televisão ligada.** Ele acompanha o volume de quem chamou e ignora vozes mais baixas ao fundo. Se a TV estiver tão alta quanto você, ainda pode confundir.

**Nomes que se escrevem diferente.** "Felipe com dois L's" vira Fellipe, e "nenhum desses, é o…" troca a pessoa e mantém o recado.

**Mensagem só sai depois do seu "sim".** "Manda pra Ana, por favor. Fala: oi, tudo bem?" mostra antes para quem vai, em qual programa e o texto exato, já sem o "por favor" e o "fala". Se houver outra Ana, ele avisa, e basta dizer "quero a Ana Lima". Se o texto ainda parecer um pedido ao Jarvis, ele não envia e pede só o recado.

Se ele ouvir "tchau" com uma pergunta em aberto, confere antes de encerrar. "Desligar" encerra a conversa.

| Diga | O que acontece |
|---|---|
| "Quais e-mails eu tenho?" | Total de não lidos e os importantes mais recentes |
| "Acha o e-mail do GitHub que deu falha no Nick site" | Procura entre os não lidos, conta o que é e abre no painel |
| "Lê esse e-mail" | Lê em voz alta, neste computador |
| "Leva esse erro para o agente" | Busca no GitHub o registro do erro e, com o seu "sim", abre o agente no projeto certo |
| "Abre o agente no projeto Veto para corrigir o login" | Abre o agente já com a tarefa. Ele planeja antes de alterar |
| "Tira esse e-mail da entrada" | Vai para a quarentena, depois do seu "sim" |
| "O que fazem o review, o check e o UX?" | Explica cada comando, sem IA |
| "Quanto espaço tem no disco?", "o que está pesando no PC?", "a internet caiu?" | Responde na hora, sem IA |
| "Abre as configurações de bluetooth", "liga o modo escuro", "tira um print" | Mexe no Windows. Esvaziar a lixeira, dormir e desligar perguntam antes |
| "Acha o arquivo orçamento", "abre o último download" | Procura nas suas pastas. Programas só são mostrados, nunca abertos |
| "Me lembra em 20 minutos de olhar o forno" | Avisa em voz alta, na tela e no celular |
| "Abre o YouTube no meu celular", "cadê o meu celular?" | Faz no celular (veja docs/celular.md) |
| "O workflow do projeto X está passando?" | Consulta o GitHub Actions. Serve no meio de outra pergunta |
| "Faz a mesma pesquisa com React na frente" | Refaz a última pesquisa |
| "Fecha o Chrome e aumenta o volume" | Faz um pedido por vez, até quatro |
| "Quais são os comandos?" | Abre a lista no painel, sem ler tudo |
| "Roda o comando UX no projeto Nick site" | Roda no projeto citado. O que altera algo pergunta antes |
| "Mostra o README do Nick site" | Coloca o arquivo inteiro na conversa. "Lê o README" fala o resumo |
| "Deixa eu ler", "não precisa falar" | Para de falar e espera você chamar |
| "Revisa o projeto inteiro" | `jarvis review projeto` |
| "Quantos projetos eu tenho e quantos têm README?" | Conta na sua pasta e diz quais não têm |
| "Como está o projeto Veto?" | Branch, alterações e último commit |

Os nomes dos projetos da pasta entram na dica do Whisper e são corrigidos pelo som (`Nixite` vira `Nick_site`). Um nome que não existe não roda no projeto atual.

Para interromper, **fale por cima**: a fala para e o começo da sua frase é aproveitado. A pergunta "Posso fazer?" só para com "Jarvis, para". Se a caixa de som muito alta atrapalhar, use `"bargeIn": false` em `~/.jarvis-dev/voice.json`.

### Agenda, rotinas, ditado, janelas e disco

| Frase | O que faz |
| :--- | :--- |
| "O que eu tenho amanhã?", "Qual é meu próximo compromisso?" | Lê o Google Agenda e os lembretes do Jarvis |
| "Modo trabalho" | Faz os passos da rotina, em ordem |
| "Hora de jogar", "bora jogar" | Abre Spotify, WhatsApp, Steam e Discord, confere se a conta do Discord é a sua (se for a de outra pessoa, sai dela) e pergunta qual jogo abrir |
| "Hora de trabalhar", "hora de estudar", "hora de descansar" | As mesmas rotinas, também no painel, em "Comandos", que mostra o que cada uma faz |
| "Entra na minha conta da Steam" | Escolhe a sua conta na tela da Steam. Antes, uma vez: "minha conta da Steam é…" |
| "Tô saindo de casa" | Desliga a TV e pergunta se desliga ou suspende o computador ("reinicia" também vale). Sem resposta, não faz nada |
| "Hora de dormir" | Desliga a TV e faz a mesma pergunta. Nunca desliga sozinho |
| "Modo dormir", "vou dormir", "suspende o computador" | Só o computador: pergunta e suspende, com os programas como estão |
| "Desliga tudo" | Pergunta se desliga ou suspende o computador. Não mexe na TV |
| "Bloqueia o computador", "suspende o computador", "desliga o computador", "reinicia o computador" | As quatro opções do menu do Windows. Bloquear é na hora; as outras perguntam antes |
| "Coloca o monitor no modo FPS", "coloca o monitor no modo economia" | Troca o modo de imagem do monitor, depois de você ensinar qual é cada um |
| "Quero uma feature nova no topx", "quero uma auditoria no nick site" | Pergunta e abre o agente no projeto, planejando com o roteiro certo. Dá para já dizer o que quer: "... para mostrar o ranking" |
| "Copia o pacote do topx", "copia o pacote de auditoria do nick site" | Copia o pacote de contexto, para colar em qualquer IA |
| "Quanto de bateria tem o mouse?" | Diz a carga do mouse sem fio (só Logitech com receptor) |
| "Desliga o monitor", "liga o monitor" | Desliga e liga o monitor (DDC/CI). Mexer no mouse ou no teclado também liga. Se o monitor não aceita, a tela só descansa |
| "Cheguei em casa", "modo cinema" | Rotinas de casa prontas. Para trocar os passos: "cria a rotina cinema com…" |
| "Deixe ligar o monitor" | É "desligar" mal ouvido: ele desliga. Vale também para TV, computador, luz e lanterna |
| "Como eu conecto a TV?", "procura a TV na rede", "liga a TV", "abre a Netflix na TV" | Controla Android com depuração pela rede e Roku |
| "Coloca Naruto temporada 2 episódio 5 no minuto 10 na TV", "coloca o filme Creed 2 na TV" | Vai direto ao ponto pedido. Sem o minuto, começa do início |
| "Em qual episódio eu parei em Black Clover?", "onde eu parei em Creed 2 na TV?" | Diz o episódio e o minuto, e avisa se ele já acabou. Só olha, sem pôr para tocar |
| "Agora coloca na temporada 2, episódio 16", "coloca no minuto 40" | Continua no título de que você falou. Se já estiver aberto, só muda o ponto |
| "Aumenta mais", "volta pra Globo" | Logo depois de falar da TV, o pedido é para ela |
| "Continua Black Clover na TV", "próximo episódio", "próximo vídeo", "pausa a TV", "pesquisa lofi no YouTube da TV" | Assiste pela TV Box: Brasil TV e YouTube |
| "Abre a Globo", "coloca no SBT na TV", "salva meus canais favoritos" | Troca de canal: primeiro nos seus favoritos, depois na pesquisa |
| "Volta 15 segundos", "avança um minuto na TV" | Pula no vídeo da TV. No celular, em Ver a tela → TV, há botões de 5 segundos |
| "Tem mensagem no WhatsApp do meu telefone?", "deixa a tela do celular ligada por 10 minutos" | Lê as notificações, com cartões na conversa, e ajusta o celular, com a sua permissão em Ajustes |
| "Minha mãe é a Marisa, meu pai é o Carlos" | Guarda quem é quem, para "manda oi pra minha mãe" |
| "Muda a reunião de amanhã para segunda às 15 horas" | Cria no horário novo e só depois apaga o antigo, com pergunta |
| "Coloca pagar a luz até sexta no Notion com prioridade alta" | Usa as colunas de data e de prioridade, se a tabela tiver |
| "Cancela (ou muda) a mensagem agendada para a Ana" | Mexe só na mensagem dessa pessoa |
| "Cria a rotina estudo com abre o Chrome e coloca o volume em 20" | Guarda uma rotina de até 16 passos |
| "Modo ditado" … "fim do ditado" | Escreve o que você fala onde o cursor estiver |
| "Digita: bom dia, tudo bem?" | Escreve só essa frase |
| "Modo rascunho" … "pode colar" | Guarda o que você fala e só escreve quando você pedir. Entende "pensando bem, tira essa parte", "apaga a última frase", "troca quinta por sexta", "deixa mais formal" e "desfaz" |
| "Lê o rascunho", "mostra o rascunho" | Lê em voz alta ou põe no painel |
| "Cola o rascunho", "continua o rascunho" | Usa o último rascunho, até meia hora depois |
| "Modo anotar" … "pode parar" | Você vai falando e ele vai escrevendo no Bloco de Notas. A IA separa a anotação do pensamento em voz alta; "tira isso" corrige |
| "Coloca a calculadora em cima na direita", "mais pra esquerda" | Move a janela sem mudar o tamanho |
| "Chrome na esquerda, VS Code na direita" | Divide a tela entre programas abertos |
| "O que está ocupando mais espaço no disco?" | Mede as pastas maiores; nada é apagado |
| "Abre a Kick no canal do TCK" | Procura o canal na Kick e abre |

Para ligar a agenda, no computador: Google Agenda → Configurações → sua agenda → **Endereço secreto no formato iCal** → copiar. Depois diga "liga a minha agenda". Usa mais de uma conta do Google? Repita em cada uma: um compromisso só aparece no endereço da conta em que foi criado. O cartão "Hoje" mostra os de hoje e dos próximos três dias, e "desconecta a minha agenda" esquece todas. Quem tem esse endereço lê a agenda: ele fica só em `~/.jarvis-dev/agenda.json`. Os compromissos não vão para a IA.

O ditado não aperta Enter, não vai para a IA e para sozinho após 90 segundos em silêncio (`dictationIdleMs` em `voice.json`, de 10000 a 600000). Ele só escreve na janela em que começou: com outra na frente, guarda e escreve quando você voltar. No modo rascunho, a IA lê o que você fala e o texto do rascunho, menos o que parece senha ou documento. Ele fica só na memória e, ao colar, volta para a janela em que começou; para outra, clique nela e diga "cola aqui". Passo de rotina que pede confirmação continua pedindo.

**Bateria do mouse.** O Windows não informa a carga de mouse sem fio com receptor. O Jarvis pergunta ao próprio mouse, pelo canal que o G HUB usa, sem mudar nada nele. Funciona nos Logitech que informam a tensão da bateria (medido no G703), e a porcentagem é uma estimativa. Aparece no cartão "Hoje", e o painel avisa uma vez quando chega a 20%. Para outro limite, ponha `"mouseAviso": 30` em `~/.jarvis-dev/voice.json`; `0` desliga o aviso. No cabo ou dormindo, não há porcentagem, e o cartão diz isso.

**Modos de imagem do monitor (FPS, Economia).** O 27M2N3200L obedece à troca pelo cabo de vídeo, mas informa só o número do modo, nunca o nome. Por isso você ensina uma vez: escolha FPS no menu do monitor e diga "guarda o modo do monitor como FPS"; faça o mesmo com Economia. O 27M2N3200L aceita o FPS, mas Economia só entra pelo menu dele: o Jarvis confere e avisa se ele não estiver em Economia. Depois, a hora de jogar usa volume 70 e FPS, e os outros conjuntos usam volume 40 e Economia. As rotinas que você criou ficam como você disse. Depois do jogo, o FPS continua até outro conjunto ou pedido.

**Como o monitor desliga.** Pelo cabo de vídeo (DDC/CI), com o comando de energia: `04` desliga e `01` liga. Desligado assim, ele não acorda sozinho; por isso um vigia fica esperando o primeiro toque no mouse ou no teclado para mandar o `01`, mesmo com o Jarvis fechado. Antes de desligar ou suspender o computador, o monitor fica só em descanso, para a tela de senha não aparecer preta depois. Se o Windows reiniciar sozinho com o monitor desligado, pode ser preciso apertar o botão dele.

### Base de contexto e projeto novo

A base guarda textos seus (quem você é, o que já fez, as tecnologias que usa) e vai junto em toda tarefa do agente de código. Ela fica em `~/.jarvis-dev/base`, fora do repositório.

| Comando ou frase | O que faz |
| :--- | :--- |
| `jarvis base adicionar <arquivo.md>` | Copia um `.md` ou `.txt` para a base |
| `jarvis base colar [nome]` | Guarda o texto copiado como um arquivo da base |
| `jarvis base` | Lista os arquivos |
| "Cola esse texto na minha base" | Guarda o texto copiado, depois do seu "sim" |
| "Cria um projeto com https://github.com/..." | Clona, lê a base e abre o agente planejando |
| "Abre a minha base de contexto" | Abre a pasta, para arrastar arquivos |
| "Anota na minha base que eu uso Next.js" | Acrescenta uma linha às anotações |
| "Quero criar um projeto que controla os meus gastos" | Com o seu "sim", cria a pasta com Git e abre o agente planejando |

- Arquivo com "mobile", "android" ou "ios" no nome só entra em projeto de celular. Vale o que há na pasta; em projeto ainda vazio, o que você pediu.
- Como você trabalha e os roteiros ficam em `~/contexto-ia` e também vão. A base é para anotações.
- O texto vai para o provedor de IA do seu proxy quando o agente abre. Senhas e chaves conhecidas são removidas antes, mas não coloque dados sensíveis na base.

### Projetos e agente de código

| Comando | Descrição |
| :--- | :--- |
| `jarvis workspace` | Lista os projetos com branch e alterações. `--raiz "C:\pasta"` muda a pasta |
| `jarvis projeto <nome> detalhes` | README resumido, branches e últimos commits |
| `jarvis projeto <nome> situacao` | Branch e arquivos alterados |
| `jarvis projeto <nome> contexto` | Gera o `CONTEXT.md` e copia, sem IA |
| `jarvis projeto <nome> pacote` | Copia o pacote para IA, com o roteiro de funcionalidade nova |
| `jarvis projeto <nome> pacote-auditoria` | O mesmo, com o roteiro de auditoria |
| `jarvis projeto <nome> checagem` | Procura segredos e dependências vulneráveis (só `package.json`), sem IA |
| `jarvis projeto <nome> auditoria` | Abre o agente em modo de planejamento com um pedido de auditoria |
| `jarvis agente` | Pergunta projeto, objetivo, escopo e modo, e abre o `fcc-claude` |
| `jarvis agente "tarefa" --projeto nome` | Direto, em modo de planejamento |
| `jarvis agente "tarefa" --projeto nome --editar` | Permite edições, uma pergunta de cada vez |
| `jarvis agente "tarefa" --projeto nome --simular` | Grava a tarefa e mostra o que iria no contexto, sem abrir o agente |

- **Contexto:** toda tarefa leva o mesmo pacote do `jarvis contexto --pacote`: os textos de `~/contexto-ia`, o roteiro, a ficha viva e as anotações da base. O `CLAUDE.md` ou `AGENTS.md` o agente lê por inteiro, direto do projeto.
- **Roteiro:** pasta vazia usa `criar`; pedido que começa com auditar, avaliar, revisar ou melhorar usa `auditoria`; o resto, `feature`. `--roteiro` escolhe outro.
- **Planejar** é o padrão: o agente lê e propõe, sem alterar nada.
- **Editar** exige digitar o nome do projeto, e o agente ainda pergunta antes de cada alteração.
- Push, merge, reset, remoção de pastas e leitura de credenciais ficam bloqueados nos dois modos. É uma proteção por nome de comando, não um isolamento: leia o que o agente pedir antes de aceitar.
- O código que o agente ler vai para o provedor de IA configurado no seu proxy.
- Para usar outro modelo, defina `JARVIS_AGENT_MODEL` em `~/.jarvis-dev/.env`.

### IA na voz

Quando nenhuma frase pronta serve, o texto da frase (nunca o áudio, e-mails ou resultados) vai para a IA, que escolhe um comando, pede uma ou mais ações de uma lista fechada, sugere uma pesquisa ou responde em voz alta. Para entender "e por quê?", vão junto até 3 trocas dos últimos 5 minutos: o que você falou e o que a IA respondeu, nunca o resultado de um comando. Para entender "agora com React" ou "não, no celular", vão também o termo da última pesquisa, o programa, o aparelho e o nome do projeto, se não parecerem uma senha. O que você pediu por voz, no painel ou no celular vale nos três. Se a IA falhar e sobrar só um palpite, o Jarvis pergunta em vez de fazer. Consultas rodam direto; o que altera algo pergunta antes e só segue com um "sim" claro. Em `~/.jarvis-dev/voice.json`, `"aiFallback": false` desliga e `"aiModel"` troca o modelo (padrão: `gemini-flash-lite-latest`). `"aiMemory": false` envia só a frase atual, sem nada disso.

Para não depender da cota do Gemini, configure um servidor próprio compatível com a API da OpenAI (proxy, LiteLLM, Ollama, LM Studio, NIM):

| Comando | Descrição |
| :--- | :--- |
| `jarvis ia configurar` | Salva endereço, chave e modelo em `~/.jarvis-dev/.env` |
| `jarvis ia` | Testa cada IA, na ordem de uso |
| `jarvis ia servidor automatico ligar` | Inicia o `fcc-server` com o painel e o agente, quando estiver parado (`desligar` desfaz) |
| `jarvis ia servidor` | Estado do `fcc-server` (Free Claude Code) |
| `jarvis ia servidor iniciar` / `parar` / `abrir` | Controla o servidor iniciado pelo Jarvis e abre a administração |

Com o `fcc-server`, basta o endereço `http://127.0.0.1:8082`. Sem modelo definido, o Jarvis escolhe um rápido, porque o padrão do proxy costuma ser grande demais para conversa. Se o estado avisar que ele está aberto na rede, defina `HOST=127.0.0.1` em `~/.fcc/.env` e reinicie o servidor.

Com o `fcc-server`, a voz usa três modelos rápidos dele, um cobrindo o outro, e só depois o Gemini direto. `review`, `docs`, `ux` e `analyze` também usam o servidor, com modelos maiores: o código analisado, sem segredos, vai para os provedores do seu proxy. Para fixar outro modelo na frente, defina `JARVIS_AI_MODEL`. Quem falha descansa 1 minuto, ou 10 se a cota acabou. Mude com `"aiProviders": ["local", "gemini"]` em `voice.json`; `["local"]` nunca usa o Gemini. Se o proxy repassa os pedidos a um serviço na nuvem, o texto falado vai para lá.

**⌨️ Atalhos:** `jarvis c` (`commit`), `jarvis s` (`status`), `jarvis m` (`merge`), `jarvis b` (`branch`), `jarvis p` (`pull`), `jarvis u` (`update`), `jarvis r` (`review`), `jarvis d` (`docs`), `jarvis h` (`history`), `jarvis i` (`init`), `jarvis j` (`jira`), `jarvis t` (`today`), `jarvis a` (`analyze`), `jarvis w` (`scan`), `jarvis tr` (`transcrever`), `jarvis ctx` (`contexto`)

## 🧪 Exemplos de uso

### Vários projetos numa pasta-pai

```bash
cd pasta-com-varios-repos
jarvis add          # dentro de cada repo, registra na lista
jarvis use          # escolhe o projeto -> abre aba no Windows Terminal
jarvis scan         # só lista o que foi detectado nas subpastas
```

### Commit com IA

```bash
cd meu-projeto
jarvis commit
```
O Jarvis vai: verificar a branch atual → analisar o status do repositório → perguntar se você quer commitar todos os arquivos ou selecionar manualmente → sanitizar informações sensíveis → enviar o conteúdo seguro para a Gemini API → gerar uma mensagem no padrão Conventional Commits → exibir para aprovação → permitir aprovar, editar, gerar novamente ou cancelar → commitar após confirmação → perguntar se deve fazer push.

### Relatório de desenvolvimento

```bash
jarvis report SDG-71
jarvis report --since 7d
```
O primeiro cruzará a issue `SDG-71` com todos os commits registrados no histórico do Jarvis cujo nome de branch tinha `SDG-71`. O segundo fará um relatório consolidado dos últimos 7 dias (útil para retros, status reports, etc.).

### OCR de imagens

```bash
jarvis tr captura.png
jarvis tr foto-do-caderno.jpg          # RapidOCR local; se ruim, oferece Gemini Vision
jarvis tr contrato.png --ia            # força Gemini Vision (melhor para manuscrito)
jarvis tr print.png --local            # força OCR local (offline, sem cota)
```

### Voz com wake word, Piper e pause/resume

```bash
# Primeira vez: baixa e configura
jarvis voz --setup --engine vosk                     # wake word (~31MB)
jarvis voz --setup --gpu                             # Windows com placa de vídeo: modelo melhor e mais rápido (~600MB)
jarvis voz --setup --engine whisper --model base     # reconhecer "Jarvis" (~150MB)
jarvis voz --setup --engine whisper --model small    # transcrição (~500MB)
jarvis voz --setup --engine piper                    # TTS neural offline

# Rodar e controlar sessão/pausa
jarvis voz --wake
jarvis voz --pausar 30m
jarvis voz --status
jarvis voz --voltar
```

### Gerenciar e exportar issues do Jira

```bash
jarvis j list mine
jarvis j resumo
jarvis j export mine --out ./relatorio-tasks.md
jarvis j export of "Yuri Lima"
jarvis jira view SDG-68
jarvis jira move SDG-68
jarvis jira create
jarvis jira edit SDG-68
jarvis jira delete SDG-68
```

### Iniciar um projeto novo

```bash
mkdir novo-projeto
cd novo-projeto
jarvis init
```

## 🌍 Usando o Jarvis em qualquer projeto

Depois de rodar `npm link` ou `npm run bootstrap`, o Jarvis fica disponível globalmente. Basta entrar em qualquer projeto Git e executar `jarvis status` ou `jarvis commit` — os comandos Git usam o projeto atual, mas o `.env` é carregado a partir da pasta pessoal do usuário (`~/.jarvis-dev/.env`), não da pasta do projeto em que o comando está sendo executado.

## 🔒 Segurança

> **Lembrete:** troque o token do GitHub de tempos em tempos, e sempre que ele aparecer em uma conversa, print ou log. Gere outro em https://github.com/settings/tokens, apague o antigo e rode `jarvis config credentials`. O `jarvis checkup` avisa quando ele está para vencer ou parou de funcionar.

- O `.env` nunca deve ser enviado ao Git e já está incluído no `.gitignore`
- Tokens e chaves não aparecem nos logs nem na saída do terminal
- O conteúdo dos diffs é sanitizado antes de ser enviado à IA
- Arquivos sensíveis são ignorados automaticamente, com regras adicionais via `.jarvisignore`
- O diretório `.jarvis/` (histórico local) é ignorado automaticamente em todos os projetos onde o Jarvis é usado
- Arquivos exportados do Jira (`jira-exports/`) não são adicionados automaticamente ao Git; revise antes de compartilhar ou versionar
- A branch `main` possui uma camada extra de proteção
- Nenhuma ação destrutiva é executada sem confirmação explícita
- O Jarvis não realiza stash automático nem resolve conflitos automaticamente
- Nenhum ID de usuário, projeto ou configuração específica fica hardcoded no código
- OCR local (RapidOCR) roda offline, sem enviar nada para a internet
- Gemini Vision só é usado sob demanda (fallback do OCR, ou quando forçado com `--ia`)
- Vosk e Piper rodam 100% offline — nenhuma chamada de rede para wake word ou TTS local

⚠️ **Nunca compartilhe ou publique os valores do seu arquivo `.env`.**

## ⌨️ PowerShell no Windows

Após `npm install` / `npm run bootstrap` / `npm run setup`, use `jarvis` (não é necessário `jarvis.cmd`).

O setup:
- Ajusta `ExecutionPolicy -Scope CurrentUser RemoteSigned`
- Instala o shim em `%APPDATA%\npm\jarvis.ps1`
- Adiciona o carregamento automático do `setup.ps1` no seu perfil do PowerShell (`$PROFILE`)

Caso o autocomplete precise ser recarregado na sessão atual sem reiniciar o terminal:

```powershell
. .\setup.ps1
```

## 🐛 Solução de problemas

| Problema | Solução |
| :--- | :--- |
| `jarvis` não é reconhecido como comando | Execute `npm link` e `npm run setup` na pasta do Jarvis |
| PowerShell bloqueia `jarvis` / pede `jarvis.cmd` | `npm run setup` ou `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `GEMINI_API_KEY` não encontrada | Execute `jarvis config credentials` e preencha a chave |
| Erro 503 da Gemini | A API pode estar temporariamente sobrecarregada — aguarde e tente novamente |
| Erro 429 (cota excedida) | Aguarde algumas horas ou verifique seu plano em https://ai.google.dev/gemini-api/docs/rate-limits |
| Jarvis não encontra o repositório Git | Execute o comando dentro de uma pasta com repositório Git, ou use `jarvis use` |
| Jira retorna erro de autenticação | Verifique `JIRA_DOMAIN`, `JIRA_EMAIL` e `JIRA_API_TOKEN` com `jarvis config credentials` |
| Jira pede configuração do projeto | Execute `jarvis config` ou crie o `.jarvis-dev.json` na raiz do projeto |
| `jarvis jira export` não grava onde esperado | Confira `--out <path>` e permissões; sem `--out`, salva em `jira-exports/` com limpeza automática após 30 dias |
| OCR: "RapidOCR não instalado" | Rode `pip install rapidocr onnxruntime` (de preferência em Python 3.12) |
| OCR: leitura ruim em manuscrito | Aceite a oferta de usar Gemini Vision, ou rode com `--ia` |
| Voz: não inicia com o Windows | Rode `jarvis voz --instalar-startup` de novo (repara o atalho) e veja `~/.jarvis-dev/voz.log` |
| Vosk: "modelo não encontrado" | Rode `jarvis voz --setup --engine vosk` |
| Vosk: microfone não detectado | Rode `jarvis voz --listar-microfones` e depois `jarvis voz --config` |
| Voz: microfone captura mas wake word não dispara | Rode `jarvis voz --diagnostico`. Sem o modelo base do Whisper a detecção falha bastante: `jarvis voz --setup --model base` |
| Voz: nenhuma fala detectada após wake | Fale mais alto/perto do microfone; aumente `commandSilenceMs` em `voice.json` |
| Voz: comando cortado no meio | Aumente `commandSilenceMs` (ex: `2500`) e `commandMaxMs` (padrão: `25000`) em `voice.json` |
| Voz: `--pausar` demora ou não responde | Confira o processo `--wake`, rode `jarvis voz --status` e retome com `jarvis voz --voltar` ou "Jarvis volta" |
| Piper não fala ou cai para SAPI | Rode `jarvis voz --setup --engine piper`, confirme `piper-tts` no Python e confira `.onnx` + `.onnx.json` |
| Selecionar projeto não abre pasta | Confirme o Windows Terminal (`wt`) e a preferência `projectOpenMode` em `jarvis config` |
| Autocomplete não funciona | Execute novamente `. .\setup.ps1` no PowerShell ou reinicie o terminal |

## 🗺️ Roadmap

| Versão | Funcionalidades |
| :--- | :--- |
| v1.0 | Commits com IA, branches, merge, Pull Requests e interface |
| v1.1 | Assinatura automática nos commits e perfil do desenvolvedor |
| v1.2 | Integração com Jira e configuração por projeto (`.jarvis-dev.json`) |
| v1.3 | Revisão de código com IA e geração de documentação |
| v1.4 | Aliases, undo, today, aviso de cota Gemini, release automatizado, config interativo e modularização do CLI |
| v1.5 | Testes automatizados com Jest |
| v1.6 | Análise de arquitetura e usabilidade com IA (`analyze`, `ux`) |
| v1.7 | Verificação de segurança (`check` — `npm audit` + `secretlint` + IA) |
| v1.8 | Workspace multi-projeto, menu configurável, setup Windows, testes Jest |
| v1.9 | Configuração por perfil individual (`.env` em `~/.jarvis-dev/`) |
| v2.0 | Primeira versão em uso real pela equipe. Onboarding no servidor, suporte a múltiplos usuários, wrapper de shell no Linux, script de bootstrap, validação de token do GitHub, seleção manual de arquivos no commit, edição de título/descrição no `jarvis jira create`, fallback global de configuração do Jira |
| v2.1 | Relatórios, OCR híbrido e voz local. `jarvis report <issue>` e `--since` (relatório de desenvolvimento), `jarvis transcrever` (OCR local com RapidOCR + fallback Gemini Vision), `jarvis voz` com wake word contínua via Vosk (open source, offline), modo sessão (30s sem repetir a wake word), abertura automática em nova aba/janela do terminal, auto-restart do listener, sincronização automática de commits manuais no histórico, e melhorias internas de robustez (retry Gemini, sanitização, cache local) |
| v2.2.0 | Expansão de Jira (`list mine`, `list of <nome>`, `resumo`, `export [--out <path>]`, edição multilinha e status desejado no `create`), voz com pause/resume (`--pausar`, `--voltar`, `--status`), TTS neural offline via Piper (`pt_BR-faber-medium`) com fallback SAPI, saudações adaptativas e suíte expandida para 50 suítes / 384 testes |
| Em andamento | Painel com e-mail, mensagens, projetos e agente de código; aplicativo Android; controle do computador, WhatsApp, agenda e Notion por voz; TV Box pelo computador e pelo celular; voz natural offline; auditoria de projetos por tipo |

## 📝 Licença

Projeto pessoal de estudo e automação. Sinta-se livre para usar, modificar e contribuir.