#!/bin/sh
set -eu
cd /opt/bot-devs
host="$(sed -n 's/^DOMAIN=//p' .env.production | head -n 1 | cut -d: -f1)"
case "$host" in ''|*[!0-9.]*) echo 'Configure DOMAIN com o IPv4 da VPS antes de separar as portas.'; exit 1;; esac
test -f .env.production
if ss -lnt | awk '{print $4}' | grep -q ':8443$'; then echo 'Porta 8443 já está ocupada; escolha outra porta antes de continuar.'; exit 1; fi
cp -n Caddyfile.ip Caddyfile.before-public-site || true
umask 077
cp -n .env.production .env.before-public-site || true
setenv() {
  if grep -q "^$1=" .env.production; then sed -i "s|^$1=.*|$1=$2|" .env.production; else printf '\n%s=%s\n' "$1" "$2" >> .env.production; fi
}
setenv DOMAIN "$host:8443"
setenv PUBLIC_SITE_URL "https://$host"
setenv SESSION_COOKIE_NAME '__Host-scott_panel8443'
cat > Caddyfile.ip <<EOF
{
    admin off
    auto_https disable_redirects
}
https://$host, https://$host:8443 {
    tls {
        issuer acme {
            dir https://acme-v02.api.letsencrypt.org/directory
            profile shortlived
            disable_http_challenge
        }
    }
    reverse_proxy 127.0.0.1:3001
}
EOF
if command -v ufw > /dev/null 2>&1 && ufw status | grep -q '^Status: active'; then ufw allow 8443/tcp; fi
docker compose --env-file .env.production -f compose.registry.yaml -f compose.ip.yaml up -d --no-build api bot worker
docker compose --env-file .env.production -f compose.registry.yaml -f compose.ip.yaml up -d --no-deps --force-recreate gateway
echo "Site: https://$host"
echo "Painel: https://$host:8443"
echo "Cadastre no Discord OAuth2: https://$host/site/callback e https://$host:8443/auth/callback"
echo 'Libere TCP 8443 no firewall da VPS/provedor, se necessário.'
