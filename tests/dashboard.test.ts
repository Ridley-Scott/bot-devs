import { beforeAll, afterAll, test, expect, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { testDatabase, manager, member, config, draft } from './database.js';
import { ChallengeService } from '../packages/core/src/service.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
import { CommunityRouter, DiscordGateway, Kernel } from '@dev/core';
let fixture: Awaited<ReturnType<typeof testDatabase>>, app: ReturnType<typeof buildApi>;
const secret = 'a-test-session-cookie-never-used-in-production',
  csrf = `test-csrf-token.${createHash('sha256').update('lightMyRequest').digest('hex')}`;
const newGuild = '77777777777777777';
const panelRole = '88888888888888888';
let currentRoles: string[] = [];
const patchDiscord = vi.fn(async () => ({}));
beforeAll(async () => {
  fixture = await testDatabase();
  await new ChallengeService(fixture.db).configure(manager, config, true);
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(secret).digest('hex'),
      userId: manager.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  app = buildApi(async () => {});
  const gateway = new DiscordGateway('test-token', fixture.db);
  gateway.assertChannel = async () => ({ type: 0 }) as never;
  gateway.publicationChannels = async () => [{ id: config.channelId, name: 'desafios', type: 0 }];
  gateway.dashboardRoles = async () => [{ id: panelRole, name: 'Equipe do painel' }];
  gateway.safeRole = async () => ({}) as never;
  gateway.self = async () => '99999999999999999';
  gateway.rest.patch = patchDiscord as never;
  await registerDashboard(
    app,
    fixture.db,
    {
      actor: async (guildId, userId) =>
        [manager.guildId, newGuild].includes(guildId) && userId === manager.userId
          ? { ...manager, guildId, userId, owner: true }
          : { ...member, guildId, userId, roles: currentRoles, owner: false },
      dashboardGuilds: async () => [
        { id: manager.guildId, name: 'Comunidade configurada' },
        { id: newGuild, name: 'Novo servidor no Discord' },
        { id: '66666666666666666', name: 'Servidor sem permissão' },
      ],
      dashboardGuild: async () => ({ name: 'Comunidade', memberCount: 42 }),
      dashboardChannels: async () => [{ id: config.channelId, name: 'desafios' }],
      dashboardRoles: async () => [{ id: panelRole, name: 'Equipe do painel' }],
    },
    new CommunityRouter(new Kernel(fixture.db), gateway),
  );
});
afterAll(async () => {
  await app?.close();
  await fixture?.close();
});
test('Parte 12: leitura sem sessão e mutação sem CSRF são negadas', async () => {
  expect((await app.inject(`/api/guilds/${manager.guildId}/settings`)).statusCode).toBe(401);
  const noCsrf = await app.inject({
    method: 'PATCH',
    url: `/api/guilds/${manager.guildId}/settings`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000' },
    payload: { settings: config, confirm: true },
  });
  expect(noCsrf.statusCode).toBe(403);
  const outsider = await app.inject({
    url: '/api/guilds/66666666666666666/settings',
    cookies: { session: secret },
  });
  expect(outsider.statusCode).toBe(403);
});
test('Parte 12: alteração autenticada gera auditoria e isola o servidor', async () => {
  const result = await app.inject({
    method: 'PATCH',
    url: `/api/guilds/${manager.guildId}/settings`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: { settings: { ...config, maxAttempts: 5 }, confirm: true },
  });
  expect(result.statusCode).toBe(200);
  expect((await fixture.db.guild.findUniqueOrThrow({ where: { id: manager.guildId } })).config).toMatchObject(
    { maxAttempts: 5 },
  );
  const logs = await app.inject({
    url: `/api/guilds/${manager.guildId}/audit-logs`,
    cookies: { session: secret },
  });
  expect(logs.statusCode).toBe(200);
  expect(logs.json().some((l: { action: string }) => l.action === 'guild.configured')).toBe(true);
  expect(logs.body).not.toContain('before');
  const create = await app.inject({
    method: 'POST',
    url: `/api/guilds/${manager.guildId}/challenges`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: draft(new Date()),
  });
  expect(create.statusCode).toBe(200);
  const list = await app.inject({
    url: `/api/guilds/${manager.guildId}/challenges`,
    cookies: { session: secret },
  });
  expect(list.body).not.toContain('solution');
  expect(list.body).not.toContain('answer');
});
test('Painel descobre servidores antes da configuração e mantém o filtro de permissões', async () => {
  const response = await app.inject({ url: '/api/guilds', cookies: { session: secret } });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual([
    { id: manager.guildId, name: 'Comunidade configurada', admin: true, owner: true, configured: true },
    { id: newGuild, name: 'Novo servidor no Discord', admin: true, owner: true, configured: false },
  ]);
  expect(await fixture.db.guild.findUnique({ where: { id: newGuild } })).toBeNull();
  const settings = await app.inject({
    url: `/api/guilds/${newGuild}/settings`,
    cookies: { session: secret },
  });
  expect(settings.statusCode).toBe(200);
  expect(settings.json()).toMatchObject({
    configured: false,
    base: { channelId: '' },
    channels: [{ id: config.channelId, name: 'desafios' }],
  });
  const analytics = await app.inject({
    url: `/api/guilds/${newGuild}/analytics`,
    cookies: { session: secret },
  });
  expect(analytics.statusCode).toBe(200);
  expect(analytics.json()).toMatchObject({
    members: 0,
    serverMembers: 42,
    challenges: 0,
    activeChallenges: 0,
    totalCoins: 0,
  });
  expect(analytics.json().activity).toHaveLength(7);
  expect(analytics.json().activity.every((day: { count: number }) => day.count === 0)).toBe(true);
  const configure = await app.inject({
    method: 'PATCH',
    url: `/api/guilds/${newGuild}/settings`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: { settings: config, confirm: true },
  });
  expect(configure.statusCode).toBe(200);
  const configured = await app.inject({ url: '/api/guilds', cookies: { session: secret } });
  expect(configured.json().find((g: { id: string }) => g.id === newGuild).configured).toBe(true);
});

test('Web cria sorteio no servidor autorizado, protege a mutação e permite consultar a publicação', async () => {
  const url = `/api/guilds/${manager.guildId}/events`;
  const id = randomUUID();
  const payload = {
    id,
    action: 'criar',
    confirm: true,
    data: {
      name: 'Sorteio Web',
      type: 'GIVEAWAY',
      category: 'Comunidade',
      channelId: config.channelId,
      roleId: panelRole,
      prize: 'Livro de TypeScript',
      winnerCount: 2,
      startsAt: new Date(Date.now() + 3600000).toISOString(),
      endsAt: new Date(Date.now() + 7200000).toISOString(),
    },
  };
  const cookies = { session: secret };
  const origin = 'http://localhost:3000';
  expect((await app.inject({ method: 'POST', url, cookies, payload, headers: { origin } })).statusCode).toBe(
    403,
  );
  const request = {
    method: 'POST' as const,
    url,
    cookies,
    headers: { origin, 'x-csrf-token': csrf },
    payload,
  };
  expect((await app.inject(request)).json()).toEqual({ id });
  expect((await app.inject(request)).json()).toEqual({ id });
  const events = await app.inject({ url, cookies });
  expect(events.json()).toMatchObject({
    channels: [{ id: config.channelId }],
    events: [{ id, type: 'GIVEAWAY', participants: 0, publication: null }],
  });
  expect(
    await fixture.db.outboxEvent.count({
      where: {
        guildId: manager.guildId,
        type: 'event.scheduled',
        payload: { path: ['eventId'], equals: id },
      },
    }),
  ).toBe(1);
});
test('Painel calcula métricas atuais sem depender do snapshot do worker', async () => {
  await fixture.db.account.create({ data: { guildId: manager.guildId, userId: manager.userId, coins: 73 } });
  await fixture.db.domainRecord.create({
    data: {
      guildId: manager.guildId,
      kind: 'analytics',
      key: 'overview',
      data: { members: 999, totalCoins: 999 },
    },
  });
  const response = await app.inject({
    url: `/api/guilds/${manager.guildId}/analytics`,
    cookies: { session: secret },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ members: 1, serverMembers: 42, totalCoins: 73, challenges: 1 });
  const outsider = await app.inject({
    url: '/api/guilds/66666666666666666/analytics',
    cookies: { session: secret },
  });
  expect(outsider.statusCode).toBe(403);
});

test('Cargo do painel é verificado novamente a cada requisição, sem dar privilégios administrativos', async () => {
  const cookie = 'panel-role-session';
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(cookie).digest('hex'),
      userId: member.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const request = { url: `/api/guilds/${manager.guildId}/analytics`, cookies: { session: cookie } };
  expect((await app.inject(request)).statusCode).toBe(403);
  const save = await app.inject({
    method: 'PUT',
    url: `/api/guilds/${manager.guildId}/access`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: { roleIds: [panelRole], confirm: true },
  });
  expect(save.statusCode).toBe(200);
  currentRoles = [panelRole];
  expect((await app.inject(request)).statusCode).toBe(200);
  expect((await app.inject({ ...request, url: `/api/guilds/${manager.guildId}/access` })).statusCode).toBe(
    403,
  );
  const promote = await app.inject({
    method: 'PATCH',
    url: `/api/guilds/${manager.guildId}/settings`,
    cookies: { session: cookie },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: { settings: config, confirm: true },
  });
  expect(promote.statusCode).toBe(403);
  currentRoles = [];
  expect((await app.inject(request)).statusCode).toBe(403);
  expect(
    (await app.inject({ url: `/api/guilds/${manager.guildId}/analytics`, cookies: { session: secret } }))
      .statusCode,
  ).toBe(200);
});

test('Configurações e identidade editadas no painel são persistidas e auditadas', async () => {
  for (const [module, settings] of [
    ['levels', { base: 150, roles: [] }],
    ['moderation', { enabled: true, words: ['spamteste'] }],
    ['logs', { enabled: true, channelId: config.channelId }],
  ] as const) {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/guilds/${manager.guildId}/settings`,
      cookies: { session: secret },
      headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
      payload: { module, settings, confirm: true },
    });
    expect(response.statusCode, response.body).toBe(200);
  }
  const settings = await app.inject({
    url: `/api/guilds/${manager.guildId}/settings`,
    cookies: { session: secret },
  });
  expect(
    settings.json().modules.find((item: { key: string }) => item.key === 'moderation').data,
  ).toMatchObject({ enabled: true, words: ['spamteste'] });
  const identity = await app.inject({
    method: 'PATCH',
    url: `/api/guilds/${manager.guildId}/bot-profile`,
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
    payload: { nickname: 'Dev atualizado', confirm: true },
  });
  expect(identity.statusCode, identity.body).toBe(200);
  expect(patchDiscord).toHaveBeenCalledWith(expect.any(String), { body: { nick: 'Dev atualizado' } });
  expect(await fixture.db.auditLog.count({ where: { action: 'bot.profile_updated' } })).toBe(1);
});

test('Sessão exige o mesmo navegador, expira por inatividade e protege a página inicial', async () => {
  expect((await app.inject('/')).statusCode).toBe(302);
  expect((await app.inject('/login')).body).toContain('Entrar com Discord');
  expect(
    (
      await app.inject({
        url: '/api/bootstrap',
        cookies: { session: secret },
        headers: { 'user-agent': 'outro navegador' },
      })
    ).statusCode,
  ).toBe(401);
  const old = 'idle-expired-session';
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(old).digest('hex'),
      userId: manager.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
      updatedAt: new Date(Date.now() - 16 * 60000),
    },
  });
  expect((await app.inject({ url: '/api/bootstrap', cookies: { session: old } })).statusCode).toBe(401);
  const utf8 = await app.inject({
    method: 'POST',
    url: '/auth/logout',
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': 'é'.repeat(csrf.length) },
  });
  expect(utf8.statusCode).toBe(403);
});

test('Site público tem apresentação e políticas, e não expõe APIs do painel pela porta pública', async () => {
  expect((await app.inject('/site')).body).toContain('scott.d3v');
  expect((await app.inject('/termos')).body).toContain('Termos de serviço');
  expect((await app.inject('/privacidade')).body).toContain('Seus direitos');
  expect((await app.inject('/site/session')).json()).toEqual({ authenticated: false });
  const publicToken = 'public-account-cannot-be-panel-session';
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(publicToken).digest('hex'),
      userId: `site:${manager.userId}`,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  expect((await app.inject({ url: '/api/bootstrap', cookies: { session: publicToken } })).statusCode).toBe(
    401,
  );
  process.env.PUBLIC_SITE_URL = 'https://127.0.0.1';
  try {
    const publicHome = await app.inject({ url: '/', headers: { host: '127.0.0.1' } });
    expect(publicHome.statusCode).toBe(200);
    expect(publicHome.body).toContain('Scott Studio');
    expect(
      (await app.inject({ url: '/api/guilds', headers: { host: '127.0.0.1' }, cookies: { session: secret } }))
        .statusCode,
    ).toBe(404);
  } finally {
    delete process.env.PUBLIC_SITE_URL;
  }
});

test('OAuth rejeita state errado, frontend não contém credenciais e sessão pode ser revogada', async () => {
  expect((await app.inject('/auth/callback?state=bad&code=bad')).statusCode).toBe(403);
  const html = await app.inject({ url: '/', cookies: { session: secret } });
  expect(html.statusCode).toBe(200);
  expect(html.body).toContain('TokenBypass');
  expect(html.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  const logout = await app.inject({
    method: 'POST',
    url: '/auth/logout',
    cookies: { session: secret },
    headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
  });
  expect(logout.statusCode).toBe(200);
  expect(logout.headers['set-cookie']).toContain('HttpOnly');
  expect(logout.headers['set-cookie']).toContain('Secure');
  expect((await app.inject({ url: '/api/guilds', cookies: { session: secret } })).statusCode).toBe(401);
});
