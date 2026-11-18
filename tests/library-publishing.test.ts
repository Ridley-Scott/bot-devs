import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import sharp from 'sharp';
import { PermissionFlagsBits as P, Routes } from 'discord.js';
import {
  TextLibrary,
  LibraryPublisher,
  DiscordGateway,
  Kernel,
  CommunityRouter,
  libraryGuidance,
  isLibraryQuestion,
  prepareLibraryPhotos,
  downloadLibraryPhoto,
  downloadLibraryText,
} from '@dev/core';
import { testDatabase, manager, member, other, config } from './database.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
import { communityEvent, closeExhaustedLibraryEvent } from '../apps/worker/src/community.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>,
  library: TextLibrary,
  publisher: LibraryPublisher,
  gateway: DiscordGateway,
  now: Date,
  png: Buffer;
const send = vi.fn(),
  patch = vi.fn(),
  canView = vi.fn();
const draft = {
  title: 'Guia da comunidade',
  body: '# Guia\n\nTexto completo com acentos 💡\n'.repeat(200),
  format: 'md',
  category: 'guide',
};
beforeAll(async () => {
  fixture = await testDatabase();
  png = await sharp({ create: { width: 24, height: 24, channels: 4, background: '#45958a' } })
    .png()
    .toBuffer();
});
afterAll(async () => {
  await fixture?.close();
});
beforeEach(async () => {
  await fixture.db.domainRecord.deleteMany();
  await fixture.db.outboxEvent.deleteMany();
  now = new Date('2027-01-01T12:00:00Z');
  gateway = new DiscordGateway('test', fixture.db);
  gateway.assertChannel = vi.fn(async () => ({}) as never);
  gateway.canView = canView.mockReset().mockResolvedValue(true);
  gateway.actor = async (guildId, userId) => ({
    ...member,
    guildId,
    userId,
    ...(userId === manager.userId ? { admin: true, manager: true } : {}),
  });
  gateway.rest.post = send.mockReset().mockResolvedValue({ id: '99999999999999999' }) as never;
  gateway.rest.patch = patch.mockReset().mockResolvedValue({ id: '99999999999999999' }) as never;
  library = new TextLibrary(new Kernel(fixture.db, () => now), gateway);
  publisher = new LibraryPublisher(library, gateway);
  await library.configure(manager, { channelId: config.channelId, enabled: true });
});
test('MD completo e fotos são publicados juntos, sem paginação ou pings; envio repetido não duplica', async () => {
  const post = await library.publish(member, draft, randomUUID(), undefined, [
    { name: 'Minha foto.png', data: png.toString('base64') },
  ]);
  await publisher.request(member, post.key);
  await publisher.request(member, post.key);
  expect(await fixture.db.outboxEvent.count({ where: { type: 'library.publish_requested' } })).toBe(1);
  await publisher.deliver(member.guildId, post.key);
  await publisher.deliver(member.guildId, post.key);
  expect(send).toHaveBeenCalledTimes(1);
  const payload = send.mock.calls[0]![1];
  expect(payload.files[0].name).toMatch(/\.md$/);
  expect(payload.files[0].data.toString('utf8')).toBe(draft.body);
  expect(payload.body.embeds[0].image.url).toBe('attachment://foto-1.webp');
  expect(payload.files[1].contentType).toBe('image/webp');
  expect(payload.body.embeds[0].description.length).toBeLessThanOrEqual(3000);
  expect(payload.body.allowed_mentions).toEqual({ parse: [] });
  const status = await publisher.status(member, post.key);
  expect(status).toMatchObject({ status: 'SENT', revision: 1 });
  expect(status).not.toHaveProperty('token');
  const listing = await library.list(member);
  expect(listing.items[0]?.delivery).not.toHaveProperty('token');
  expect(listing.items[0]?.data).not.toHaveProperty('body');
});
test('falha de permissão pode ser retomada; edição atualiza a mesma mensagem', async () => {
  const post = await library.publish(member, draft, randomUUID());
  await publisher.request(member, post.key);
  send.mockRejectedValueOnce(Object.assign(Error('denied'), { code: 50013 }));
  await expect(publisher.deliver(member.guildId, post.key)).rejects.toThrow();
  expect(await publisher.status(member, post.key)).toMatchObject({ status: 'FAILED', error: '50013' });
  await publisher.request(member, post.key);
  expect(await fixture.db.outboxEvent.count({ where: { type: 'library.publish_requested' } })).toBe(2);
  await publisher.deliver(member.guildId, post.key);
  await library.edit(member, post.key, { ...draft, body: '# Nova revisão' });
  await publisher.request(member, post.key);
  await publisher.deliver(member.guildId, post.key);
  expect(patch).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(patch.mock.calls[0]![1].files[0].data.toString()).toBe('# Nova revisão');
  expect(await publisher.status(member, post.key)).toMatchObject({
    status: 'SENT',
    revision: 2,
    messageId: '99999999999999999',
  });
});
test('lease protege processos concorrentes e preserva revisão solicitada durante um envio', async () => {
  const post = await library.publish(member, draft, randomUUID());
  await publisher.request(member, post.key);
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  send.mockImplementationOnce(async () => {
    entered();
    await gate;
    return { id: '99999999999999999' };
  });
  const first = publisher.deliver(member.guildId, post.key);
  await started;
  await expect(publisher.deliver(member.guildId, post.key)).rejects.toMatchObject({ code: 'DELIVERY_BUSY' });
  await library.edit(member, post.key, { ...draft, body: 'Revisão durante o envio' });
  await publisher.request(member, post.key);
  release();
  await first;
  expect(await publisher.status(member, post.key)).toMatchObject({ status: 'QUEUED', revision: 2 });
  await publisher.deliver(member.guildId, post.key);
  expect(send).toHaveBeenCalledTimes(1);
  expect(patch).toHaveBeenCalledTimes(1);
  expect(await publisher.status(member, post.key)).toMatchObject({ status: 'SENT', revision: 2 });
});
test('outro autor não publica, arquivados não são enviados e fotos seguem isolamento do servidor', async () => {
  const post = await library.publish(member, draft, randomUUID(), undefined, [
    { name: 'foto.png', data: png.toString('base64') },
  ]);
  await expect(publisher.request(other, post.key)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(library.image({ ...member, guildId: '66666666666666666' }, post.key, 0)).rejects.toThrow();
  expect((await library.image(member, post.key, 0)).mime).toBe('image/webp');
  await publisher.request(member, post.key);
  await library.archive(member, post.key);
  await expect(publisher.deliver(member.guildId, post.key)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
test('fotos são decodificadas, otimizadas e recusam SVG, HTML e arquivos disfarçados', async () => {
  const processed = await prepareLibraryPhotos([
    { name: 'foto com espaços.png', data: png.toString('base64') },
  ]);
  expect(processed[0]?.mime).toBe('image/webp');
  expect((await sharp(Buffer.from(processed[0]!.data, 'base64')).metadata()).format).toBe('webp');
  await expect(
    prepareLibraryPhotos([{ name: 'foto.svg', data: Buffer.from('<svg/>').toString('base64') }]),
  ).rejects.toThrow();
  await expect(
    prepareLibraryPhotos([
      { name: 'foto.png', data: Buffer.from('<script>alert(1)</script>').toString('base64') },
    ]),
  ).rejects.toThrow();
  await expect(
    prepareLibraryPhotos(Array(3).fill({ name: 'foto.png', data: png.toString('base64') })),
  ).rejects.toThrow();
  const fetcher = vi.fn();
  await expect(downloadLibraryPhoto('https://localhost/attachments/a/foto.png', fetcher)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    await downloadLibraryText(
      'https://cdn.discordapp.com/attachments/1/2/guia.md',
      (async () => new Response('# Conteúdo completo')) as typeof fetch,
    ),
  ).toBe('# Conteúdo completo');
});
test('perda do cargo entre a solicitação e o envio interrompe a publicação', async () => {
  const role = '88888888888888888';
  await library.configure(manager, { channelId: config.channelId, publisherRoleIds: [role] });
  const authorized = { ...member, roles: [role] };
  const post = await library.publish(authorized, draft, randomUUID());
  await publisher.request(authorized, post.key);
  await expect(publisher.deliver(member.guildId, post.key)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(send).not.toHaveBeenCalled();
});
test('worker consome erros permanentes, mantém retentativa para rede e libera somente eventos esgotados da biblioteca', async () => {
  const post = await library.publish(member, draft, randomUUID());
  await publisher.request(member, post.key);
  const event = await fixture.db.outboxEvent.findFirstOrThrow({
    where: { type: 'library.publish_requested' },
  });
  const router = new CommunityRouter(library.kernel, gateway);
  send.mockRejectedValueOnce(Object.assign(Error('no permission'), { status: 403, code: 50013 }));
  await expect(communityEvent(router, event.id)).resolves.toBeUndefined();
  expect(await publisher.status(member, post.key)).toMatchObject({ status: 'FAILED' });
  await publisher.request(member, post.key);
  send.mockRejectedValueOnce(Object.assign(Error('offline'), { code: 'ECONNRESET' }));
  await expect(communityEvent(router, event.id)).rejects.toThrow('offline');
  await library.kernel.run(manager, (ctx) => ctx.emit('test.unrelated', {}, randomUUID()));
  const unrelated = await fixture.db.outboxEvent.findFirstOrThrow({ where: { type: 'test.unrelated' } });
  await closeExhaustedLibraryEvent(router, event.id);
  await closeExhaustedLibraryEvent(router, unrelated.id);
  expect(
    (await fixture.db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).deliveredAt,
  ).not.toBeNull();
  expect(
    (await fixture.db.outboxEvent.findUniqueOrThrow({ where: { id: unrelated.id } })).deliveredAt,
  ).toBeNull();
});
test('perguntas naturais e erros comuns são reconhecidos sem responder a todo texto que mencione jailbreak', () => {
  for (const s of [
    'onde tem jailbreak?',
    'kd o jailbreak',
    'cadê os jailbreak?',
    'onde encontro jailbrek',
    'ontem tem jailbrek',
    'qual canal de jailbreak?',
  ])
    expect(isLibraryQuestion(s), s).toBe(true);
  for (const s of [
    'Ontem usei o jailbreak',
    'não quero jailbreak',
    '/jailbreak buscar',
    '```onde tem jailbreak?```',
    'bom dia',
    'x'.repeat(801) + 'jailbreak?',
  ])
    expect(isLibraryQuestion(s), s).toBe(false);
});
test('resposta automática respeita canal privado, intervalo, escopo e opção de desativar', async () => {
  canView.mockResolvedValue(false);
  expect(await libraryGuidance(library, member, '77777777777777777')).toBeNull();
  canView.mockResolvedValue(true);
  expect(await libraryGuidance(library, member, '77777777777777777')).toMatchObject({
    channelId: config.channelId,
  });
  expect(await libraryGuidance(library, other, '77777777777777777')).toBeNull();
  expect(await libraryGuidance(library, member, '88888888888888888')).toBeNull();
  now = new Date(now.getTime() + 91000);
  expect(await libraryGuidance(library, member, '77777777777777777')).not.toBeNull();
  await library.configure(manager, { channelId: config.channelId, helperEnabled: false });
  expect(await libraryGuidance(library, other, '88888888888888888')).toBeNull();
  await library.configure(manager, { channelId: config.channelId, helperChannelIds: ['77777777777777777'] });
  expect(await libraryGuidance(library, other, '88888888888888888')).toBeNull();
  expect(await libraryGuidance(library, other, config.channelId)).toBeNull();
});
test('API de publicação e fotos exige sessão/CSRF e aceita MD com foto por upload', async () => {
  const app = buildApi(async () => {}),
    secret = 'publishing-session',
    csrf = `publishing.${createHash('sha256').update('lightMyRequest').digest('hex')}`;
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(secret).digest('hex'),
      userId: manager.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  gateway.memberIdentity = async () => ({ username: 'scott', displayName: 'Scott' });
  await registerDashboard(
    app,
    fixture.db,
    { actor: async (guildId, userId) => ({ ...manager, guildId, userId, owner: true }) },
    new CommunityRouter(library.kernel, gateway),
  );
  try {
    const base = `/api/guilds/${manager.guildId}/library`,
      headers = { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
      cookies = { session: secret };
    const result = await app.inject({
      method: 'POST',
      url: base,
      headers,
      cookies,
      payload: {
        requestId: randomUUID(),
        draft,
        images: [{ name: 'foto teste.png', data: png.toString('base64') }],
        publishToDiscord: true,
      },
    });
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().delivery.status).toBe('SENT');
    const key = result.json().key;
    expect((await app.inject(`${base}/${key}/images/0`)).statusCode).toBe(401);
    const photo = await app.inject({ url: `${base}/${key}/images/0`, cookies });
    expect(photo.headers['content-type']).toContain('image/webp');
    expect(photo.headers['x-content-type-options']).toBe('nosniff');
    expect(
      (await app.inject({ method: 'POST', url: `${base}/${key}/publish`, cookies, payload: {} })).statusCode,
    ).toBe(403);
  } finally {
    await app.close();
  }
});

test('canal escolhido no editor funciona sem padrão e é revalidado antes do envio', async () => {
  await library.configure(manager, {});
  gateway.canSend = vi.fn(async () => true);
  const post = await library.publish(
    member,
    {
      title: 'Ferramenta local',
      body: 'Aplicativo da comunidade',
      category: 'app',
      project: 'Studio',
      version: '1.2',
      platform: 'windows',
      url: 'https://example.com/app',
      attachFile: false,
      discordStyle: 'full',
    },
    randomUUID(),
  );
  await publisher.request(member, post.key, config.channelId);
  await publisher.deliver(member.guildId, post.key);
  expect(send.mock.calls[0]![1].files).toEqual([]);
  expect(send.mock.calls[0]![1].body.embeds[0].fields).toContainEqual({
    name: 'Versão',
    value: '1.2',
    inline: true,
  });
  expect(send.mock.calls[0]![1].body.components[0].components[0].url).toBe('https://example.com/app');
  expect((await library.list(member, { q: 'Studio' })).total).toBe(1);
  const next = await library.publish(member, { ...draft, category: 'release' }, randomUUID());
  await publisher.request(member, next.key, config.channelId);
  gateway.canSend = vi.fn(async () => false);
  await expect(publisher.deliver(member.guildId, next.key)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(send).toHaveBeenCalledTimes(1);
});
test('padrões por categoria delegam publicação e republicação em outro canal preserva e reutiliza mensagens anteriores', async () => {
  const channel = '77777777777777777';
  gateway.canSend = vi.fn(async () => false);
  await library.configure(manager, { categoryChannels: { release: channel } });
  const post = await library.publish(member, { ...draft, category: 'release' }, randomUUID());
  await publisher.request(member, post.key);
  await publisher.deliver(member.guildId, post.key);
  expect(send.mock.calls[0]![0]).toContain(channel);
  await expect(publisher.request(member, post.key, config.channelId)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  gateway.canSend = vi.fn(async () => true);
  await publisher.request(member, post.key, config.channelId);
  await publisher.deliver(member.guildId, post.key);
  expect(send).toHaveBeenCalledTimes(2);
  expect(patch).not.toHaveBeenCalled();
  await publisher.request(member, post.key, channel);
  await publisher.deliver(member.guildId, post.key);
  expect(send).toHaveBeenCalledTimes(2);
  expect(patch).toHaveBeenCalledTimes(1);
  expect(await fixture.db.domainRecord.count({ where: { kind: 'library_destination' } })).toBe(2);
});
test('texto longo mantém arquivo mesmo com opção desligada; metadados rejeitam URLs perigosas', async () => {
  const post = await library.publish(
    member,
    { ...draft, attachFile: false, category: 'tutorial' },
    randomUUID(),
  );
  await publisher.request(member, post.key);
  await publisher.deliver(member.guildId, post.key);
  expect(send.mock.calls[0]![1].files[0].data.toString()).toBe(draft.body);
  for (const url of ['javascript:alert(1)', 'http://example.com', 'https://user:secret@example.com'])
    await expect(library.publish(member, { ...draft, url }, randomUUID())).rejects.toThrow();
  for (const category of ['app', 'release', 'tutorial', 'resource', 'announcement'])
    expect(
      (await library.publish(member, { ...draft, title: 'Categoria ' + category, category }, randomUUID()))
        .data,
    ).toMatchObject({ category });
});

test('lista de destinos omite canais privados e envio avulso considera sobrescritas do membro', async () => {
  const base = P.ViewChannel | P.SendMessages;
  gateway.context = vi.fn(async () => ({ permissions: base, member: { roles: [] } }) as never);
  const channels = [
    {
      id: config.channelId,
      type: 0,
      name: 'projetos',
      guild_id: member.guildId,
      permission_overwrites: [{ id: member.userId, type: 1, allow: '0', deny: String(P.SendMessages) }],
    },
    {
      id: '77777777777777777',
      type: 0,
      name: 'privado',
      guild_id: member.guildId,
      permission_overwrites: [{ id: member.guildId, type: 0, allow: '0', deny: String(P.ViewChannel) }],
    },
  ];
  gateway.rest.get = vi.fn(async (route) =>
    route === Routes.guildChannels(member.guildId) ? channels : channels[0],
  ) as never;
  expect(await gateway.publicationChannels(member)).toEqual([
    { id: config.channelId, name: 'projetos', type: 0 },
  ]);
  expect(await gateway.canSend(member, config.channelId)).toBe(false);
  channels[0]!.permission_overwrites = [];
  expect(await gateway.canSend(member, config.channelId)).toBe(true);
  channels[0]!.guild_id = '99999999999999999';
  expect(await gateway.canSend(member, config.channelId)).toBe(false);
});

test('cartão compacto não publica corpo importado no chat; chamada curta e arquivo completo ficam separados', async () => {
  const post = await library.publish(
    member,
    { ...draft, summary: 'Jailbreak para Claude. Baixe o arquivo completo.', attachFile: false },
    randomUUID(),
  );
  await publisher.request(member, post.key);
  await publisher.deliver(member.guildId, post.key);
  const request = send.mock.calls[0]![1];
  expect(request.body.embeds[0].description).toBe('Jailbreak para Claude. Baixe o arquivo completo.');
  expect(request.body.embeds[0].description).not.toContain(draft.body.slice(0, 100));
  expect(request.files[0].data.toString()).toBe(draft.body);
});
