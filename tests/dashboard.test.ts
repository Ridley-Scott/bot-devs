import { beforeAll, afterAll, test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { testDatabase, manager, member, config, draft } from './database.js';
import { ChallengeService } from '../packages/core/src/service.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, app: ReturnType<typeof buildApi>;
const secret = 'a-test-session-cookie-never-used-in-production',
  csrf = 'test-csrf-token';
const newGuild = '77777777777777777';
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
  await registerDashboard(app, fixture.db, {
    actor: async (guildId, userId) =>
      [manager.guildId, newGuild].includes(guildId)
        ? { ...manager, guildId, userId }
        : { ...member, guildId, userId },
    dashboardGuilds: async () => [
      { id: manager.guildId, name: 'Comunidade configurada' },
      { id: newGuild, name: 'Novo servidor no Discord' },
      { id: '66666666666666666', name: 'Servidor sem permissão' },
    ],
    dashboardGuild: async () => ({ name: 'Comunidade', memberCount: 42 }),
    dashboardChannels: async () => [{ id: config.channelId, name: 'desafios' }],
  });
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
    { id: manager.guildId, name: 'Comunidade configurada', admin: true, configured: true },
    { id: newGuild, name: 'Novo servidor no Discord', admin: true, configured: false },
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

test('OAuth rejeita state errado, frontend não contém credenciais e sessão pode ser revogada', async () => {
  expect((await app.inject('/auth/callback?state=bad&code=bad')).statusCode).toBe(403);
  const html = await app.inject('/');
  expect(html.statusCode).toBe(200);
  expect(html.body).toContain('Dev Community');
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
