# Atualização do painel, comandos e acesso

As tabelas e migrações existentes são preservadas. Não é necessário resetar, restaurar ou apagar o banco.

## Primeiro uso

- Um gestor executa `/configurar canal:#desafios confirmar:true`, ou o dono escolhe o canal em **Configurações → Geral e desafios**.
- `/ajuda` lista os grupos e primeiros passos. `/avatar`, `/userinfo`, `/serverinfo`, `/abracar`, `/beijar`, `/tapa`, `/ship`, `/moeda`, `/dado` e `/ping` funcionam antes da configuração da comunidade.
- `/batalha` é um alias de `/battle`. Resultados de perfil, economia e demais módulos usam embeds.
- O site abre uma tela de login. Depois de entrar, o dono escolhe os cargos em **Acesso ao painel**. Cargos são consultados no Discord a cada requisição. A autorização do site não concede permissões de moderação ou de gestão de cargos.
- Sessões usam cookies Secure, HttpOnly e SameSite, verificação de origem e CSRF, vínculo ao navegador, expiração absoluta de duas horas e expiração por inatividade de 15 minutos. Um novo login substitui sessões anteriores da mesma conta. Nenhuma defesa oferece garantia absoluta contra roubo de sessão.
- Configurações de desafios, níveis, central de dúvidas, IA, automod, tickets, reputação e logs são formulários, sem edição de JSON. Regras por nível e listas de bloqueio têm botões de adicionar e remover.
- **Configurações → Logs no Discord** escolhe o canal de auditoria. Os registros não publicam conteúdo de mensagens, imagens ou configurações sensíveis. A aba **Auditoria** mantém o histórico no banco.
- Para XP por mensagem e automod, habilite **Message Content Intent** e **Server Members Intent** no Discord Developer Portal e `ENABLE_MESSAGE_CONTENT=true` na VPS, uma única vez, recriando o bot após ajustar. As regras são gerenciadas pelo site. Essas permissões do Discord não podem ser concedidas pelo painel do bot.

## Aplicar na VPS

O atualizador incluído na imagem faz e verifica um backup `pg_dump`, baixa as imagens, recria os serviços da aplicação e registra os comandos. Os volumes de PostgreSQL e Redis são preservados.

```sh
cd /opt/bot-devs
docker pull ridleyscott/dev-community:latest
docker run --rm --entrypoint cat ridleyscott/dev-community:latest /app/install/update-registry.sh > update-registry.sh
sh update-registry.sh
```

O backup fica em `/opt/bot-devs/backups/`. Os logs da aplicação podem ser consultados com `docker compose --env-file .env.production -f compose.registry.yaml -f compose.ip.yaml logs --tail=80 bot api worker`.

Validação local: 198 testes aprovados, com um teste de Redis ignorado localmente e executado no CI com Redis real. Os testes percorrem cada comando e subcomando registrado com entradas mínimas e verificam respostas ou erros de validação úteis; fluxos de domínio têm testes próprios de banco. As chamadas ao Discord são simuladas nos testes: banimentos, envios e alterações reais ainda dependem das permissões do servidor e da verificação na VPS.
