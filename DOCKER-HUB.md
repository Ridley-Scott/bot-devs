# Baixar imagens prontas na VPS

Este fluxo compila no GitHub Actions e publica duas imagens no Docker Hub: aplicação e migrations. A VPS baixa as imagens e inicia os serviços; não precisa receber o código-fonte nem executar npm/build.

Contas informadas: GitHub `Ridley-Scott`, Docker Hub `ridleyscott`. Nomes preparados para publicação: `ridleyscott/dev-community` e `ridleyscott/dev-community-migrate`. O código foi publicado no repositório privado [Ridley-Scott/bot-devs](https://github.com/Ridley-Scott/bot-devs). A publicação das imagens depende de cadastrar o secret `DOCKERHUB_TOKEN` nesse repositório.

## Publicar uma versão

1. Coloque este repositório no seu GitHub.
2. No Docker Hub, crie os repositórios `dev-community` e `dev-community-migrate`. A visibilidade é sua escolha; imagens públicas podem ser baixadas sem login.
3. Nas configurações do repositório GitHub, em **Settings → Secrets and variables → Actions**, crie a variável `DOCKERHUB_USERNAME` com seu usuário e o secret `DOCKERHUB_TOKEN` com um token de acesso Docker Hub que permita escrita nesses repositórios. Cadastre o token diretamente no GitHub, sem enviá-lo no chat ou gravá-lo no projeto.
4. Em **Actions → Publish Docker Hub → Run workflow**, execute a publicação. Aguarde os dois builds passarem. O Dockerfile executa os testes antes de gerar as imagens.

O workflow gera `latest` e uma tag com o commit, para permitir fixar uma versão e voltar a ela. As imagens são para Linux amd64. Publicar é uma operação explícita: não ocorre automaticamente por um push qualquer.

## Instalar na VPS

A VPS precisa apenas de `compose.registry.yaml` e da configuração `.env.production`, baseada em `.env.registry.example`. Esses arquivos estão no repositório privado `Ridley-Scott/bot-devs` e podem ser baixados com acesso autenticado ao GitHub. As imagens ainda não são consideradas publicadas até o workflow concluir com sucesso no Docker Hub.

Preencha o usuário Docker Hub, credenciais Discord/banco, domínio e porta. Se as imagens forem privadas, execute `docker login` na VPS com credencial de leitura. Depois:

```sh
docker compose --env-file .env.production -f compose.registry.yaml pull
docker compose --env-file .env.production -f compose.registry.yaml up -d --no-build
docker compose --env-file .env.production -f compose.registry.yaml run --rm register
```

Esse Compose usa a porta **127.0.0.1:3001**, configurável, e não ocupa 80/443. Encaminhe seu domínio HTTPS no proxy existente para essa porta. Não é necessário copiar `Dockerfile`, fontes, scripts ou Caddyfile à VPS nesse modo.

Para atualizar, faça backup do PostgreSQL, publique a nova versão e repita `pull` e `up`. Os volumes persistem. Nunca use `down -v` em produção. Para evitar atualização involuntária entre versões, configure `IMAGE_TAG` com o commit publicado em vez de `latest`. Configuração e emissão HTTPS permanecem responsabilidade do proxy da VPS.

Fluxo baseado na [documentação oficial Docker para publicação com GitHub Actions](https://docs.docker.com/build/ci/github-actions/push-multi-registries/).
