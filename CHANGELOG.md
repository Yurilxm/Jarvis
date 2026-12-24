# Changelog

## [Não publicado]

### Segurança
- Corrigida injeção de comando por nome de branch (`jarvis pr checkout` e fluxos do Git).
- `jarvis pr review` remove segredos do diff antes de enviá-lo à IA, e a remoção cobre mais formatos.
- Chave do Gemini enviada no cabeçalho, não na URL.
- `.dockerignore` passa a excluir o `.env` da imagem.
- Dependências vulneráveis atualizadas.

### Adicionado nesta rodada
- Voz natural offline com 10 opções (`jarvis voz --voz-natural`), no computador e no celular.
- WhatsApp e Discord: mandar mensagem, ligar e abrir conversa, sempre com confirmação.
- "Aceita o login do Discord": abre o link de confirmação do e-mail, se for mesmo do site.
- Celular 1.4.0: atende pedidos com o aplicativo fechado, abre pelo botão de assistente e envia quando você para de falar.
- Voz: ler o Google Agenda, rotinas ("modo trabalho"), ditado, organizar janelas, o que ocupa o disco e canais da Kick.
- Celular: o aplicativo 1.3.0 acha o computador sozinho, pela rede ou pelo cabo, e recebe avisos fechado. `jarvis celular enviar` atualiza sem cabo.
- Painel: a IA em uso, com serviço e reserva, e o contador de e-mails se atualiza sozinho.
- Projeto novo a partir de um endereço do GitHub, e base de contexto lida em toda tarefa do agente.
- Painel: filtro de e-mails por grupo, lixeirinha em cada um e "Excluir todos" no lixo, sempre com confirmação.
- Base de contexto pessoal (`jarvis base`), que vai junto para o agente de código, e "quero criar um projeto que faça X".
- Voz: ler o volume, somar ou tirar um valor exato, preencher o Google Agenda, lembrete com data ("dia 25", "sexta") e print pronto para colar no WhatsApp.

### Corrigido
- Voz: fechar o painel desligava o microfone. Agora a escuta continua, e volta sozinha se cair.
- Voz: era preciso falar alto para ser ouvido. O som baixo agora é ampliado.
- Voz: "jardim" no meio de uma conversa chamava o Jarvis.
- Painel: o Lixo não dizia que a lista é só uma parte, e o total continuava igual depois de excluir.
- Voz: "aumenta só 5" punha o volume em 5, e perguntar o volume mudava o volume.
- Voz: "abre o WhatsApp" abria no celular sem ninguém ter pedido.
- Voz: uma frase longa sobre arquivos listava tarefas do Jira.
- Voz: "sim, pode parar" não vale mais como confirmação.
- `jarvis config`: uma queda no meio da gravação não apaga mais as credenciais.
- Voz: "quanto de espaço eu tenho" listava tarefas do Jira, e "essa mesma pesquisa com React na frente" abria os comandos.
- Voz e painel: uma consulta no meio de uma pergunta fazia a pergunta ser esquecida.
- Celular: parear de novo duplicava o aparelho. `jarvis celular tailscale` abre a página quando falta ativar o Serve.
- Voz: site e pesquisa abriam sempre no navegador padrão e no Google, ignorando "no Brave" e "no YouTube".
- Voz: perguntar o código do celular listava tarefas do Jira. Com o cabo, o celular agora conecta sem digitar código.
- Voz: "leva esse erro para o agente, pra gente corrigir" pegava o erro de outro projeto.
- Voz: "sim, pode abrir o agente nesse projeto" não valia como confirmação. No painel, "sim" escrito também responde à pergunta.
- Voz: perguntar se a extensão foi instalada caía no check-up, na quarentena ou em "não entendi".
- Voz: "qual é meu último e-mail" era respondido pela IA, que dizia não ter acesso.
- Extensão: o arquivo da ponte ficava ao lado do instalável, com nome parecido, e parecia corrompido.
- Quarentena: a extensão só funcionava na sessão em que foi instalada. Exige instalar a versão 1.0.2.
- Voz: "o que faz o review?" abria a lista de comandos ou recebia uma resposta inventada.
- Voz: "review do projeto X" sem alterações só dizia que não havia nada. Agora oferece avaliar o projeto inteiro.
- Voz: projeto entre aspas na transcrição era ignorado, e o comando rodava no projeto atual.
- Voz: a IA dizia "vou gerar" sem fazer nada. Agora avisa que não entendeu.
- Painel: o botão "Fechar" quebrava em duas linhas em e-mails com assunto longo.
- Quarentena: com o Thunderbird fechado, o `--confirmar` o abre e espera a extensão. O `--status` não diz mais "pronto" com base em contato antigo.
- Painel: aberto antes de uma atualização, dava erro ao abrir e-mails. Agora avisa e é reaberto pelo `--abrir`.
- Leitura de e-mail continua funcionando logo depois de o Thunderbird compactar a pasta.
- Voz: "quais e-mails eu tenho?" mostrava tarefas do Jira, e o nome do projeto na frase era ignorado.
- Quarentena: a confirmação aceita `mover` em maiúsculas ou minúsculas e mostra o resultado.
- `jarvis ia` e `jarvis agente` explicam por que o `fcc-server` está parado; o agente oferece iniciá-lo.
- IA local: endereço sem `/v1` dava erro 404, e modelo vazio não funcionava.
- Quarentena: a extensão podia tentar para sempre sem relatar, e o `--status` não dizia o que faltava.
- Voz: frases com mais de 12 segundos eram cortadas no meio.
- O aviso de cota do Gemini aparecia duas vezes por pedido.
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
- Voz: informações do computador, telas de configuração, modo escuro, print, brilho, dormir, busca de arquivos, lembretes e situação dos testes no GitHub.
- Voz: vários pedidos na mesma frase. A IA também pode montar até quatro passos, só com ações conhecidas; os que alteram algo perguntam antes.
- Celular: o computador abre aplicativos nele, faz tocar, vê a bateria e ajusta volume e lanterna. O aplicativo liga o computador pela rede de casa (1.2.0).
- Painel: com celular pareado, "Encerrar" deixa o Jarvis em segundo plano. `--encerrar` fecha de vez.
- IA: review, docs, ux e analyze usam o servidor local, trocando de modelo quando um falha. O Gemini direto virou último recurso.
- IA da voz: se um modelo demora, o próximo é chamado ao mesmo tempo.
- Aplicativo Android: o mesmo painel no celular, com fala, confirmações e a tela do computador. Pelo cabo USB ou pela rede privada do Tailscale, com pareamento por código.
- Controle do computador: abrir e fechar programas, jogos, pastas e sites, volume, música, bloquear e desligar.
- E-mail por voz: achar, ler, tirar da entrada, mandar para a lixeira e desfazer, com confirmação falada.
- Aviso de falha do GitHub vira tarefa para o agente, com o registro do erro.
- Thunderbird em segundo plano, sem janela, e extensão 1.1.0, que responde na hora.
- "Jarvis" abre o painel, o Thunderbird e o servidor de IA; fechar também é por voz.
- Painel: ícone do remetente e motivo colorido nos e-mails; README inteiro no projeto e na conversa.
- `jarvis review projeto`: avaliação do projeto inteiro.
- Revisão, documentação, UX e análise com regras do projeto, roteiro por stack e exigência de prova.
- Voz: muito mais jeitos naturais de pedir cada comando.
- Painel: quadro de comandos e detalhes do projeto (README, branches e commits).
- Voz: falar por cima interrompe a fala.
- Voz: nomes dos projetos reconhecidos pelo som e comandos no projeto citado.
- Voz: e-mails, README e "tira esse e-mail da entrada" em linguagem natural.
- `jarvis projeto <nome> detalhes`.
- Painel: ler os e-mails importantes, ações por projeto e botão para iniciar o servidor de IA.
- `jarvis projeto`, `jarvis check --sem-ia` e `jarvis ia servidor automatico`.
- `jarvis celular`: envio opcional de contagens ao PhoneBox, desligado por padrão.
- `jarvis atalho`, `jarvis painel --abrir` e "Jarvis, abre o painel": abrir sem terminal.
- `jarvis workspace` e `jarvis agente`: projetos da pasta e tarefas para o `fcc-claude`, com confirmação.
- `jarvis ia servidor`: estado e controle do `fcc-server`.
- Painel: visual de HUD, luzes de sistemas, projetos e botão de encerrar.
- `jarvis painel`: painel local em caixas, com o Jarvis, o e-mail, as tarefas do Jira, o check-up de hoje e atalhos.
- `jarvis email quarentena`: simula e, com confirmação, move o lixo antigo pela extensão do Thunderbird. Pode ser desfeito.
- `jarvis checkup` e `jarvis email watch`: o que merece atenção hoje e aviso de e-mail importante.
- `jarvis ia`: servidor de IA local ou proxy compatível com a OpenAI, com o Gemini de reserva.
- Voz: responde perguntas de "por quê" em vez de abrir o Google, e entende perguntas de continuação.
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