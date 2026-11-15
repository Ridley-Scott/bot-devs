#!/bin/sh
set -eu
cd /opt/bot-devs
test -f .env.production
test -f compose.registry.yaml
test -f compose.ip.yaml
compose() {
  docker compose --env-file .env.production -f compose.registry.yaml -f compose.ip.yaml "$@"
}
umask 077
mkdir -p backups
backup="$(mktemp "$PWD/backups/dev-community-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX.dump")"
echo 'Criando backup do banco existente...'
compose exec -T postgres pg_dump -U devbot -d devbot -Fc > "$backup"
compose exec -T postgres pg_restore --list < "$backup" > /dev/null
echo "Backup verificado: $backup"
compose pull api bot worker migrate
compose up -d --no-build api bot worker
compose run --rm --no-deps register
if ! grep -q '^PUBLIC_SITE_URL=' .env.production; then
  compose exec -T api cat /app/install/split-site.sh > split-site.sh
  sh split-site.sh
fi
compose ps
echo 'Atualizacao aplicada. Entre novamente no site e ajuste apenas os modulos desejados.'
