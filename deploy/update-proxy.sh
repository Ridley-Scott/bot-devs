#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
sh deploy/backup.sh
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml up -d --build
docker compose --env-file .env.production -f compose.production.yaml -f compose.proxy.yaml run --rm register
