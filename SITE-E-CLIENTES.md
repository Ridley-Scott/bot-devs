# Site público e instâncias de clientes

O atualizador faz backup do PostgreSQL antes de atualizar. Na primeira atualização desta versão, executa `split-site.sh` para separar o site e o painel. Não há mudança de tabelas ou reset.

- Site público: `https://79.182.128.135` (443).
- Painel principal: `https://79.182.128.135:8443`.
- API principal: somente `127.0.0.1:3001`.
- Termos: `/termos`; privacidade: `/privacidade`; contato Discord: `scott.d3v`.

Cadastre **ambos** os retornos na aplicação Discord, em OAuth2 → Redirects:

```
https://79.182.128.135/site/callback
https://79.182.128.135:8443/auth/callback
```

O primeiro autentica visitantes do site, sem dar acesso ao painel. O segundo é o login restrito. Sessões públicas e de painéis têm cookies e tipos de registro separados. As APIs do painel são bloqueadas na porta pública. Libere TCP 8443 no firewall/provedor quando houver filtro.

`BOT_OWNER_IDS` deve conter os IDs de Scott ou dos operadores autorizados. Com essa variável preenchida, somente esses IDs têm o acesso permanente e podem liberar cargos; possuir Administrador ou ser dono do servidor cliente não concede esse controle por si só. Os demais usuários precisam de um cargo autorizado. Permissões de ações Discord continuam sendo verificadas.

## Criar um cliente — somente operador da VPS

Cada cliente usa sua própria aplicação/token Discord, containers, redes, volumes de PostgreSQL e Redis e nome de projeto Compose. Não reutilize token ou volumes de outro cliente. O script cria os arquivos, mas não solicita nem instala credenciais de clientes pela página pública.

```sh
docker run --rm --entrypoint cat ridleyscott/dev-community:latest /app/install/new-client.sh > /root/new-client.sh
sh /root/new-client.sh nome-do-cliente 8500 79.182.128.135
```

O exemplo reserva o painel HTTPS em **8500** e usa **8501 somente no loopback** para a API. O operador preenche os dados da aplicação Discord em `/opt/bot-clients/nome-do-cliente/.env.production`, adiciona o bloco `Caddyfile.add` ao `/opt/bot-devs/Caddyfile.ip`, recria o gateway e executa o `start.sh` daquele cliente. Cadastre na aplicação do cliente `https://79.182.128.135:8500/auth/callback` e libere somente a porta pública escolhida no firewall. Os IDs dos operadores são copiados da instância principal. Scott entra nessa instância e define os cargos em **Acesso ao painel**.

Criação automática de máquinas/instâncias a partir do site público não está habilitada. Novos clientes são provisionados pelo operador, com escopo e credenciais acordados separadamente.

## Emojis e figurinhas

O importador oferece dois destinos: **Emojis** (inclusive pacotes Emoji.gg) ou **Figurinhas**. A fila ajusta imagens estáticas para 128×128 ou 320×320, preservando proporção com transparência. GIFs são processados com os quadros e limites; APNG já no formato 320×320 é preservado como figurinha. APNG fora desse formato recebe uma explicação em vez de ser convertido silenciosamente em imagem estática. A duração e os limites finais continuam sujeitos ao Discord.

## Textos jurídicos

Termos e privacidade descrevem o fluxo implementado, contato, dados, cookies, terceiros, retenção e direitos. São uma base inicial: antes de comercializar, confirme a identificação jurídica do responsável, os fornecedores e a retenção efetivamente adotados, e revise os contratos de cada projeto. Não há promessa de conformidade jurídica ou de segurança absoluta.
