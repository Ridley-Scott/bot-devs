# Dev Community Bot

Bot Discord, API autenticada e painel administrativo em TypeScript. PostgreSQL/Prisma guarda os dados; Redis/BullMQ executa tarefas persistentes. A instalação recomendada usa uma VPS com Docker Compose.

Para baixar imagens prontas do Docker Hub em vez de enviar o código à VPS, veja [DOCKER-HUB.md](DOCKER-HUB.md). O workflow de publicação está preparado; a publicação exige configurar as contas e credenciais do operador.

## Instalar na VPS quando a porta 80 já está ocupada

1. Envie esta pasta para a VPS. Instale Docker Engine e o plugin Docker Compose pelo procedimento oficial da sua distribuição.
2. Copie `.env.production.example` para `.env.production` e preencha `POSTGRES_PASSWORD`, `DOMAIN`, `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` e `ACME_EMAIL`. Gere a senha com `openssl rand -hex 32`. Defina `BOT_OWNER_IDS` com seu ID Discord para mudar nome/foto globais.
3. Aponte o domínio ao IP da VPS. No proxy que já ocupa as portas 80/443 (Nginx, Caddy, Traefik ou painel da hospedagem), configure HTTPS e encaminhe o domínio para **http://127.0.0.1:3001**. `DASHBOARD_PORT` permite trocar essa porta. Se o proxy também estiver em Docker, use uma rede compartilhada ou o endereço do host; `127.0.0.1` dentro do container representa o próprio container do proxy.
4. No Discord Developer Portal, cadastre a URL de retorno **https://SEU_DOMINIO/auth/callback** na aplicação. Convide o bot com os escopos `bot` e `applications.commands`. O login do site usa OAuth2 `identify`; permissões nos servidores são verificadas novamente no backend com a conta do bot.
5. Execute:

```sh
chmod 600 .env.production
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml up -d --build
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml run --rm register
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml ps
```

O painel fica em `https://SEU_DOMINIO`. A porta 3001 fica acessível apenas no host. PostgreSQL e Redis não têm portas públicas. As migrations são aplicadas antes de subir bot, API e worker. HTTPS é necessário para os cookies seguros do login.

Os comandos acima também estão reunidos em `sh deploy/up-proxy.sh`. A API de classificação da equipe é `GET /api/guilds/:guildId/staff-members`, com paginação por `after`; o painel permite consultar quem é staff e quem é membro comum. Essa consulta requer administrador e o acesso Discord à lista de membros.

É possível separar bot e site em duas hospedagens se ambas permitirem Node 24, processos contínuos e conexão segura com PostgreSQL/Redis. Os endereços `postgres` e `redis` do Compose só funcionam dentro da VPS. Para separar, configure os endereços externos com TLS/rede privada e regras de acesso; não publique as portas do banco apenas para fazer a conexão funcionar. A instalação em uma única VPS já inclui todos os serviços.

Se as portas 80/443 estiverem livres, use somente `compose.production.yaml`, ou execute `sh deploy/up.sh`: o Caddy incluído emite e renova os certificados. Não use esse modo junto com outro serviço nas mesmas portas.

## Configuração inicial

No seu servidor Discord, execute `/desafio configurar` com `confirmar: true` e `dados`:

```json
{"channelId":"ID_DO_CANAL","timezone":"America/Sao_Paulo","dailyTime":"09:00","weeklyDay":1,"weeklyTime":"09:00","mentorRoleIds":[],"allowedRoleIds":[],"maxAttempts":3,"cooldownSeconds":60,"hintPenalty":10,"defaultReward":100,"maxReward":1000,"largeRewardThreshold":500}
```

Troque os IDs pelos IDs reais de 17 a 20 dígitos. Gestor significa possuir **Gerenciar Servidor**. Ajustes administrativos exigem **Administrador**. Mentores são cargos explicitamente delegados. As permissões e a hierarquia Discord também são verificadas antes de ações externas. Cargos cosméticos nunca recebem permissões administrativas.

Para XP por mensagens e automod, habilite **Message Content Intent** e **Server Members Intent** no Developer Portal e depois configure `ENABLE_MESSAGE_CONTENT=true`. Com esse valor falso, os comandos slash e as outras funcionalidades continuam disponíveis.

## Funcionalidades e comandos

| Módulo | Comandos principais |
|---|---|
| Desafios | `/desafio diario`, `semanal`, `ver`, `participar`, `enviar`, `dica`, `historico`, `ranking`, `progresso`, `criar`, `editar`, `publicar`, `revisar`, `pendentes`, `cancelar`, `configurar` |
| Duelos e torneios | `/battle desafiar`, `aceitar`, `recusar`, `entrar`, `sair`, `perfil`, `ranking`, `historico`; `/torneio listar`, `inscrever`, `chaveamento`, `criar`, `iniciar`, `cancelar`, `resultado` |
| Progressão | `/perfil`, `/level ver`, `/rank`, `/ranking`; `/xp historico`, `adicionar`, `remover`, `definir`; `/level configurar`; `/cargo listar`, `escolher`, `configurar`; `/titulo selecionar` |
| Squads | `/squad criar`, `buscar`, `entrar`, `sair`, `perfil`, `ranking`, `convidar`, `aceitar`, `expulsar`, `promover`, `transferir`, `batalha`, `administrar` |
| Economia | `/coins`, `/daily`, `/inventario`, `/item usar`; `/economia extrato`, `adicionar`, `remover`; `/loja abrir`, `comprar`, `presentear`, `item-criar`, `item-editar`, `item-remover` |
| Conquistas | `/conquistas listar`, `progresso`, `ranking`; `/medalhas`, `/medalha equipar`; `/conquista criar`, `editar`, `conceder`, `revogar` |
| Reputação | `/rep dar`, `perfil`, `historico`, `ranking`, `denunciar`, `remover`, `investigar`, `configurar` |
| Eventos | `/evento listar`, `participar`, `sair`, `criar`, `editar`, `iniciar`, `encerrar`, `premiar`; `/quiz iniciar`, `aleatorio`, `categoria`, `responder`, `ranking`, `historico` |
| Dúvidas | `/duvida criar`, `buscar`, `minhas`, `responder`, `resolver`, `reabrir`, `chamar-mentor`, `atribuir`, `fechar`, `configurar` |
| IA | `/ia perguntar`, `explicar`, `erro`, `revisar`, `testes`, `algoritmo`, `exercicio`, `dica`, `configurar`, `limite`, `canais`, `estatisticas`, `ativar`, `desativar` |
| Moderação e tickets | `/mod ban`, `unban`, `kick`, `timeout`, `warn`, `warnings`, `unwarn`, `clear`, `lock`, `unlock`, `slowmode`, `configurar`; `/ticket abrir`, `fechar`, `avaliar`, `assumir`, `transferir`, `transcricao`, `participante`, `configurar` |
| Administração | `/mensagem enviar`, `embed`, `imagem`; `/bot personalizar`; `/staff listar`, `configurar`; `/cargos listar`, `criar`, `editar`, `excluir`, `adicionar`, `remover` |

Os comandos extras aceitam opções tipadas `id`, `usuario`, `texto`, `valor`, `motivo`, `canal`, `confirmar`, `arquivo`. Parâmetros específicos podem ser enviados em `dados` como JSON. As respostas são privadas. Resultados extensos são anexados como JSON privado.

### Exemplos

`/desafio criar dados:`

```json
{"title":"Soma simples","statement":"Quanto é dois mais dois?","category":"Lógica","language":"typescript","difficulty":"FACIL","period":"DAILY","mode":"QUIZ","options":["3","4"],"answer":"2","solution":"2 + 2 = 4","hints":["Some duas unidades a dois."],"reward":100,"closesAt":"2027-01-20T18:00:00-03:00"}
```

Use uma data futura. Depois use `/desafio publicar id: ID` para publicar agora, `horario` com ISO 8601/fuso para agendar ou `calendario: true` para usar o próximo horário configurado. Prazo e regras são congelados ao publicar/agendar. Para código, use `mode: "CODE"`, sem `answer`, com `tests: [{"input":"...","expected":"...","isPrivate":true}]`. O código é revisado por humanos e **não é executado**. Premiações maiores ficam retidas para revisão antifraude.

Para duelo: `/battle desafiar usuario: MEMBRO id: ID_DO_DESAFIO dados: {"minutes":10}`. O adversário aceita; ambos usam `/desafio participar` e `/desafio enviar`. Times podem ser informados como `teams: [["ID1","ID2"],["ID3","ID4"]]`. Todos precisam aceitar. Pontos decidem o resultado; empate usa a primeira solução válida; sem solução há empate em duelos e prioridade de cabeça de chave no torneio. MMR varia em 16 pontos. Soluções pendentes de revisão aguardam decisão antes de finalizar o placar. Torneios precisam de `challengeIds`, um desafio distinto aberto por rodada.

Configurar níveis: `/level configurar confirmar: true dados: {"base":100,"dailyCap":200,"roles":[{"level":5,"roleId":"ID"}]}`. Nível é `floor(sqrt(xp/base))`. `/cargo configurar` recebe `{"roleId":"ID","name":"TypeScript","type":"LANGUAGE","confirm":true}`; escolher recebe `{"roleId":"ID"}`; adicione `"remove":true` para remover a escolha.

Squad: criar recebe `{"name":"Byte Builders","tag":"BYTE"}`. Convite e espera de transferência têm prazo de 24 horas. A liderança é transferida atomicamente. Pontos coletivos permanecem com a squad do momento do evento.

Item de loja: `/loja item-criar confirmar: true dados: {"name":"Dev verde","type":"ROLE","value":"ID_DO_CARGO","price":100,"stock":50,"perUserLimit":1,"durationHours":24}`. Tipos: `TITLE`, `COLOR`, `FRAME`, `ROLE`. A moeda é virtual. Presentes: até três em 24 horas. O saldo diário é 50 DevCoins por data local do servidor.

Conquista: `{"name":"Primeiro desafio","description":"Conclua um desafio validado.","rarity":"COMMON","event":"challenge.completed","target":1,"rewardXp":100}`. Eventos elegíveis: `challenge.completed`, `battle.finished`, `tournament.closed`, `question.resolved`, `quiz.completed`. Medalhas equipadas usam `{"ids":["ID_CONQUISTA"]}`, máximo três.

Reputação exige `{"userId":"ID","reason":"Justificativa detalhada da contribuição","evidence":"https://discord.com/channels/GUILD/CANAL/MENSAGEM"}`. O bot verifica autoria e acesso à mensagem. Trocas recíprocas ficam sinalizadas para revisão.

Evento: criar recebe `{"name":"Quiz TS","type":"QUIZ","category":"ts","startsAt":"DATA_ISO","endsAt":"DATA_ISO","questions":[{"text":"Quanto é 1 + 1?","options":["2","3"],"answer":0,"explanation":"Soma simples.","seconds":60}]}`. Inscreva-se com `/evento participar`. Resposta: `/quiz responder id: ID_EVENTO dados: {"index":0,"answer":0}`. Índices começam em zero; o resultado aparece após o evento encerrar.

Dúvidas: configure um canal **fórum** com `/duvida configurar confirmar: true dados: {"channelId":"ID_FORUM"}`. Criar usa `{"title":"Título claro","technology":"ts","context":"Contexto com pelo menos vinte caracteres","code":"...","error":"..."}`. Resolver usa `{"id":"ID_DUVIDA","answerId":"ID_RESPOSTA"}`. Recompensa da solução exige mentor independente com `verified:true` e justificativa. Dúvidas e respostas são publicadas na thread.

Tickets: `/ticket configurar confirmar: true dados: {"categoryId":"ID_CATEGORIA","staffRoleIds":["ID_STAFF"],"retentionDays":7}`. `/ticket abrir texto: Assunto`. O canal é privado; transcrições são limitadas a 1.000 mensagens, com sinalização de possível truncamento. Canais fechados e transcrições são removidos após o prazo configurado.

### Mensagens, imagens, bot e staff

`/mensagem embed canal: CANAL confirmar: true dados:`

```json
{"content":"Novidades da comunidade!","embed":{"title":"Bem-vindos","description":"Confira o novo desafio.","color":"#44AAFF","image":"https://seusite.com/imagem.png","footer":"Dev Community"}}
```

Use `arquivo` para enviar PNG, JPEG, GIF ou WebP. Pelo painel, podem ser enviados vários arquivos, até 8 MB no total. O bot bloqueia menções automáticas. O Discord pode impor limites menores ou restrições de URL conforme a conta/canal.

`/bot personalizar confirmar: true dados: {"nickname":"Bot da comunidade"}` muda o apelido local. `{"username":"Novo nome"}` muda o nome global. Use `arquivo` para a foto global ou `{"avatar":null}` para removê-la. Nome/foto globais exigem o ID do operador em `BOT_OWNER_IDS`; o Discord também limita a frequência dessas alterações.

`/staff configurar confirmar: true dados: {"communicationsRoleIds":["ID"],"roleManagerRoleIds":["ID"],"moderatorRoleIds":[]}` organiza as funções internas. A configuração não concede permissões administrativas Discord. Moderadores continuam precisando das permissões Discord de cada punição. Os campos de comunicação e gestão de cargos autorizam suas APIs específicas. O painel exige login e cargos definidos pelo dono em **Acesso ao painel**; o dono do servidor e os IDs em `BOT_OWNER_IDS` mantêm acesso, com a associação ao servidor verificada. Os comandos também permitem delegação por função.

`/cargos criar confirmar: true dados: {"name":"TypeScript","color":"#3178C6"}` cria um cargo cosmético. Adicionar/remover usa `roleId` e `userId`. Exclusão exige administrador. Cargos privilegiados e hierarquia insuficiente são recusados.

## API e painel

O painel integra OAuth2 Discord, cookies HttpOnly/Secure/SameSite, sessão no banco, state de uso único e CSRF. O navegador nunca recebe o token do bot ou o client secret. Não existe endpoint público com chave fixa de administração.

| Rota | Uso |
|---|---|
| `POST /auth/discord`, `GET /auth/callback`, `POST /auth/logout` | Login e logout |
| `GET /api/bootstrap`, `GET /api/guilds` | Sessão e servidores administráveis |
| `GET/PATCH /api/guilds/:guildId/settings` | Configurações, confirmação e auditoria |
| `GET /api/guilds/:guildId/analytics` | Métricas em cache atualizadas pelo worker |
| `GET/POST /api/guilds/:guildId/challenges` | Listar/criar desafios |
| `GET /api/guilds/:guildId/audit-logs` | Auditoria sem payloads privados |
| `POST /api/guilds/:guildId/actions` | Comandos dos serviços pelo painel/API |
| `POST /api/guilds/:guildId/messages` | Texto, embed e imagens |
| `PATCH /api/guilds/:guildId/bot-profile` | Apelido, nome e foto |
| `GET/PUT /api/guilds/:guildId/staff` | Funções de staff |
| `GET/POST /api/guilds/:guildId/roles` | Gestão de cargos |
| `GET /health`, `GET /ready` | Processo e dependências |

Mutações exigem cookie de sessão, `Origin` do site e `X-CSRF-Token` retornado em `/api/bootstrap`. `/actions` e `/messages` também exigem `Idempotency-Key`. Uploads usam `images: [{"name":"foto.png","data":"BASE64"}]`. Alterações de perfil usam `avatar` nesse formato ou `null`. Não exponha esses endpoints sem HTTPS e autorização.

## IA opcional

Defina `OPENAI_API_KEY`, `OPENAI_MODEL` e `OPENAI_MAX_MICROS_PER_TOKEN` no ambiente. O último valor deve ser um limite superior do maior preço por token de entrada/saída do modelo, em milionésimos de dólar, conforme seu contrato. Não há preço/modelo presumido. Configure `/ia configurar` com `enabled`, `channelIds`, `dailyBudgetMicros`, `userBudgetMicros`, `callsPerUser`, `maxOutputTokens`. Cada pedido exige `consent:true`, `prompt`, `channelId` e modo `professor`, `mentor`, `iniciante`, `avancado` ou `revisor`.

O orçamento é reservado de forma conservadora antes da chamada, inclusive em falhas. Não são enviados dados do banco, mensagens privadas, segredos de ambiente ou ferramentas administrativas. A tutoria externa é suspensa durante disputas ativas no servidor. Conversas não são armazenadas; metadados de uso expiram em 30 dias. Integração baseada na [Responses API oficial](https://developers.openai.com/api/reference/resources/responses/methods/create).

## Atualizações e backup

Atualizações do código são suportadas por migrations versionadas; volumes sobrevivem à recriação dos containers. Antes de atualizar, execute `sh deploy/backup.sh` e guarde uma cópia fora da VPS. Envie a nova versão e repita o comando `up -d --build` com os mesmos arquivos Compose e depois `run --rm register`. Não execute `down -v` em produção. Atualizações não são baixadas automaticamente de fontes externas.

Para restaurar, use um banco dedicado e `pg_restore` do arquivo `.dump`; teste o backup antes de substituir um banco em uso. Redis mantém AOF; recompensas e outbox permanecem no PostgreSQL. Jobs têm retries e podem ser recolocados na fila com `docker compose ... exec worker node scripts/retry-jobs.mjs` depois de corrigir a causa. Consulte logs com `docker compose ... logs --tail=100 bot worker api`.

Use **uma instância de bot e uma de worker** nesta versão. O worker serializa efeitos externos e reconcilia agendas após reinício. Notificações Discord têm entrega com retry e nonce; não há promessa de exatamente uma publicação em falhas extremas da API externa. Recompensas, compras e progressão têm chaves únicas e transações no banco.

## Desenvolvimento e verificação

Node 24.17 ou posterior da linha 24. Execute `npm ci`, copie `.env.example` para `.env`, depois `npm run db:generate`, `npm run db:migrate`, `npm run build`. `compose.yaml` sobe somente o PostgreSQL/Redis locais. Execute bot, API e worker em terminais separados com `npm run dev:bot`, `dev:api`, `dev:worker`.

```sh
npm run build
npm test
npm run db:verify
npm audit
docker compose -f compose.test.yaml up --build --abort-on-container-exit --exit-code-from test
```

Os testes locais usam PostgreSQL embarcado PGlite com Prisma. `db:verify` aplica as três migrations pelo Prisma e executa novamente para verificar ausência de pendências. O teste Redis requer `TEST_REDIS_URL` e fica explicitamente pulado se não houver Redis. `compose.test.yaml` usa PostgreSQL e Redis reais em ambiente de teste separado; o workflow de CI executa esse comando. Credenciais reais Discord/OAuth/IA não são usadas nos testes.

`npm run preview` abre uma prévia visual em `http://127.0.0.1:4173`; `?demo=1` mostra dados ilustrativos e bloqueia alterações. A API real serve o painel na porta 3000.

## Arquitetura e dados

`apps/bot`: comandos e Gateway Discord. `apps/api`: Fastify, OAuth e endpoints. `apps/dashboard`: interface responsiva. `apps/worker`: BullMQ, outbox, reconciliação e retenção. `packages/core`: regras de negócio e adaptadores. `prisma/migrations`: histórico SQL versionado.

Desafios possuem tabelas relacionais próprias. Os demais módulos usam agregados tipados em `domain_records`, com chave única `(guild_id, kind, key)`, estado, índice por usuário/prazo e JSON validado por esquema. Saldos e lançamentos ficam em `accounts`/`ledger_entries`. Esse desenho compartilha persistência entre módulos sem criar um subsistema genérico aberto ao cliente. Toda consulta de domínio aplica a guilda; alterações usam bloqueio da linha da guilda e transação. Auditoria e outbox são gravadas na mesma transação.

Históricos de desafios, lançamentos, premiações e auditoria são preservados; remoção de guildas com esses registros é restrita. Submissões são privadas. Dados temporários têm prazo explícito. O executor isolado de código permanece uma etapa futura prevista nos documentos; avaliação atual é manual. Validação real de Discord, OAuth, TLS e build de containers deve ser realizada na hospedagem com as credenciais do operador.


### Publicações dev e logs do servidor

Na aba **Publicações dev**, use **Nova publicação** para compartilhar prompts, snippets, guias, aplicativos, versões, tutoriais, recursos e avisos. TXT/MD e fotos continuam disponíveis. O editor permite selecionar o canal na hora, mesmo sem canal padrão, e salvar apenas na biblioteca ao desmarcar **Publicar também no Discord**. Projeto, versão, plataforma e link HTTPS são opcionais. O bot não instala nem executa aplicativos ou textos importados.

**Canal e automações → Canais padrão por tipo** permite destinos específicos para aplicativos, versões e cada outro tipo. A captura e as respostas a perguntas sobre jailbreak usam o canal geral. Publicadores respeitam os cargos autorizados; destinos avulsos exigem também permissão de enviar mensagens no Discord. No mesmo canal, uma edição atualiza a mensagem existente. Ao selecionar outro canal no editor, o bot republica no destino e preserva a mensagem anterior; voltar a um destino já usado atualiza sua mensagem anterior. Aguarde envios em andamento antes de trocar o destino. Textos longos sempre incluem um arquivo completo, mesmo com o anexo opcional desmarcado. `/jailbreak publicar` também aceita categoria, canal, projeto, versão e link.

Em **Logs do servidor → Configurar registros**, ative o monitoramento, selecione categorias e, opcionalmente, um canal privado de logs. Há registros de membros, cargos, canais, moderação, edição/exclusão de mensagens, calls, comandos, publicações e configurações. A web oferece busca, filtro por categoria/data/responsável, detalhes antes/depois e exportação CSV da página. Só administradores, gestores e cargos explicitamente autorizados podem consultar o histórico; esses cargos também precisam ter acesso ao painel. Os registros são preservados no banco, sem expurgo automático.

O histórico começa após a ativação; eventos de períodos em que o bot estava desligado não podem ser reconstruídos. Entradas/saídas e alterações de membros exigem **Server Members Intent** e `ENABLE_MEMBER_EVENTS=true` (usa `ENABLE_MESSAGE_CONTENT` como padrão compatível). A captura de textos exige **Message Content Intent** e `ENABLE_MESSAGE_CONTENT=true`. Metadados de exclusão/edição e calls usam intents não privilegiados habilitados pelo bot. Para atribuir responsáveis, conceda **Ver registro de auditoria**; para publicar logs, **Ver canal**, **Enviar mensagens** e **Inserir links**. Sem autoria fornecida pelo Discord, o registro informa que o responsável é desconhecido. Acionamentos de comandos não são apresentados como sucesso; moderação solicitada, falha e aplicada têm eventos distintos.

Conteúdos de mensagens, TXT/MD, imagens, argumentos de comandos e motivos privados de moderação não são copiados para os logs. Alterações do painel mostram apenas campos permitidos e valores protegidos. O canal dos próprios logs e canais ignorados não geram ciclos. Falhas de permissão ao enviar ao Discord preservam o registro na web.

Atualize pelo Git privado, com build Docker somente na VPS (o script cria um backup e preserva proxy, ambiente e volumes):

```bash
cd /opt/bot-devs-source &&
git fetch origin &&
git switch master &&
git pull --ff-only &&
sh deploy/update-local.sh /opt/bot-devs
```


### Auxiliar TokenBypass: painel e Discord

A publicação no Discord usa **Cartão compacto + arquivo completo** por padrão, inclusive em publicações antigas sem preferência salva. Escreva a **Chamada curta no Discord** separadamente do **Conteúdo completo**. O cartão não extrai trechos do arquivo importado. O modo de mostrar o conteúdo inteiro é opcional. O arquivo completo é obrigatório no modo compacto; fotos continuam dentro do embed.

O novo **Assistente de IA** possui conversas privadas, histórico e contexto recente, sem ferramentas de execução ou alteração do servidor. Seu provedor é o serviço documentado em https://tokenbypass-api.levid112.chatgpt.site/#docs, usando `/v1/models` e `/v1/chat/completions`. O exemplo documentado usa o alias `tb-chat`; consulte **Carregar modelos disponíveis** para conferir os aliases liberados para a sua chave.

Depois de atualizar a VPS, entre na porta 8443 como dono e abra **Assistente de IA → Configurar IA**. Cadastre a chave no campo de senha, ative o auxiliar, salve e carregue os modelos. Escolha modelo, instruções permanentes, canais do Discord, cargos autorizados, limite de resposta e cotas diárias. Somente o dono definido em `BOT_OWNER_IDS` pode cadastrar a chave. Ela é criptografada com AES-256-GCM usando `AI_CREDENTIAL_SECRET` ou, na ausência, `DISCORD_CLIENT_SECRET` do ambiente. Não altere esse segredo sem recadastrar a chave. Nenhuma credencial real fica no código, no Git ou na imagem Docker. O campo vazio mantém a chave atual. `TOKENBYPASS_API_KEY` no ambiente é uma alternativa opcional ao cadastro pelo painel.

Comandos disponíveis: `/ia perguntar texto:...`, `/ia revisar texto:...`, `/ia erro texto:...`, `/ia nova texto:...` e `/ia configuracao`. As respostas no Discord são privadas e o contexto é separado por usuário e canal. O chat web tem conversas próprias, separadas das do Discord. Perguntas e respostas não são copiadas para a auditoria geral. Canais e cargos são verificados em cada solicitação; o diagnóstico opcional contém apenas contagens e exige administrador. A IA envia o texto e o contexto recente ao provedor; não inclua senhas ou tokens, mesmo com a filtragem automática de formatos conhecidos.

Falhas 401, 403, 404 e 429 são explicadas sem devolver o corpo bruto do provedor. Uma pergunta não é reenviada automaticamente para evitar cobranças duplicadas. O botão para carregar modelos usa a conexão da API na VPS; se o serviço recusar a origem com HTTP 403, é necessário verificar o acesso da hospedagem e a permissão da chave no provedor. A integração tem testes com respostas simuladas; a consulta ao serviço real no ambiente de desenvolvimento recebeu HTTP 403.
