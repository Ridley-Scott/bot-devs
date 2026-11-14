# Validação da entrega

Verificações locais em 14 de novembro de 2026:

- `npm run build`: passou.
- `npm test`: 32 testes passaram; 1 teste Redis foi pulado por ausência de `TEST_REDIS_URL`.
- `npm run db:verify`: três migrations aplicadas com `prisma migrate deploy` em PostgreSQL embarcado; segunda execução sem migrations pendentes.
- `npm audit`: zero vulnerabilidades apontadas.
- Docker Compose v5.7.1 oficial: `config --quiet` passou para produção, produção com proxy existente e ambiente de testes.
- `node --check apps/dashboard/dashboard.js`: passou.
- Painel inicial inspecionado no navegador; busca, navegação e bloqueio de gravação na demonstração verificados. Os formulários administrativos adicionais foram compilados e tiveram a sintaxe validada.

Os testes cobrem isolamento por guilda, permissões, recompensas/compras idempotentes, dicas repetidas, cooldown, revisão de código, agenda, expiração de itens e convites, histórico de squads, reputação, orçamento de IA, privacidade de tickets, sessão/CSRF, uploads e autorização para personalização global do bot.

Não foram executados neste Windows: build/run de containers por falta de Docker Engine; teste com Redis real; conexão com aplicação Discord, OAuth real, IA paga ou emissão de certificado HTTPS. O Compose de testes e o workflow de CI estão preparados para PostgreSQL e Redis reais. Esses resultados não substituem o teste de operação na VPS.

Não há credenciais de produção no código nem no pacote ZIP. A configuração privada `.env.production` deve ser preenchida pelo operador. As funcionalidades que dependem de permissões Discord, intents, canais e cargos reais precisam da configuração descrita no README.
