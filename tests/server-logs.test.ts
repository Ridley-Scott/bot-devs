import { beforeAll, afterAll, beforeEach, test, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Events, AuditLogEvent, type Client } from 'discord.js';
import {
  Kernel,
  ServerLogs,
  DiscordGateway,
  CommunityRouter,
  redactLog,
  recordAudit,
  requireThat,
  ModerationService,
  type ServerLogEvent,
} from '@dev/core';
import { testDatabase, manager, member, config } from './database.js';
import { bindServerLogs } from '../apps/bot/src/server-logs.js';
import { deliverEvent } from '../apps/worker/src/events.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerServerLogs } from '../apps/api/src/server-logs.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, logs: ServerLogs;
const event: ServerLogEvent = {
  category: 'roles',
  event: 'role.update',
  title: 'Cargo atualizado',
  actorId: manager.userId,
  targetId: '88888888888888888',
  targetName: 'Desenvolvedor',
  source: 'discord-audit',
  level: 'info',
  changes: [{ field: 'Cor', before: '#000000', after: '#7edec7' }],
};
beforeAll(async () => {
  fixture = await testDatabase();
});
afterAll(async () => fixture?.close());
beforeEach(async () => {
  await fixture.db.domainRecord.deleteMany();
  await fixture.db.outboxEvent.deleteMany();
  logs = new ServerLogs(new Kernel(fixture.db));
});
test('logs são opt-in, isolados por servidor, filtráveis e restritos; delegação pode ser revogada', async () => {
  expect(await logs.capture(manager.guildId, event)).toBeNull();
  await expect(logs.configure(member, { enabled: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await logs.configure(manager, {
    enabled: true,
    categories: ['roles'],
    viewerRoleIds: ['99999999999999999'],
  });
  await logs.capture(manager.guildId, event);
  expect(await logs.capture(manager.guildId, { ...event, category: 'voice' })).toBeNull();
  await expect(logs.list(member)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  const delegated = { ...member, roles: ['99999999999999999'] };
  expect(await logs.list(delegated, { q: 'desenvolvedor' })).toMatchObject({ total: 1, total24h: 1 });
  expect((await logs.list(delegated, { category: 'voice' })).total).toBe(0);
  expect((await logs.list({ ...manager, guildId: '77777777777777777' })).total).toBe(0);
  await logs.configure(manager, { enabled: true });
  await expect(logs.list(delegated)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
test('dados sensíveis não entram na projeção; canais excluídos e destino de logs evitam loops', async () => {
  await logs.configure(manager, {
    enabled: true,
    channelId: config.channelId,
    excludedChannelIds: ['77777777777777777'],
  });
  await logs.capture(manager.guildId, { ...event, channelId: config.channelId });
  await logs.capture(manager.guildId, { ...event, channelId: '77777777777777777' });
  expect((await logs.list(manager)).total).toBe(1); // configuração inicial auditada
  await fixture.db.$transaction((tx) =>
    recordAudit(tx, {
      guildId: manager.guildId,
      actorId: manager.userId,
      action: 'settings.updated',
      targetId: 'integration',
      before: { secret: 'old-secret' },
      after: { secret: 'new-secret', title: 'Projeto' },
      result: 'SUCCESS',
    }),
  );
  const result = await logs.list(manager);
  expect(JSON.stringify(result)).not.toContain('new-secret');
  expect(JSON.stringify(result)).not.toContain('old-secret');
  expect(JSON.stringify(result)).toContain('[valor protegido]');
  expect(
    redactLog('token=private-value dckr_pat_example https://discord.com/api/webhooks/1/private'),
  ).not.toContain('private-value');
  await expect(
    logs.capture(manager.guildId, { ...event, body: 'private' } as ServerLogEvent),
  ).rejects.toThrow();
});
test('eventos nativos são idempotentes e entrega detalhada não publica menções; falha de permissão não apaga histórico', async () => {
  await logs.configure(manager, { enabled: true, channelId: config.channelId, categories: ['roles'] });
  await logs.capture(manager.guildId, event, 'native-1');
  await logs.capture(manager.guildId, event, 'native-1');
  const queued = await fixture.db.outboxEvent.findMany({ where: { type: 'serverlog.recorded' } });
  expect(queued).toHaveLength(1);
  const send = vi.fn(async () => {});
  await deliverEvent(fixture.db, { send }, queued[0]!.id);
  expect(send.mock.calls[0]![3]).toMatchObject({ title: 'Cargo atualizado', color: 0x7edec7 });
  await deliverEvent(fixture.db, { send }, queued[0]!.id);
  expect(send).toHaveBeenCalledTimes(1);
  await logs.capture(manager.guildId, event, 'native-2');
  const second = await fixture.db.outboxEvent.findFirstOrThrow({
    where: { type: 'serverlog.recorded', deliveredAt: null },
  });
  await deliverEvent(fixture.db, { send: vi.fn().mockRejectedValue({ status: 403 }) }, second.id);
  expect((await logs.list(manager)).total).toBe(2);
  expect(
    (await fixture.db.outboxEvent.findUniqueOrThrow({ where: { id: second.id } })).deliveredAt,
  ).not.toBeNull();
});
test('listeners registram calls, exclusão parcial e comandos sem texto, argumentos ou autor inventado', async () => {
  await logs.configure(manager, { enabled: true, categories: ['voice', 'messages', 'commands'] });
  const client = new EventEmitter() as unknown as Client;
  Object.assign(client, { user: { id: '99999999999999999' } });
  const gateway = new DiscordGateway('test', fixture.db);
  bindServerLogs(client, new CommunityRouter(logs.kernel, gateway));
  const guild = { id: manager.guildId };
  client.emit(
    Events.VoiceStateUpdate,
    { guild, id: member.userId, channelId: null },
    { guild, id: member.userId, channelId: config.channelId, member: { user: { tag: 'Scott', bot: false } } },
  );
  client.emit(Events.MessageDelete, {
    guildId: manager.guildId,
    id: '88888888888888888',
    channelId: config.channelId,
    content: 'secret body',
    attachments: new Map(),
    partial: true,
  });
  client.emit(Events.InteractionCreate, {
    isChatInputCommand: () => true,
    guildId: manager.guildId,
    commandName: 'jailbreak',
    user: { id: member.userId, tag: 'Scott' },
    channelId: config.channelId,
    options: { secret: 'do-not-store' },
  });
  await vi.waitFor(async () => expect((await logs.list(manager)).total).toBe(3), { timeout: 5000 });
  const data = (await logs.list(manager)).items;
  expect(JSON.stringify(data)).not.toContain('secret body');
  expect(JSON.stringify(data)).not.toContain('do-not-store');
  expect(data.find((r) => (r.data as ServerLogEvent).event === 'message.delete')?.userId).toBeNull();
});
test('API protege consultas e configuração com autoridade do servidor; valida filtro e não aceita eventos arbitrários', async () => {
  await logs.configure(manager, { enabled: true });
  let current = member;
  const gateway = new DiscordGateway('test', fixture.db);
  gateway.dashboardChannels = async () => [];
  gateway.dashboardRoles = async () => [];
  const app = buildApi(async () => {});
  registerServerLogs(app, new CommunityRouter(logs.kernel, gateway), async (_req, mutation) => {
    if (mutation) requireThat(current.admin, 'FORBIDDEN', 'Acesso negado.');
    return current;
  });
  try {
    const base = `/api/guilds/${manager.guildId}/server-logs`;
    expect((await app.inject(base)).statusCode).toBe(403);
    current = manager;
    expect((await app.inject(base)).statusCode).toBe(200);
    expect((await app.inject(base + '?category=invalid')).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: base, payload: event })).statusCode).toBe(404);
    current = member;
    expect(
      (await app.inject({ method: 'PATCH', url: base + '/settings', payload: { enabled: false } }))
        .statusCode,
    ).toBe(403);
  } finally {
    await app.close();
  }
});

test('auditoria nativa registra responsável e cargos alterados sem duplicar o mesmo evento', async () => {
  await logs.configure(manager, { enabled: true, categories: ['roles'] });
  const client = new EventEmitter() as unknown as Client;
  Object.assign(client, { user: { id: '99999999999999999' } });
  bindServerLogs(client, new CommunityRouter(logs.kernel, new DiscordGateway('test', fixture.db)));
  const guild = {
    id: manager.guildId,
    members: {
      me: { permissions: { has: () => true } },
      cache: new Map([[member.userId, { user: { tag: 'Dev' } }]]),
    },
    roles: { cache: new Map() },
    channels: { cache: new Map() },
  };
  const entry = {
    id: '88888888888888888',
    action: AuditLogEvent.MemberRoleUpdate,
    executorId: manager.userId,
    executor: { tag: 'Scott', bot: false },
    targetId: member.userId,
    changes: [{ key: '$add', new: [{ id: '77777777777777777', name: 'Colaborador' }] }],
  };
  client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
  client.emit(Events.GuildAuditLogEntryCreate, entry, guild);
  await vi.waitFor(async () => expect((await logs.list(manager)).total).toBe(1), { timeout: 5000 });
  expect((await logs.list(manager)).items[0]?.data).toMatchObject({
    actorId: manager.userId,
    targetName: 'Dev',
    source: 'discord-audit',
    changes: [{ field: '$add', after: 'Colaborador (77777777777777777)' }],
  });
});
test('moderação distingue solicitação, falha e execução confirmada sem expor motivo privado', async () => {
  await logs.configure(manager, { enabled: true, categories: ['moderation'] });
  const perform = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue(undefined);
  const service = new ModerationService(logs.kernel, { prepare: async (_a, action) => action, perform });
  const id = randomUUID();
  await service.request(
    manager,
    'ban',
    { userId: member.userId, reason: 'Motivo privado da equipe', confirm: true },
    id,
  );
  await expect(service.process(manager.guildId, id)).rejects.toThrow('offline');
  await service.process(manager.guildId, id);
  const result = await logs.list(manager);
  expect(result.items.map((r) => (r.data as ServerLogEvent).event)).toEqual(
    expect.arrayContaining(['moderation_case.updated', 'moderation.failed', 'moderation.applied']),
  );
  expect(JSON.stringify(result)).not.toContain('Motivo privado da equipe');
});
