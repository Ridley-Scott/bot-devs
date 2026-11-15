#!/bin/sh
# Executado apenas pelo operador da VPS. Não recebe tokens por argumentos.
set -eu
slug="${1:-}"; port="${2:-}"; host="${3:-}"
case "$slug" in ''|*[!a-z0-9-]*) echo 'Uso: sh new-client.sh cliente 8500 IPV4'; exit 1;; esac
case "$port" in ''|*[!0-9]*) exit 1;; esac
case "$host" in ''|*[!0-9.]*) exit 1;; esac
test "$port" -ge 8500 && test "$port" -le 64999
owners="$(sed -n 's/^BOT_OWNER_IDS=//p' /opt/bot-devs/.env.production | head -n 1)"
case "$owners" in ''|*[!0-9,]*) echo 'Configure primeiro BOT_OWNER_IDS com os IDs do operador.'; exit 1;; esac
target="/opt/bot-clients/$slug"
test ! -e "$target" || { echo 'Cliente já existe; nenhum arquivo foi alterado.'; exit 1; }
if ss -lnt | awk '{print $4}' | grep -Eq ":($port|$((port + 1)))$"; then echo 'Porta ocupada.'; exit 1; fi
umask 077
mkdir -p "$target"
docker run --rm --entrypoint cat ridleyscott/dev-community:latest /app/install/compose.registry.yaml > "$target/compose.registry.yaml"
docker run --rm --entrypoint cat ridleyscott/dev-community:latest /app/install/.env.registry.example > "$target/.env.production"
password="$(openssl rand -hex 32)"
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$password/;s/^DOMAIN=.*/DOMAIN=$host:$port/;s/^DASHBOARD_PORT=.*/DASHBOARD_PORT=$((port + 1))/" "$target/.env.production"
sed -i "s/^BOT_OWNER_IDS=.*/BOT_OWNER_IDS=$owners/" "$target/.env.production"
printf '\nSESSION_COOKIE_NAME=__Host-client_%s\n' "$slug" >> "$target/.env.production"
cat > "$target/start.sh" <<EOF
#!/bin/sh
set -eu
cd '$target'
docker compose -p 'scott-$slug' --env-file .env.production -f compose.registry.yaml up -d --no-build
docker compose -p 'scott-$slug' --env-file .env.production -f compose.registry.yaml run --rm --no-deps register
EOF
cat > "$target/Caddyfile.add" <<EOF
https://$host:$port {
    tls {
        issuer acme {
            profile shortlived
            disable_http_challenge
        }
    }
    reverse_proxy 127.0.0.1:$((port + 1))
}
EOF
# A porta escolhida é pública TLS; port+1 é a API local sem exposição externa.
sed -i "s/^DOMAIN=.*/DOMAIN=$host:$port/" "$target/.env.production"
echo "Estrutura criada em $target. Preencha credenciais e BOT_OWNER_IDS no .env.production."
echo "Acrescente Caddyfile.add ao Caddyfile da VPS e recrie o gateway; depois execute start.sh."
echo "Cadastre OAuth2 https://$host:$port/auth/callback. Cargos são definidos somente pelo dono no painel da instância."
