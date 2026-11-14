# Imagens Docker publicadas

Publicação confirmada em 14 de novembro de 2026 pelo [workflow do GitHub](https://github.com/Ridley-Scott/bot-devs/actions/runs/43625459324), concluído com sucesso. As duas tags foram consultadas na API do Docker Hub e estavam ativas, com plataforma Linux amd64.

| Imagem | Digest da publicação |
|---|---|
| `ridleyscott/dev-community:latest` | `sha256:70187fd19a122e3ce2f53620384939067f3d0b5aaff9d32987894512bd503092` |
| `ridleyscott/dev-community-migrate:latest` | `sha256:96d28221653f053cd69d65109c030ba7eaecbdbbb55e162e533788c3883318a4` |

O token de publicação foi cadastrado no secret `DOCKERHUB_TOKEN` do GitHub. Ele não foi adicionado ao código, aos arquivos de instalação nem às imagens.

## Baixar na VPS

```sh
docker pull ridleyscott/dev-community:latest
docker pull ridleyscott/dev-community-migrate:latest
```

## Extrair os arquivos de instalação

Execute numa pasta destinada ao bot. Os comandos abaixo preservam um `.env.production` já existente.

```sh
mkdir -p /opt/bot-devs
cd /opt/bot-devs
docker create --name dev-community-installer ridleyscott/dev-community:latest
docker cp dev-community-installer:/app/install/compose.registry.yaml ./compose.registry.yaml
docker cp dev-community-installer:/app/install/.env.registry.example ./.env.registry.example
docker rm dev-community-installer
cp -n .env.registry.example .env.production
chmod 600 .env.production
```

Preencha `.env.production` com domínio, senha do banco, credenciais da aplicação Discord e IDs. Gere a senha do banco com `openssl rand -hex 32`. Configure HTTPS no proxy já existente, encaminhando o domínio para `http://127.0.0.1:3001`. O retorno OAuth Discord deve ser `https://SEU_DOMINIO/auth/callback`.

Depois de preencher a configuração:

```sh
docker compose --env-file .env.production -f compose.registry.yaml up -d --no-build
docker compose --env-file .env.production -f compose.registry.yaml run --rm register
docker compose --env-file .env.production -f compose.registry.yaml ps
```

As imagens estão publicadas; isso não significa que a aplicação já esteja instalada ou conectada ao Discord na VPS. Essa etapa ainda requer as credenciais privadas e a configuração do proxy pelo operador.
