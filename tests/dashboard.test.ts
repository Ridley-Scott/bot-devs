import { beforeAll, afterAll, test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { testDatabase, manager, member, config, draft } from './database.js';
import { ChallengeService } from '../packages/core/src/service.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, app: ReturnType<typeof buildApi>;
const secret = 'a-test-session-cookie-never-used-in-production',
  csrf = 'test-csrf-token';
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
      guildId === manager.guildId ? { ...manager, userId } : { ...member, guildId, userId },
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
