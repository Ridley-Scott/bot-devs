#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
if [ ! -f .env.production ]; then
  echo 'Copie .env.production.example para .env.production e preencha as configurações.' >&2
  exit 1
fi
chmod 600 .env.production
# Do not print compose config: it contains interpolated credentials.
docker compose --env-file .env.production -f compose.production.yaml config --quiet
docker compose --env-file .env.production -f compose.production.yaml up -d --build
docker compose --env-file .env.production -f compose.production.yaml run --rm register
docker compose --env-file .env.production -f compose.production.yaml ps
