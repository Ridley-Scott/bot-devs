#!/bin/sh
# Build private Git sources locally, preserving the existing TokenBypass runtime.
set -eu
umask 077
DEV_SOURCE_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
export DEV_SOURCE_DIR
runtime=$(CDPATH= cd -- "${1:-/opt/bot-devs}" && pwd)
test -f "$runtime/.env.production" && test -f "$runtime/compose.registry.yaml" && test -f "$runtime/compose.ip.yaml" || {
  echo 'A instalação existente deve conter .env.production, compose.registry.yaml e compose.ip.yaml. Nenhuma alteração foi feita.' >&2; exit 1;
}
cd "$DEV_SOURCE_DIR"
sh deploy/check-space.sh
dc() {
  docker compose -p dev-community --project-directory "$runtime" --env-file "$runtime/.env.production" \
    -f "$runtime/compose.registry.yaml" -f "$runtime/compose.ip.yaml" -f "$DEV_SOURCE_DIR/compose.local.yaml" "$@"
}
dc config --quiet
mkdir -p "$runtime/backups"
backup="$runtime/backups/tokenbypass-$(date -u +%Y%m%dT%H%M%SZ).dump"
dc exec -T postgres pg_dump -U devbot -d devbot -Fc > "$backup"
test -s "$backup" || { echo 'O backup falhou. Atualização cancelada.' >&2; exit 1; }
echo "Backup criado em $backup"
dc build api migrate
dc run --rm --no-deps migrate
dc up -d --no-build --no-deps api bot worker
dc run --rm --no-deps register
dc ps
echo 'Atualização local concluída. Proxy e volumes existentes foram preservados.'
