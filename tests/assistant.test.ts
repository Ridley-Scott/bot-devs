import { beforeAll, afterAll, beforeEach, afterEach, test, expect, vi } from 'vitest';
import { randomUUID, createHash } from 'node:crypto';
import {
  Assistant,
  TokenBypassProvider,
  assistantConfigSchema,
  Kernel,
  CommunityRouter,
  DiscordGateway,
  redactSecrets,
} from '@dev/core';
import { testDatabase, manager, member, other, config } from './database.js';
import { buildApi } from '../apps/api/src/app.js';
import { registerDashboard } from '../apps/api/src/dashboard.js';
import { handleAssistant, assistantCommand } from '../apps/bot/src/assistant.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, service: Assistant;
const fakeKey = 'tb_live_' + 'test_only_not_a_real_credential_12345';
const chat = vi.fn(),
  models = vi.fn();
beforeAll(async () => {
  fixture = await testDatabase();
});
afterAll(async () => fixture?.close());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  vi.stubEnv('BOT_OWNER_IDS', manager.userId);
  vi.stubEnv('AI_CREDENTIAL_SECRET', 'test-encryption-secret-with-at-least-16-chars');
  await fixture.db.domainRecord.deleteMany();
  await fixture.db.outboxEvent.deleteMany();
  chat.mockReset().mockResolvedValue({ text: 'Resposta do auxiliar.', inputTokens: 20, outputTokens: 30 });
  models.mockReset().mockResolvedValue(['tb-chat', 'tb-reasoning']);
  service = new Assistant(new Kernel(fixture.db), { chat, models });
  await service.configure(manager, { enabled: true, channelIds: [config.channelId] }, fakeKey);
});
test('chave é criptografada, nunca retornada nem auditada; só o dono pode cadastrá-la', async () => {
  const stored = await fixture.db.domainRecord.findFirstOrThrow({ where: { kind: 'ai_credentials' } });
  expect(JSON.stringify(stored.data)).not.toContain(fakeKey);
  expect(JSON.stringify(await fixture.db.auditLog.findMany())).not.toContain(fakeKey);
  expect(JSON.stringify(await service.settings(manager))).not.toContain(fakeKey);
  expect(await service.key(manager)).toBe(fakeKey);
  await expect(
    service.configure({ ...manager, userId: other.userId }, { enabled: true }, fakeKey),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(await service.models(manager)).toEqual(['tb-chat', 'tb-reasoning']);
  vi.stubEnv('AI_CREDENTIAL_SECRET', 'a-different-secret-with-more-than-16-chars');
  await expect(service.key(manager)).rejects.toMatchObject({ code: 'AI_CREDENTIAL' });
});
test('conversa mantém contexto, instruções e modelo; remove segredos e isola usuário, servidor e origem', async () => {
  await service.configure(manager, {
    enabled: true,
    model: 'tb-reasoning',
    systemPrompt: 'Explique erros de forma objetiva. Nunca peça tokens.',
    channelIds: [config.channelId],
  });
  const first = await service.ask(member, {
    prompt: 'Explique funções. token=private-value',
    requestId: randomUUID(),
  });
  expect(chat.mock.calls[0]![1]).toMatchObject({
    model: 'tb-reasoning',
    systemPrompt: expect.stringContaining('Explique erros'),
  });
  expect(JSON.stringify(chat.mock.calls)).not.toContain('private-value');
  await service.ask(member, {
    prompt: 'Agora dê um exemplo.',
    conversationId: first.conversationId,
    requestId: randomUUID(),
  });
  expect(chat.mock.calls[1]![2]).toHaveLength(3);
  expect((await service.history(member, first.conversationId)).messages).toHaveLength(4);
  await expect(service.history(other, first.conversationId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    service.ask(other, {
      prompt: 'Leia a conversa',
      conversationId: first.conversationId,
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    service.ask(member, {
      prompt: 'Continue',
      origin: 'discord',
      channelId: config.channelId,
      conversationId: first.conversationId,
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await service.configure({ ...manager, guildId: '88888888888888888' }, { enabled: true }, fakeKey);
  await expect(
    service.history({ ...member, guildId: '88888888888888888' }, first.conversationId),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(JSON.stringify(await fixture.db.auditLog.findMany())).not.toContain('Agora dê um exemplo.');
});
test('Discord mantém contexto só no mesmo usuário e canal; canais e cargos são verificados', async () => {
  const first = await service.ask(member, {
    prompt: 'Primeira pergunta',
    origin: 'discord',
    channelId: config.channelId,
    requestId: randomUUID(),
  });
  const second = await service.ask(member, {
    prompt: 'Continue o exemplo',
    origin: 'discord',
    channelId: config.channelId,
    requestId: randomUUID(),
  });
  expect(second.conversationId).toBe(first.conversationId);
  const third = await service.ask(member, {
    prompt: 'Assunto novo',
    origin: 'discord',
    channelId: config.channelId,
    newConversation: true,
    requestId: randomUUID(),
  });
  expect(third.conversationId).not.toBe(first.conversationId);
  await expect(
    service.ask(member, {
      prompt: 'Pergunta',
      origin: 'discord',
      channelId: '99999999999999999',
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'AI_CHANNEL' });
  await service.configure(manager, { enabled: true, roleIds: ['77777777777777777'] });
  await expect(service.ask(member, { prompt: 'Pergunta', requestId: randomUUID() })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await expect(
    service.ask(
      { ...member, roles: ['77777777777777777'] },
      { prompt: 'Diagnostique', includeDiagnostics: true, requestId: randomUUID() },
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
test('reserva limites antes do provedor, impede repetição e concorrência; falha libera conversa', async () => {
  const requestId = randomUUID();
  const first = await service.ask(member, { prompt: 'Pergunta inicial', requestId });
  await expect(service.ask(member, { prompt: 'Pergunta inicial', requestId })).rejects.toMatchObject({
    code: 'ALREADY_REQUESTED',
  });
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  chat.mockImplementationOnce(async () => {
    entered();
    await gate;
    return { text: 'Ok', inputTokens: 1, outputTokens: 1 };
  });
  const next = service.ask(member, {
    prompt: 'Pergunta demorada',
    conversationId: first.conversationId,
    requestId: randomUUID(),
  });
  await started;
  await expect(
    service.ask(member, {
      prompt: 'Concorrente',
      conversationId: first.conversationId,
      requestId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'AI_BUSY' });
  release();
  await next;
  chat.mockRejectedValueOnce(Error('provider unavailable'));
  await expect(
    service.ask(member, {
      prompt: 'Falha de teste',
      conversationId: first.conversationId,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow();
  await expect(
    service.ask(member, {
      prompt: 'Nova tentativa',
      conversationId: first.conversationId,
      requestId: randomUUID(),
    }),
  ).resolves.toMatchObject({ text: 'Resposta do auxiliar.' });
  await service.configure(manager, { enabled: true, callsPerUser: 1 });
  await expect(service.ask(member, { prompt: 'Sem cota', requestId: randomUUID() })).rejects.toMatchObject({
    code: 'AI_LIMIT',
  });
});
test('provedor usa a API documentada, bloqueia redirecionamento e trata 403/429 sem expor credenciais', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 'tb-chat' }] })))
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Olá' } }],
          usage: { prompt_tokens: 4, completion_tokens: 2 },
        }),
      ),
    );
  const provider = new TokenBypassProvider(fetcher);
  expect(await provider.models(fakeKey)).toEqual(['tb-chat']);
  expect(
    await provider.chat(fakeKey, assistantConfigSchema.parse({}), [{ role: 'user', content: 'Olá' }]),
  ).toMatchObject({ text: 'Olá', inputTokens: 4 });
  expect(fetcher.mock.calls[1]![0]).toBe('https://tokenbypass-api.levid112.chatgpt.site/v1/chat/completions');
  const options = fetcher.mock.calls[1]![1];
  expect(options.redirect).toBe('error');
  const body = JSON.parse(options.body);
  expect(body.messages[0].role).toBe('system');
  expect(body).not.toHaveProperty('tools');
  expect(body.stream).toBe(false);
  fetcher.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '12' } }));
  await expect(provider.models(fakeKey)).rejects.toThrow('12 segundos');
  fetcher.mockResolvedValueOnce(new Response(fakeKey, { status: 403 }));
  await expect(provider.models(fakeKey)).rejects.toThrow('HTTP 403');
  expect(redactSecrets('Chave ' + fakeKey)).not.toContain(fakeKey);
});
test('API web exige sessão e CSRF; membros não podem alterar configuração nem ler conversas alheias', async () => {
  const app = buildApi(async () => {}),
    secret = 'assistant-test-session',
    csrf = `test.${createHash('sha256').update('lightMyRequest').digest('hex')}`;
  await fixture.db.oAuthSession.create({
    data: {
      id: createHash('sha256').update(secret).digest('hex'),
      userId: manager.userId,
      csrf,
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  let current = manager;
  const gateway = new DiscordGateway('test', fixture.db);
  gateway.dashboardChannels = async () => [];
  gateway.dashboardRoles = async () => [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'Resposta via API autorizada' } }] })),
    ),
  );
  await registerDashboard(
    app,
    fixture.db,
    { actor: async () => ({ ...current, owner: true }) },
    new CommunityRouter(service.kernel, gateway),
  );
  try {
    const base = `/api/guilds/${manager.guildId}/assistant`,
      cookies = { session: secret };
    expect((await app.inject(base + '/settings')).statusCode).toBe(401);
    expect((await app.inject({ url: base + '/settings', cookies })).json()).not.toHaveProperty('apiKey');
    expect(
      (
        await app.inject({
          url: base + '/ask',
          method: 'POST',
          cookies,
          payload: { prompt: 'Pergunta', requestId: randomUUID() },
        })
      ).statusCode,
    ).toBe(403);
    vi.stubEnv('BOT_OWNER_IDS', '99999999999999999');
    await service.kernel.run(manager, (ctx) =>
      ctx.put('settings', 'dashboard_access', { roleIds: ['77777777777777777'] }),
    );
    current = { ...member, roles: ['77777777777777777'] };
    const response = await app.inject({
      url: base + '/settings',
      method: 'PUT',
      cookies,
      headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
      payload: { config: { enabled: true } },
    });
    expect(response.statusCode, response.body).toBe(403);
    const asked = await app.inject({
      url: base + '/ask',
      method: 'POST',
      cookies,
      headers: { origin: 'http://localhost:3000', 'x-csrf-token': csrf },
      payload: { prompt: 'Pergunta autorizada', requestId: randomUUID() },
    });
    expect(asked.statusCode, asked.body).toBe(200);
    expect(asked.json().text).toBe('Resposta via API autorizada');
    const general = (await app.inject({ url: `/api/guilds/${manager.guildId}/settings`, cookies })).json();
    expect(general.modules.some((m: { key: string }) => m.key === 'assistant')).toBe(false);
  } finally {
    await app.close();
  }
});
test('comando /ia oferece ações reais e responde de forma privada sem JSON de configuração', async () => {
  expect(assistantCommand.options?.map((o) => o.name)).toEqual([
    'perguntar',
    'revisar',
    'erro',
    'nova',
    'configuracao',
  ]);
  const editReply = vi.fn(),
    deferReply = vi.fn();
  const router = new CommunityRouter(service.kernel, new DiscordGateway('test', fixture.db));
  router.discord.actor = async () => member;
  await handleAssistant(
    {
      guildId: member.guildId,
      channelId: config.channelId,
      user: { id: member.userId },
      options: { getSubcommand: () => 'configuracao' },
      deferReply,
      editReply,
    } as never,
    router,
  );
  expect(deferReply).toHaveBeenCalledWith({ flags: 64 });
  expect(editReply.mock.calls[0]![0].content).toContain('Configurar IA');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: 'Resposta privada do bot' } }] })),
    ),
  );
  await handleAssistant(
    {
      guildId: member.guildId,
      channelId: config.channelId,
      user: { id: member.userId },
      options: { getSubcommand: () => 'perguntar', getString: () => 'Explique async e await' },
      deferReply,
      editReply,
    } as never,
    router,
  );
  expect(editReply.mock.calls[1]![0].content).toBe('Resposta privada do bot');
  expect(editReply.mock.calls[1]![0].allowedMentions).toEqual({ parse: [] });
});
