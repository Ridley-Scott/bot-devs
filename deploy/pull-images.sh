#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
test -f .env.production || { echo 'Preencha .env.production primeiro.' >&2; exit 1; }
chmod 600 .env.production
docker compose --env-file .env.production -f compose.registry.yaml config --quiet
docker compose --env-file .env.production -f compose.registry.yaml pull
docker compose --env-file .env.production -f compose.registry.yaml up -d --no-build
docker compose --env-file .env.production -f compose.registry.yaml run --rm register
docker compose --env-file .env.production -f compose.registry.yaml ps
