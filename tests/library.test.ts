import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import {
  TextLibrary,
  Kernel,
  decodeLibraryText,
  downloadLibraryText,
  CommunityRouter,
  DiscordGateway,
} from '@dev/core';
import { testDatabase, manager, member, other, config } from './database.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
import { libraryCommand, captureLibrary } from '../apps/bot/src/library.js';
import type { Message } from 'discord.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, lib: TextLibrary;
const text = 'Texto completo com acentos e emoji 💡\n'.repeat(4000);
const draft = { title: 'Biblioteca de testes', body: text, tags: ['typescript'], category: 'snippet' };
beforeAll(async () => {
  fixture = await testDatabase();
  lib = new TextLibrary(new Kernel(fixture.db));
});
afterAll(async () => {
  await fixture?.close();
});

test('preserva texto grande completo, registra metadados sem duplicar corpo na auditoria', async () => {
  const post = await lib.publish(member, draft, randomUUID());
  expect((await lib.read(member, post.key)).data.body).toBe(text);
  const list = await lib.list(member, { q: 'TYPESCRIPT' });
  expect(list.items.some((p) => p.key === post.key)).toBe(true);
  expect(list.items.find((p) => p.key === post.key)?.data).not.toHaveProperty('body');
  const logs = await fixture.db.auditLog.findMany({ where: { targetId: post.key } });
  expect(JSON.stringify(logs)).not.toContain(text.slice(0, 100));
  expect(JSON.stringify(logs)).toContain('library.published');
});
test('publicação é idempotente por autor, captura é idempotente por mensagem', async () => {
  const requestId = randomUUID();
  const a = await lib.publish(member, draft, requestId),
    b = await lib.publish(member, draft, requestId);
  expect(a.key).toBe(b.key);
  await expect(lib.publish(member, { ...draft, body: 'Outro texto' }, requestId)).rejects.toThrow();
  await lib.configure(manager, { enabled: true, channelId: config.channelId });
  const source = { channelId: config.channelId, messageId: '77777777777777777' };
  const first = await lib.publish(member, draft, requestId, source);
  expect((await lib.publish(member, draft, requestId, source)).key).toBe(first.key);
  await expect(
    lib.publish(member, draft, requestId, { ...source, channelId: '88888888888888888' }),
  ).rejects.toThrow();
});
test('somente autor ou moderador edita/arquiva, isolamento de servidor e salvos por usuário', async () => {
  const post = await lib.publish(member, draft, randomUUID());
  await expect(lib.edit(other, post.key, draft)).rejects.toThrow();
  await expect(lib.archive(other, post.key)).rejects.toThrow();
  await expect(lib.read({ ...member, guildId: '66666666666666666' }, post.key)).rejects.toThrow();
  expect(await lib.save(member, post.key)).toEqual({ saved: true });
  expect((await lib.list(member, { saved: true })).items.map((p) => p.key)).toContain(post.key);
  expect((await lib.list(other, { saved: true })).items).toHaveLength(0);
  expect(await lib.save(member, post.key)).toEqual({ saved: false });
  await lib.edit(member, post.key, { ...draft, body: 'Revisão atualizada' });
  expect((await lib.read(member, post.key)).data.revision).toBe(2);
  await lib.archive(manager, post.key);
  await expect(lib.read(member, post.key)).rejects.toThrow();
  expect(
    await fixture.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: member.guildId, kind: 'jailbreak_post', key: post.key } },
    }),
  ).not.toBeNull();
});
test('configuração restrita e cargos de publicação/moderação são aplicados', async () => {
  const role = '99999999999999999';
  await expect(lib.configure(member, {})).rejects.toThrow();
  await expect(lib.configure(manager, { enabled: true })).rejects.toThrow();
  await lib.configure(manager, { publisherRoleIds: [role], moderatorRoleIds: [role] });
  await expect(lib.publish(other, draft, randomUUID())).rejects.toThrow();
  const authorized = { ...member, roles: [role] };
  const p = await lib.publish(authorized, draft, randomUUID());
  await lib.edit({ ...other, roles: [role] }, p.key, { ...draft, body: 'Moderado' });
  await lib.configure(manager, {});
});
test('TXT rejeita binários, arquivo vazio, codificação inválida e excedentes sem truncar', () => {
  expect(decodeLibraryText(Buffer.from('Olá 💡'))).toBe('Olá 💡');
  expect(decodeLibraryText(Buffer.concat([Buffer.from([255, 254]), Buffer.from('Olá', 'utf16le')]))).toBe(
    'Olá',
  );
  for (const bytes of [
    Buffer.from([0, 1, 2]),
    Buffer.from([255, 255, 255]),
    Buffer.alloc(262145, 65),
    Buffer.from('  '),
  ])
    expect(() => decodeLibraryText(bytes)).toThrow();
});
test('download permite somente anexos Discord HTTPS e limita o stream real', async () => {
  const fetcher = vi.fn(async () => new Response('Olá 💡'));
  for (const url of [
    'http://cdn.discordapp.com/attachments/a/b/x.txt',
    'https://127.0.0.1/attachments/a/b/x.txt',
    'https://cdn.discordapp.com.evil.test/attachments/a/b/x.txt',
    'https://user@cdn.discordapp.com/attachments/a/b/x.txt',
    'https://cdn.discordapp.com/attachments/a/b/x.exe',
    'https://discord.com/api/v10/users/@me',
  ])
    await expect(downloadLibraryText(url, fetcher as typeof fetch)).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    await downloadLibraryText(
      'https://cdn.discordapp.com/attachments/1/2/test.txt?ex=3',
      fetcher as typeof fetch,
    ),
  ).toBe('Olá 💡');
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  await expect(
    downloadLibraryText(
      'https://cdn.discordapp.com/attachments/1/2/test.txt',
      (async () => new Response('a'.repeat(262145))) as typeof fetch,
    ),
  ).rejects.toThrow();
});
test('API exige sessão, CSRF, recusa campos de origem forjados e aceita texto maior que 32 KiB', async () => {
  const app = buildApi(async () => {}),
    token = 'test-library-session',
    csrf = `library-csrf.${createHash('sha256').update('lightMyRequest').digest('hex')}`;
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(token).digest('hex'),
      userId: manager.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  const gateway = new DiscordGateway('test', fixture.db);
  await registerDashboard(
    app,
    fixture.db,
    { actor: async (guildId, userId) => ({ ...manager, guildId, userId, owner: true }) },
    new CommunityRouter(new Kernel(fixture.db), gateway),
  );
  const url = `/api/guilds/${manager.guildId}/library`;
  try {
    expect((await app.inject(url)).statusCode).toBe(401);
    const opts = {
      method: 'POST' as const,
      url,
      cookies: { session: token },
      headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
      payload: { requestId: randomUUID(), draft },
    };
    expect((await app.inject({ ...opts, headers: { origin: 'http://localhost:3000' } })).statusCode).toBe(
      403,
    );
    const result = await app.inject(opts);
    expect(result.statusCode).toBe(200);
    expect(result.json().data.body).toBe(text);
    expect(
      (
        await app.inject({
          ...opts,
          payload: {
            ...opts.payload,
            source: { channelId: config.channelId, messageId: '77777777777777777' },
          },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ ...opts, headers: { ...opts.headers, origin: 'https://evil.example' } }))
        .statusCode,
    ).toBe(403);
  } finally {
    await app.close();
  }
});
test('comando inclui ações utilizáveis e não contém execução de conteúdo', () => {
  expect(libraryCommand.name).toBe('jailbreak');
  expect(libraryCommand.options?.map((o) => o.name)).toEqual([
    'publicar',
    'buscar',
    'ver',
    'salvar',
    'salvos',
    'canal',
  ]);
});
test('captura mensagem e todos os TXT no canal configurado, sem executar ou truncar', async () => {
  await lib.configure(manager, { enabled: true, channelId: config.channelId });
  const gateway = new DiscordGateway('test', fixture.db);
  gateway.actor = async () => member;
  const router = new CommunityRouter(lib.kernel, gateway);
  const fetcher = vi.fn(
    async (url: string) =>
      new Response(
        url.includes('first.txt')
          ? 'Primeiro texto completo 💡'
          : '<script>texto, não código executado</script>',
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  const message = {
    guildId: member.guildId,
    channelId: config.channelId,
    id: '78888888888888888',
    author: { id: member.userId, bot: false },
    content: 'Coleção do canal',
    attachments: new Map([
      ['a', { name: 'first.txt', size: 100, url: 'https://cdn.discordapp.com/attachments/1/2/first.txt' }],
      ['b', { name: 'second.txt', size: 100, url: 'https://cdn.discordapp.com/attachments/1/2/second.txt' }],
    ]),
  } as unknown as Message;
  try {
    await captureLibrary({ ...message, channelId: '89999999999999999' } as Message, router);
    expect(fetcher).not.toHaveBeenCalled();
    await captureLibrary(message, router);
    const record = await fixture.db.domainRecord.findFirstOrThrow({
      where: {
        guildId: member.guildId,
        kind: 'jailbreak_post',
        data: { path: ['messageId'], equals: message.id },
      },
    });
    expect((record.data as { body: string }).body).toBe(
      'Coleção do canal\n\n--- first.txt ---\nPrimeiro texto completo 💡\n\n--- second.txt ---\n<script>texto, não código executado</script>',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
test('texto de canal privado não vaza em leitura, busca, contagem ou salvos após perda de acesso', async () => {
  await lib.configure(manager, { enabled: true, channelId: config.channelId });
  const publication = await lib.publish(
    member,
    { ...draft, title: 'Canal restrito confidencial', tags: ['restrito'] },
    randomUUID(),
    { channelId: config.channelId, messageId: '79999999999999999' },
  );
  let allowed = false;
  const restricted = new TextLibrary(lib.kernel, { canView: async () => allowed });
  await expect(restricted.read(other, publication.key)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(restricted.save(other, publication.key)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(await restricted.list(other, { q: 'confidencial' })).toMatchObject({ items: [], total: 0 });
  allowed = true;
  expect((await restricted.read(other, publication.key)).data.body).toBe(text);
  await restricted.save(other, publication.key);
  expect((await restricted.list(other, { q: 'confidencial', saved: true })).total).toBe(1);
  allowed = false;
  expect((await restricted.list(other, { q: 'confidencial', saved: true })).total).toBe(0);
  expect((await restricted.read(manager, publication.key)).data.body).toBe(text);
});
