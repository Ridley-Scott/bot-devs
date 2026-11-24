import { test, expect } from 'vitest';
import { testDatabase, manager, member, config } from './database.js';
import { deliverEvent } from '../apps/worker/src/events.js';
import {
  ChallengeService,
  Kernel,
  AdministrationService,
  decodeImage,
  type DiscordGateway,
} from '../packages/core/src/index.js';
test('Comunicação exige staff, respeita retry e não registra arquivos na auditoria', async () => {
  const fixture = await testDatabase();
  try {
    await new ChallengeService(fixture.db).configure(manager, config, true);
    let sent = 0;
    const gateway = {
      assertChannel: async () => {},
      rest: {
        post: async (_route: string, options: unknown) => {
          sent++;
          expect(options).toMatchObject({
            body: {
              allowed_mentions: { parse: [] },
              embeds: [{ image: { url: 'attachment://banner.png' } }],
              components: [{ components: [{ style: 5, url: 'https://example.com/novidades' }] }],
            },
          });
          return { id: '77777777777777777' };
        },
      },
    } as unknown as DiscordGateway;
    const service = new AdministrationService(new Kernel(fixture.db), gateway),
      data = {
        channelId: config.channelId,
        content: 'Mensagem pública',
        embed: { title: 'Olá', color: '#123456' },
        images: [
          {
            name: 'banner.png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8X8AAAAASUVORK5CYII=',
          },
        ],
        inlineImage: true,
        button: { label: 'Novidades', url: 'https://example.com/novidades' },
        confirm: true,
      };
    await expect(service.send(member, data, 'request-one')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const first = await service.send(manager, data, 'request-one'),
      second = await service.send(manager, data, 'request-one');
    expect(first).toEqual(second);
    expect(sent).toBe(1);
    await expect(service.profile(manager, { username: 'Novo nome', confirm: true })).rejects.toMatchObject({
      code: 'BOT_OWNER_REQUIRED',
    });
    expect(await fixture.db.auditLog.count({ where: { action: 'communication.sent' } })).toBe(1);
  } finally {
    await fixture.close();
  }
});
test('Logs Discord saem da auditoria com retry seguro e sem conteúdo sensível', async () => {
  const fixture = await testDatabase();
  try {
    await new ChallengeService(fixture.db).configure(manager, config, true);
    const kernel = new Kernel(fixture.db);
    await kernel.run(manager, (ctx) =>
      ctx.put('settings', 'logs', { enabled: true, channelId: config.channelId }),
    );
    await kernel.run(manager, (ctx) =>
      ctx.audit(
        'bot.profile_updated',
        manager.guildId,
        { secret: 'nao-publicar' },
        { token: 'nao-publicar' },
      ),
    );
    const audit = await fixture.db.auditLog.findFirstOrThrow({ where: { action: 'bot.profile_updated' } });
    const event = await fixture.db.outboxEvent.findUniqueOrThrow({
      where: { idempotencyKey: `audit:${audit.id}` },
    });
    let sent = 0;
    const port = {
      send: async (...args: unknown[]) => {
        sent++;
        expect(JSON.stringify(args)).not.toContain('nao-publicar');
        expect(JSON.stringify(args)).toContain('Registro de atividade');
      },
    };
    await deliverEvent(fixture.db, port, event.id);
    await deliverEvent(fixture.db, port, event.id);
    expect(sent).toBe(1);
    expect(await fixture.db.auditLog.count({ where: { id: audit.id } })).toBe(1);
    await fixture.db.domainRecord.create({
      data: {
        guildId: manager.guildId,
        kind: 'settings',
        key: 'moderation',
        data: { logChannelId: config.channelId },
      },
    });
    const incident = await fixture.db.outboxEvent.create({
      data: {
        guildId: manager.guildId,
        actorId: manager.userId,
        type: 'automod.detected',
        idempotencyKey: 'test-automod-log',
        payload: { userId: member.userId, channelId: '77777777777777777', reasons: ['word'] },
      },
    });
    let destination = '';
    await deliverEvent(
      fixture.db,
      {
        send: async (channelId, _content, _id, embed) => {
          destination = channelId;
          expect(embed?.title).toContain('Mensagem removida');
        },
      },
      incident.id,
    );
    expect(destination).toBe(config.channelId);
  } finally {
    await fixture.close();
  }
});

test('Upload rejeita arquivo executável e reconhece imagem PNG', () => {
  expect(() =>
    decodeImage({ name: 'foto.png', data: Buffer.from('<script>alert(1)</script>').toString('base64') }),
  ).toThrow();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1cAAAAASUVORK5CYII=',
    'base64',
  );
  expect(decodeImage({ name: 'foto.png', data: png.toString('base64') }).mime).toBe('image/png');
});
