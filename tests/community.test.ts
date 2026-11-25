import { beforeAll, afterAll, test, expect, vi } from 'vitest';
import { testDatabase, manager, member, other, config, draft } from './database.js';
import { ChallengeService } from '../packages/core/src/service.js';
import { Kernel } from '../packages/core/src/kernel.js';
import { BattleService } from '../packages/core/src/battles.js';
import { LevelService } from '../packages/core/src/levels.js';
import { SquadService } from '../packages/core/src/squads.js';
import { EconomyService } from '../packages/core/src/economy.js';
import { AchievementService } from '../packages/core/src/achievements.js';
import { ReputationService } from '../packages/core/src/reputation.js';
import { EventService } from '../packages/core/src/events.js';
import type { CommunityRouter } from '../packages/core/src/router.js';
import { publishCommunityEvent } from '../apps/worker/src/event-publication.js';
import { QuestionService } from '../packages/core/src/questions.js';
import { AIService } from '../packages/core/src/ai.js';
import { TicketService, ModerationService } from '../packages/core/src/moderation.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>,
  kernel: Kernel,
  now = new Date('2027-01-01T12:00:00Z');
beforeAll(async () => {
  fixture = await testDatabase();
  kernel = new Kernel(fixture.db, () => now);
  await new ChallengeService(fixture.db, () => now).configure(manager, config, true);
});
afterAll(async () => {
  await fixture?.close();
});
test('Parte 02: partida exige aceite, exclui conflitos e resultado é idempotente', async () => {
  const service = new ChallengeService(fixture.db, () => now),
    battle = new BattleService(kernel);
  const c = await service.create(manager, draft(now));
  await service.publish(manager, c.id);
  const b = await battle.create(member, {
    challengeId: c.id,
    teams: [[member.userId], [other.userId]],
    minutes: 1,
  });
  await expect(
    battle.create(other, { challengeId: c.id, teams: [[other.userId], [member.userId]] }),
  ).rejects.toMatchObject({ code: 'BUSY' });
  await expect(battle.respond(manager, b.id, 'aceitar')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await battle.respond(other, b.id, 'aceitar');
  await battle.respond(other, b.id, 'sair');
  await battle.tick(manager);
  await battle.tick(manager);
  expect(
    (
      await fixture.db.account.findUniqueOrThrow({
        where: { guildId_userId: { guildId: member.guildId, userId: member.userId } },
      })
    ).mmr,
  ).toBe(1016);
  expect(await fixture.db.ledgerEntry.count({ where: { metric: 'mmr' } })).toBe(2);
  await expect(
    battle.tournament(member, 'criar', { name: 'Torneio', challengeId: c.id }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
export { fixture, kernel };
test('Parte 11: ticket privado não vaza e punição repetida não cria outro caso', async () => {
  const port = {
    create: async () => config.channelId,
    close: async () => {},
    sync: async () => {},
    transcript: async () => 'conteúdo privado',
  };
  const tickets = new TicketService(kernel, port);
  await tickets.configure(
    manager,
    { categoryId: config.channelId, staffRoleIds: ['77777777777777777'] },
    true,
  );
  const ticket = (await tickets.execute(member, 'abrir', { subject: 'Preciso de atendimento' })) as {
    id: string;
  };
  await tickets.process(member.guildId, ticket.id);
  await expect(tickets.execute(other, 'transcricao', { id: ticket.id })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await expect(tickets.execute(other, 'fechar', { id: ticket.id, confirm: true })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  let applied = 0;
  const mod = new ModerationService(kernel, {
    prepare: async (_a, d) => d,
    perform: async () => {
      applied++;
    },
  });
  await mod.request(
    manager,
    'warn',
    { userId: other.userId, reason: 'Advertência justificada para teste.', confirm: true },
    'case-1',
  );
  await mod.process(member.guildId, 'case-1');
  await mod.process(member.guildId, 'case-1');
  expect(applied).toBe(1);
  await expect(
    mod.request(
      member,
      'ban',
      { userId: other.userId, reason: 'Ação sem permissão.', confirm: true },
      'denied',
    ),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
test('Parte 10: orçamento reservado antes do provedor e sem reenvio duplicado', async () => {
  const a = { ...manager, guildId: '99999999999999999' };
  await new ChallengeService(fixture.db, () => now).configure(a, config, true);
  let calls = 0;
  const ai = new AIService(kernel, {
    quote: () => 50,
    generate: async (prompt) => {
      calls++;
      expect(prompt).not.toContain('supersegredo');
      return { text: 'Explicação educativa.', inputTokens: 10, outputTokens: 10 };
    },
  });
  await ai.configure(
    a,
    { enabled: true, channelIds: [config.channelId], dailyBudgetMicros: 50, userBudgetMicros: 50 },
    true,
  );
  const input = {
    prompt: 'Explique funções. token=supersegredo',
    channelId: config.channelId,
    consent: true,
  };
  await ai.ask(a, input, 'ai-one');
  await expect(ai.ask(a, input, 'ai-one')).rejects.toMatchObject({ code: 'ALREADY_REQUESTED' });
  await expect(ai.ask(a, input, 'ai-two')).rejects.toMatchObject({ code: 'AI_BUDGET' });
  expect(calls).toBe(1);
});
test('Parte 09: resposta aceita vinculada à dúvida, segredos filtrados e acesso negado', async () => {
  const questions = new QuestionService(kernel, { canView: async () => true });
  await questions.configure(manager, { channelId: config.channelId }, true);
  const q = await questions.create(member, {
    title: 'Erro no compilador',
    technology: 'ts',
    context: 'Preciso de ajuda para resolver este erro. token=supersegredo',
    code: '',
    error: '',
  });
  const answer = (await questions.execute(other, 'responder', {
    id: q.id,
    text: 'Esta é uma resposta com uma solução válida.',
  })) as { id: string };
  await questions.execute(member, 'resolver', { id: q.id, answerId: answer.id });
  const stored = await fixture.db.domainRecord.findUniqueOrThrow({
    where: { guildId_kind_key: { guildId: member.guildId, kind: 'question', key: q.id } },
  });
  expect(stored.data).toMatchObject({ acceptedAnswer: answer.id });
  expect(JSON.stringify(stored.data)).not.toContain('supersegredo');
  await expect(
    new QuestionService(kernel, { canView: async () => false }).execute(other, 'buscar', {}),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
test('Parte 08: quiz não revela gabarito antes do fechamento e recompensa uma vez', async () => {
  let clock = new Date(now);
  const events = new EventService(new Kernel(fixture.db, () => clock));
  const event = (await events.manage(manager, 'criar', {
    name: 'Quiz TS',
    type: 'QUIZ',
    category: 'ts',
    startsAt: new Date(clock.getTime() + 1000).toISOString(),
    endsAt: new Date(clock.getTime() + 60000).toISOString(),
    questions: [
      { text: 'Quanto é 1 + 1?', options: ['2', '3'], answer: 0, explanation: 'Soma simples.', seconds: 20 },
    ],
  })) as { id: string };
  await events.participate(member, event.id);
  clock = new Date(clock.getTime() + 1001);
  await events.tick(manager);
  expect(await events.quiz(member, event.id)).not.toHaveProperty('answer');
  await events.quiz(member, event.id, undefined, 0, 0);
  clock = new Date(clock.getTime() + 60000);
  await events.tick(manager);
  await events.tick(manager);
  expect(
    await fixture.db.outboxEvent.count({
      where: { idempotencyKey: `event-reward:${event.id}:${member.userId}` },
    }),
  ).toBe(1);
  await expect(events.quiz(member, event.id)).rejects.toMatchObject({ code: 'QUIZ_EXPIRED' });
});
test.each(['GIVEAWAY', 'WORKSHOP'])(
  '%s sorteia automaticamente e mantém foto e resultado no mesmo cartão',
  async (type) => {
    const start = new Date('2028-01-01T12:00:00Z');
    let clock = start;
    const k = new Kernel(fixture.db, () => clock);
    const events = new EventService(k);
    const role = '88888888888888888';
    const data = {
      name: 'Sorteio da comunidade',
      type,
      image: 'https://example.com/evento.png',
      category: 'Comunidade',
      prize: 'Um livro',
      winnerCount: type === 'WORKSHOP' ? 1 : 2,
      capacity: 3,
      channelId: config.channelId,
      roleId: role,
      startsAt: new Date(start.getTime() + 30000).toISOString(),
      endsAt: new Date(start.getTime() + 60000).toISOString(),
    };
    await expect(events.manage(member, 'criar', data)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const result = await events.manage(manager, 'criar', data);
    await expect(events.manage(manager, 'criar', { ...data, winnerCount: 4 })).rejects.toThrow();
    await expect(
      events.manage(manager, 'criar', { ...data, image: 'http://example.com/foto.png' }),
    ).rejects.toThrow();
    const id = (result as { id: string }).id;
    const post = vi.fn(async (_route, _options) => ({ id: '77777777777777777' }));
    const patch = vi.fn(async (_route, _options) => {});
    const router = {
      kernel: k,
      discord: { rest: { get: async () => ({ guild_id: manager.guildId, type: 0 }), post, patch } },
    } as unknown as CommunityRouter;
    const publication = { id, guildId: manager.guildId, type: 'event.scheduled' };
    await publishCommunityEvent(router, publication, id);
    expect(post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        body: expect.objectContaining({
          allowed_mentions: { parse: [] },
          components: [
            {
              type: 1,
              components: expect.arrayContaining([
                expect.objectContaining({ custom_id: `community-event:join:${id}` }),
              ]),
            },
          ],
        }),
      }),
    );
    await expect(events.participate(member, id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await events.participate({ ...member, roles: [role] }, id);
    await events.participate({ ...member, roles: [role] }, id);
    await events.participate({ ...other, roles: [role] }, id);
    await events.participate(other, id, true);
    expect((await events.dashboard(manager)).find((event) => event.id === id)?.participants).toBe(1);
    clock = new Date(start.getTime() + 60001);
    await events.tick(manager);
    await events.tick(manager);
    await expect(events.participate({ ...other, roles: [role] }, id)).rejects.toMatchObject({
      code: 'CLOSED',
    });
    const closed = (await events.dashboard(manager)).find((event) => event.id === id);
    expect(closed).toMatchObject({
      status: 'CLOSED',
      winners: [member.userId],
      publication: { status: 'PUBLISHED' },
    });
    await publishCommunityEvent(router, { ...publication, type: 'event.closed' }, id);
    expect(post).toHaveBeenCalledTimes(1);
    expect(patch.mock.calls[0]?.[1].body).toMatchObject({ components: [] });
    expect(patch.mock.calls[0]?.[1].body.embeds[0].image).toEqual({ url: data.image });
    expect(JSON.stringify(patch.mock.calls)).toContain(member.userId);
  },
);
test('Parte 07: autorreputação e duplicação bloqueadas; revogação não altera XP', async () => {
  const rep = new ReputationService(kernel, { verify: async () => {} });
  const data = {
    userId: other.userId,
    reason: 'Ajudou a explicar um erro de compilação.',
    evidence: 'https://discord.com/channels/11111111111111111/55555555555555555/77777777777777777',
  };
  await expect(rep.give(member, { ...data, userId: member.userId })).rejects.toMatchObject({
    code: 'SELF_VOTE',
  });
  const vote = await rep.give(member, data);
  await expect(rep.give(member, data)).rejects.toMatchObject({ code: 'DUPLICATE' });
  const before = (await new LevelService(kernel).profile(member)).xp;
  await rep.execute(manager, 'remover', {
    id: vote.id,
    reason: 'Evidência invalidada pela moderação.',
    confirm: true,
  });
  expect(await rep.execute(member, 'perfil', { userId: other.userId })).toEqual({
    userId: other.userId,
    reputation: 0,
  });
  expect((await new LevelService(kernel).profile(member)).xp).toBe(before);
});
test('Parte 06: eventos confiáveis desbloqueiam uma única vez e medalha revogada some', async () => {
  const achievements = new AchievementService(kernel);
  const definition = (await achievements.manage(
    manager,
    'criar',
    {
      name: 'Primeiro duelo',
      description: 'Vença um duelo válido.',
      rarity: 'COMMON',
      event: 'battle.finished',
      target: 1,
      rewardXp: 25,
    },
    undefined,
    undefined,
    true,
  )) as { key: string };
  const event = await fixture.db.outboxEvent.findFirstOrThrow({ where: { type: 'battle.finished' } });
  await achievements.consume(event.id);
  const xp = (
    await fixture.db.account.findUniqueOrThrow({
      where: { guildId_userId: { guildId: member.guildId, userId: member.userId } },
    })
  ).xp;
  await achievements.consume(event.id);
  expect(
    (
      await fixture.db.account.findUniqueOrThrow({
        where: { guildId_userId: { guildId: member.guildId, userId: member.userId } },
      })
    ).xp,
  ).toBe(xp);
  await achievements.equip(member, [definition.key]);
  await achievements.manage(manager, 'revogar', {}, definition.key, member.userId, true);
  await expect(achievements.equip(member, [definition.key])).rejects.toMatchObject({ code: 'NOT_OWNED' });
});
test('Parte 05: compra concorrente debita uma vez e não permite saldo negativo', async () => {
  const economy = new EconomyService(kernel);
  const initial = (await economy.balance(member)).coins;
  await economy.daily(member);
  await economy.daily(member);
  expect((await economy.balance(member)).coins).toBe(initial + 50);
  const item = await economy.item(
    manager,
    'item-criar',
    { name: 'Título Dev', type: 'TITLE', value: 'Dev', price: 40, stock: 1 },
    undefined,
    true,
  );
  const [a, b] = await Promise.all([
    economy.buy(member, item.key, 'purchase-one'),
    economy.buy(member, item.key, 'purchase-one'),
  ]);
  expect(a.inventoryId).toBe(b.inventoryId);
  expect((await economy.balance(member)).coins).toBe(initial + 10);
  expect(await economy.inventory(member)).toHaveLength(1);
  await expect(
    economy.adjust(member, member.userId, 100, 'Motivo inválido por permissão', 'bad'),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(
    economy.adjust(manager, member.userId, -(initial + 20), 'Teste de saldo insuficiente', 'negative'),
  ).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
});
test('Parte 04: uma squad por membro e transferência atômica', async () => {
  const squads = new SquadService(kernel);
  const s = (await squads.execute(member, 'criar', { name: 'Time Typescript', tag: 'TYPES' })) as {
    id: string;
  };
  const invite = (await squads.execute(member, 'convidar', { id: s.id, userId: other.userId })) as {
    inviteId: string;
  };
  await expect(squads.execute(manager, 'aceitar', { id: invite.inviteId })).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await squads.execute(other, 'aceitar', { id: invite.inviteId });
  await expect(squads.execute(other, 'aceitar', { id: invite.inviteId })).rejects.toMatchObject({
    code: 'INVITE_EXPIRED',
  });
  await expect(squads.execute(member, 'sair', {})).rejects.toMatchObject({ code: 'CAPTAIN' });
  await squads.execute(member, 'transferir', { userId: other.userId, confirm: true });
  const result = (await squads.execute(other, 'perfil', {})) as { data: { captain: string } };
  expect(result.data.captain).toBe(other.userId);
});
test('Parte 03: XP ignora mensagens curtas/repetidas e respeita teto e autorização', async () => {
  const levels = new LevelService(kernel);
  await levels.configure(manager, { dailyCap: 10 }, true);
  expect(await levels.message(member, config.channelId, 'oi', 'short')).toEqual({ granted: 0 });
  expect(
    await levels.message(member, config.channelId, 'Uma explicação útil e longa para todos.', 'msg-one'),
  ).toEqual({ granted: 10 });
  expect(
    await levels.message(member, config.channelId, 'Uma explicação útil e longa para todos.', 'msg-two'),
  ).toEqual({ granted: 0 });
  await expect(
    levels.adjust(member, other.userId, 'adicionar', 100, 'Motivo suficientemente longo', 'xp-denied'),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await levels.adjust(manager, member.userId, 'definir', 400, 'Ajuste administrativo de teste', 'xp-set');
  await levels.adjust(manager, member.userId, 'definir', 400, 'Ajuste administrativo de teste', 'xp-set');
  expect((await levels.profile(member)).level).toBe(2);
});

test('Título temporário expira também quando selecionado pelo perfil', async () => {
  let time = new Date(now);
  const k = new Kernel(fixture.db, () => time),
    economy = new EconomyService(k),
    levels = new LevelService(k);
  const item = await economy.item(
    manager,
    'item-criar',
    { name: 'Título temporário', type: 'TITLE', value: 'Temporário', price: 0, durationHours: 1 },
    undefined,
    true,
  );
  await economy.buy(member, item.key, 'temporary-title');
  await levels.title(member, 'Temporário');
  expect((await levels.profile(member)).title).toBe('Temporário');
  time = new Date(time.getTime() + 3600001);
  expect((await levels.profile(member)).title).toBeUndefined();
  await economy.expire(manager);
  await expect(levels.title(member, 'Temporário')).rejects.toMatchObject({ code: 'NOT_OWNED' });
});

test('Pontos coletivos ficam na squad do momento do evento mesmo após saída', async () => {
  const squads = new SquadService(kernel);
  const current = await kernel.run(member, (ctx) =>
    ctx.must<{ squadId: string }>('squad_member', member.userId),
  );
  await kernel.run(manager, (ctx) =>
    ctx.emit('quiz.completed', { userId: member.userId, points: 10 }, 'snapshot-squad-test'),
  );
  await squads.execute(member, 'sair', {});
  const event = await fixture.db.outboxEvent.findUniqueOrThrow({
    where: { idempotencyKey: 'snapshot-squad-test' },
  });
  await new AchievementService(kernel).consume(event.id);
  const score = await fixture.db.domainRecord.findUniqueOrThrow({
    where: { guildId_kind_key: { guildId: member.guildId, kind: 'squad_score', key: event.id } },
  });
  expect(score.data).toMatchObject({ squadId: current.data.squadId, points: 10 });
});

test('Convite com prazo vencido é rejeitado', async () => {
  const squads = new SquadService(kernel),
    invite = (await squads.execute(other, 'convidar', { userId: manager.userId })) as { inviteId: string };
  const future = new SquadService(new Kernel(fixture.db, () => new Date(now.getTime() + 86400001)));
  await expect(future.execute(manager, 'aceitar', { id: invite.inviteId })).rejects.toMatchObject({
    code: 'INVITE_EXPIRED',
  });
});
