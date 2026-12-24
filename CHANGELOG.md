# Changelog

## [Não publicado]

### Segurança
- Corrigida injeção de comando por nome de branch (`jarvis pr checkout` e fluxos do Git).
- `jarvis pr review` remove segredos do diff antes de enviá-lo à IA, e a remoção cobre mais formatos.
- Chave do Gemini enviada no cabeçalho, não na URL.
- `.dockerignore` passa a excluir o `.env` da imagem.
- Dependências vulneráveis atualizadas.

### Corrigido
- `jarvis config credentials` mostrava o token por inteiro ao digitar.
- Voz: qualquer pergunta com "hoje" virava o resumo do dia.
- "O que eu tenho hoje" e `jarvis today` mostravam tarefas de todo o projeto como se fossem suas.
- Voz: erros comuns de transcrição ("conselar", "eixas") agora são entendidos.
- Voz: um comando com erro encerrava a escuta; agora roda em processo separado.
- Voz: detecção de "Jarvis" reforçada com o Whisper base; microfone que cai é reconectado.
- Voz: o atalho de início com o Windows usa caminhos completos e grava log.
- Jira: token inválido e projeto sem acesso aparecem como erro, não como lista vazia.
- `jarvis check` mostrava "tudo limpo" quando havia achados.
- `jarvis config` preserva as variáveis do `.env` que não conhece.

### Adicionado
- `jarvis painel`: painel local com o Jarvis, o e-mail e as tarefas do Jira.
- Voz: pedidos fora das frases prontas são interpretados pelo Gemini, só com o texto da frase.
- `jarvis email clean`, etapa 2: classificação em importante, normal e lixo, com regras próprias (`jarvis email regras`).
- `jarvis voz --setup --gpu`: Whisper na placa de vídeo, com modelo mais preciso.
- Voz: o modelo fica carregado na memória entre os comandos.
- `jarvis contexto` (alias `ctx`).
- `jarvis email clean`, etapa 1: listagem somente leitura pela cópia local do Thunderbird (ou por IMAP, com `--imap`).
- Voz: pesquisa no Google e cópia do último arquivo gerado.
- `jarvis voz --cancelar`, `--parar` e `--diagnostico`.
- Comando `jarvis jira edit <issue>` para editar título, descrição e responsável de issues existentes no Jira, incluindo pré-visualização das alterações antes da confirmação.
- Comando `jarvis jira delete <issue>` para exclusão permanente de issues com fluxo de segurança de dupla confirmação (exigindo digitação da chave da issue).
- Métodos `updateIssue` e `deleteIssue` no cliente da API do Jira.
- Novos testes unitários cobrindo as operações de edição e exclusão de issues no Jira (expandindo a suíte para 31 suítes e 125 testes).

### Alterado
- Voz: `git pull`, sincronizar histórico e adicionar projeto pedem confirmação falada.
- Node.js mínimo: 20.
- Catálogo de comandos e menu interativo da CLI atualizados com as novas opções de gerenciamento de issues do Jira (`jira-edit` e `jira-delete`).
- Documentação no `README.md` atualizada com instruções, tabela de comandos e exemplos de uso para edição e remoção de tasks no Jira.