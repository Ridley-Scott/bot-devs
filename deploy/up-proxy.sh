#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
test -f .env.production || { echo 'Preencha .env.production antes de iniciar.' >&2; exit 1; }
chmod 600 .env.production
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml up -d --build
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml run --rm register
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml ps
