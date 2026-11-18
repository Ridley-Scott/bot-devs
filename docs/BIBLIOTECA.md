# Biblioteca Jailbreak e snippets

Na porta 8443, abra **Jailbreak e snippets → Canal e automações**. Escolha o canal e ative a captura. `ENABLE_MESSAGE_CONTENT=true` deve estar no ambiente do bot, e Message Content Intent deve estar habilitado na aplicação Discord. Mensagens novas são capturadas; o histórico antigo não é importado automaticamente.

O bot guarda a mensagem e o conteúdo completo de todos os anexos TXT/MD aceitos. O original permanece no Discord. A busca usa título e tags; a leitura e o download preservam o corpo inteiro. O painel também permite escrever, importar TXT/MD e fotos, editar, arquivar, copiar, baixar e salvar publicações na coleção pessoal.

- Até 4 TXT/MD de 256 KiB por mensagem/importação e até 1 MB de texto por publicação, sem cortes silenciosos. UTF-8 e UTF-16 LE com BOM são aceitos. Arquivos binários são recusados.
- Até 10 publicações por autor a cada minuto e 1.000 publicações por servidor. Estes limites protegem o armazenamento. Arquivar preserva o conteúdo no banco.
- Cargos de publicação vazios permitem que membros publiquem; autores editam/arquivam seus próprios textos. Administradores e cargos de moderação podem moderar qualquer publicação. Só administradores configuram a captura.
- Textos capturados respeitam o acesso ao canal de origem na busca, leitura e salvos; administradores podem moderar. Textos apenas salvos pelo painel são visíveis aos membros da biblioteca; quando publicados no Discord, seguem também o acesso ao canal escolhido.
- O painel mantém login Discord, conferência atual de cargos, isolamento por servidor, origem e CSRF. Textos são dados: nunca são executados, inseridos como HTML ou tratados como instruções para o servidor.
- A auditoria registra autor, ação, referência, revisão e hash, evitando duplicar o texto completo em cada log. A captura é idempotente por mensagem; publicação pelo painel é idempotente por requisição.

## Comandos

`/jailbreak publicar` recebe título, texto e/ou TXT/MD, foto e tags opcionais. `/jailbreak buscar` busca título/tag. `/jailbreak ver` entrega o texto completo como arquivo TXT/MD. `/jailbreak salvar` alterna a coleção pessoal; `/jailbreak salvos` lista a primeira página da coleção. `/jailbreak canal` indica o canal acessível. A biblioteca completa tem paginação no painel.

## Atualizar a instalação existente sem Docker Hub

O repositório Git deve continuar privado. O workflow de publicação no Docker Hub foi removido. Docker continua sendo usado apenas para compilar e executar na VPS.

Com o código atualizado em `/opt/bot-devs-source`, execute:

```sh
sh deploy/update-local.sh /opt/bot-devs
```

O script usa os arquivos existentes `.env.production`, `compose.registry.yaml` e `compose.ip.yaml` de `/opt/bot-devs`, acrescentando `compose.local.yaml` do código. Mantém o projeto **dev-community**, os volumes, a configuração de proxy e as portas existentes. Faz preflight de espaço, backup PostgreSQL e build local; depois aplica somente migrações pendentes, atualiza os três processos e registra os comandos. Não limpa imagens, não remove volumes, não reinicia o proxy e não publica imagens.

Use este mesmo script nas próximas atualizações. Os scripts antigos de registry/Docker Hub são legados e não fazem parte deste fluxo.

## Publicar pelo bot, com TXT/MD e fotos

No painel **8443 → Jailbreak e snippets**, use **Publicar texto**. O editor permite importar até quatro arquivos `.txt` ou `.md`, escolher categoria/tags, adicionar até duas fotos (8 MB no total), conferir a prévia e marcar **Publicar também no Discord**. A publicação vai para o canal escolhido em **Canal e automações**. GIFs usam a primeira imagem; fotos são reprocessadas, otimizadas e têm metadados removidos. O conteúdo completo vai como anexo `.txt` ou `.md`; o Discord recebe um resumo quando o texto excede o espaço de um embed.

Os status **Na fila**, **Enviando**, **No Discord** e **Envio pendente** aparecem na biblioteca. **Abrir no Discord** leva à mensagem publicada. **Editar** permite atualizar o mesmo post; **Publicar/Atualizar no Discord** tenta um novo envio. Se a solicitação de envio falhar após salvar o texto, o painel informa que o texto continua salvo. Tentativas de envio usam uma fila persistente, lease por publicação e nonce no Discord. Cargos e acesso ao canal são conferidos novamente antes do envio.

Para republicar automaticamente as mensagens capturadas, ative **Republicar capturas pelo bot**. As mensagens originais permanecem no canal; mensagens do próprio bot não são capturadas. Perguntas reconhecidas sobre o canal não viram publicações.

### Indicar o canal nas conversas

Em **Canal e automações**, configure **Indicar o canal quando alguém perguntar por jailbreaks**, os canais de resposta opcionais e o intervalo (30–3.600 segundos; padrão 90). Perguntas como “onde tem jailbreak?”, “kd o jailbreak” e “onde encontro jailbrek?” são reconhecidas localmente. O bot responde somente se a pessoa puder ver o canal, sem ping, e limita as respostas por pessoa e canal. Também existe `/jailbreak canal` para consultar manualmente. Não requer chave de IA.

### Markdown e privacidade

A aba de Markdown oferece prévia simples de títulos, listas e blocos de código. HTML, scripts e imagens remotas dentro do Markdown não são executados. A prévia limita o trabalho de renderização a 40 mil caracteres e mil linhas; **Texto completo** e o download preservam todo o conteúdo. As fotos da biblioteca são servidas por uma rota autenticada e seguem a mesma visibilidade do texto, sem depender de URLs temporárias do Discord.
