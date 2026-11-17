# Biblioteca Jailbreak e snippets

Na porta 8443, abra **Jailbreak e snippets → Canal e permissões**. Escolha o canal e ative a captura. `ENABLE_MESSAGE_CONTENT=true` deve estar no ambiente do bot, e Message Content Intent deve estar habilitado na aplicação Discord. Mensagens novas são capturadas; o histórico antigo não é importado automaticamente.

O bot guarda a mensagem e o conteúdo completo de todos os anexos TXT aceitos. O original permanece no Discord. A busca usa título e tags; a leitura e o download preservam o corpo inteiro. O painel também permite escrever, importar TXT, editar, arquivar, copiar, baixar e salvar publicações na coleção pessoal.

- Até 4 TXT de 256 KiB por mensagem/importação e até 1 MB de texto por publicação, sem cortes silenciosos. UTF-8 e UTF-16 LE com BOM são aceitos. Arquivos binários são recusados.
- Até 10 publicações por autor a cada minuto e 1.000 publicações por servidor. Estes limites protegem o armazenamento. Arquivar preserva o conteúdo no banco.
- Cargos de publicação vazios permitem que membros publiquem; autores editam/arquivam seus próprios textos. Administradores e cargos de moderação podem moderar qualquer publicação. Só administradores configuram a captura.
- Textos capturados respeitam o acesso ao canal de origem na busca, leitura e salvos; administradores podem moderar. Textos publicados pelo painel são visíveis aos membros da biblioteca.
- O painel mantém login Discord, conferência atual de cargos, isolamento por servidor, origem e CSRF. Textos são dados: nunca são executados, inseridos como HTML ou tratados como instruções para o servidor.
- A auditoria registra autor, ação, referência, revisão e hash, evitando duplicar o texto completo em cada log. A captura é idempotente por mensagem; publicação pelo painel é idempotente por requisição.

## Comandos

`/jailbreak publicar` recebe título, texto e/ou TXT e tags opcionais. `/jailbreak buscar` busca título/tag. `/jailbreak ver` entrega o texto completo como arquivo TXT. `/jailbreak salvar` alterna a coleção pessoal; `/jailbreak salvos` lista a primeira página da coleção. A biblioteca completa tem paginação no painel.

## Atualizar a instalação existente sem Docker Hub

O repositório Git deve continuar privado. O workflow de publicação no Docker Hub foi removido. Docker continua sendo usado apenas para compilar e executar na VPS.

Com o código atualizado em `/opt/bot-devs-source`, execute:

```sh
sh deploy/update-local.sh /opt/bot-devs
```

O script usa os arquivos existentes `.env.production`, `compose.registry.yaml` e `compose.ip.yaml` de `/opt/bot-devs`, acrescentando `compose.local.yaml` do código. Mantém o projeto **dev-community**, os volumes, a configuração de proxy e as portas existentes. Faz preflight de espaço, backup PostgreSQL e build local; depois aplica somente migrações pendentes, atualiza os três processos e registra os comandos. Não limpa imagens, não remove volumes, não reinicia o proxy e não publica imagens.

Use este mesmo script nas próximas atualizações. Os scripts antigos de registry/Docker Hub são legados e não fazem parte deste fluxo.
