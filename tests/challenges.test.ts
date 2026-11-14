import { beforeAll, afterAll, describe, expect, test, vi } from 'vitest';
import { ChallengeService } from '../packages/core/src/service.js';
import { configSchema, friendlyError } from '../packages/core/src/schemas.js';
import { nextCalendarDate } from '../packages/core/src/calendar.js';
import { testDatabase, manager, member, other, config, draft } from './database.js';
import { buildApi } from '../apps/api/src/app.js';
import { commands } from '../apps/bot/src/commands.js';
import { deliverEvent } from '../apps/worker/src/events.js';
import { reconcile } from '../apps/worker/src/scheduler.js';

describe('Parte 01 com Prisma e PostgreSQL embarcado', () => {
  let fixture: Awaited<ReturnType<typeof testDatabase>>;
  let service: ChallengeService;
  let now = new Date('2027-01-01T12:00:00Z');
  beforeAll(async () => {
    fixture = await testDatabase();
    service = new ChallengeService(fixture.db, () => now);
  });
  afterAll(async () => {
    await fixture?.close();
  });
  async function open(overrides = {}) {
    const c = await service.create(manager, draft(now, overrides));
    await service.publish(manager, c.id);
    return c.id;
  }
  test('configuração ausente e permissões negadas', async () => {
    await expect(service.progress(member)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(service.configure(member, config, true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await service.configure(manager, config, true);
    await expect(service.create(member, draft(now))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.pending(member)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  test('não expõe gabarito/testes privados e isola guildas', async () => {
    const id = await open();
    const view = await service.view(member, { id });
    expect(view).not.toHaveProperty('answer');
    expect(view.tests).toEqual([]);
    const outsider = { ...manager, guildId: '66666666666666666' };
    await service.configure(outsider, config, true);
    await expect(service.view(outsider, { id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  test('retry simultâneo contabiliza uma tentativa e uma recompensa; dica reduz pontos', async () => {
    const id = await open();
    await service.participate(member, id);
    const firstHint = await service.hint(member, id, 'hint-repeat');
    expect(await service.hint(member, id, 'hint-repeat')).toEqual(firstHint);
    const input = { challengeId: id, requestId: 'retry-one', content: '2' };
    const [a, b] = await Promise.all([service.submit(member, input), service.submit(member, input)]);
    expect(a.id).toBe(b.id);
    expect(a.points).toBe(90);
    expect(await fixture.db.rewardGrant.count({ where: { challengeId: id } })).toBe(1);
    expect((await fixture.db.challengeAttempt.findFirstOrThrow({ where: { challengeId: id } })).count).toBe(
      1,
    );
    expect(
      await fixture.db.outboxEvent.count({
        where: { idempotencyKey: `reward:${member.guildId}:${id}:${member.userId}` },
      }),
    ).toBe(1);
    await expect(service.submit(member, { ...input, requestId: 'another' })).rejects.toMatchObject({
      code: 'COMPLETED',
    });
  });
  test('limites, cooldown e regras congeladas', async () => {
    await service.configure(manager, { ...config, maxAttempts: 2, cooldownSeconds: 60 }, true);
    const id = await open();
    await service.participate(member, id);
    await service.configure(manager, config, true);
    await service.submit(member, { challengeId: id, requestId: 'wrong-1', content: '1' });
    await expect(
      service.submit(member, { challengeId: id, requestId: 'wrong-2', content: '1' }),
    ).rejects.toMatchObject({ code: 'COOLDOWN' });
    now = new Date(now.getTime() + 61000);
    await service.submit(member, { challengeId: id, requestId: 'wrong-2', content: '1' });
    now = new Date(now.getTime() + 61000);
    await expect(
      service.submit(member, { challengeId: id, requestId: 'wrong-3', content: '2' }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_LIMIT' });
    await expect(service.edit(manager, id, draft(now))).rejects.toMatchObject({ code: 'FROZEN' });
  });
  test('código nunca é executado; cópia sinalizada; revisão e prêmio idempotentes', async () => {
    const id = await open({ mode: 'CODE', answer: undefined, options: [] });
    for (const a of [member, other]) await service.participate(a, id);
    const first = await service.submit(member, {
      challengeId: id,
      requestId: 'code-1',
      content: 'throw new Error("must not execute")',
    });
    const second = await service.submit(other, {
      challengeId: id,
      requestId: 'code-2',
      content: 'throw new Error("must not execute")',
    });
    expect(first.status).toBe('PENDING_REVIEW');
    expect((await service.pending(manager, second.id))[0].flags).toContain('MATCHING_CODE');
    await expect(
      service.review(manager, {
        submissionId: first.id,
        approve: true,
        note: 'Revisão educativa aprovada.',
        safetyChecked: false,
      }),
    ).rejects.toMatchObject({ code: 'SAFETY_REVIEW' });
    const review = {
      submissionId: first.id,
      approve: true,
      note: 'Revisão educativa aprovada.',
      safetyChecked: true,
    };
    await service.review(manager, review);
    await service.review(manager, review);
    expect(await fixture.db.rewardGrant.count({ where: { challengeId: id } })).toBe(1);
  });
  test('prêmio alto fica retido para revisão', async () => {
    const id = await open({ reward: 600 });
    await service.participate(member, id);
    const s = await service.submit(member, { challengeId: id, requestId: 'large', content: '2' });
    expect(s.status).toBe('PENDING_REVIEW');
    expect(await fixture.db.rewardGrant.count({ where: { challengeId: id } })).toBe(0);
  });
  test('fila recupera agenda; fechamento repetido não duplica eventos', async () => {
    const c = await service.create(manager, draft(now));
    await service.publish(manager, c.id, new Date(now.getTime() + 10000));
    const add = vi.fn();
    await reconcile(fixture.db, { add } as never, now.getTime());
    expect(add).toHaveBeenCalled();
    now = new Date(now.getTime() + 11000);
    await service.tick(manager.guildId, c.id);
    expect((await service.view(member, { id: c.id })).status).toBe('OPEN');
    now = new Date(now.getTime() + 3600001);
    await service.tick(manager.guildId, c.id);
    await service.tick(manager.guildId, c.id);
    const view = await service.view(member, { id: c.id });
    expect(view.solution).toBe('2 + 2 = 4');
    expect(view.tests).toHaveLength(1);
    expect(await fixture.db.outboxEvent.count({ where: { idempotencyKey: `closed:${c.id}` } })).toBe(1);
    const event = await fixture.db.outboxEvent.findUniqueOrThrow({
      where: { idempotencyKey: `closed:${c.id}` },
    });
    await expect(
      deliverEvent(
        fixture.db,
        {
          send: async () => {
            throw Error('offline');
          },
        },
        event.id,
      ),
    ).rejects.toThrow();
    expect(
      (await fixture.db.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).deliveredAt,
    ).toBeNull();
    const send = vi.fn();
    await deliverEvent(fixture.db, { send }, event.id);
    await deliverEvent(fixture.db, { send }, event.id);
    expect(send).toHaveBeenCalledTimes(1);
  });
  test('cancelamento exige confirmação e impede prêmio pendente', async () => {
    const id = await open({ reward: 600 });
    await service.participate(member, id);
    const s = await service.submit(member, { challengeId: id, requestId: 'cancel-pending', content: '2' });
    await expect(service.cancel(manager, id, false)).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' });
    await service.cancel(manager, id, true);
    await expect(
      service.review(manager, {
        submissionId: s.id,
        approve: true,
        note: 'Não deve ser aprovado.',
        safetyChecked: true,
      }),
    ).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });
    expect(await fixture.db.rewardGrant.count({ where: { challengeId: id } })).toBe(0);
  });
  test('dados sobrevivem a reconexão do cliente', async () => {
    const before = await service.progress(member);
    await fixture.db.$disconnect();
    await fixture.db.$connect();
    expect(await new ChallengeService(fixture.db, () => now).progress(member)).toEqual(before);
  });
});

test('comandos serializados, calendário com fuso e erro sem segredo', () => {
  expect(commands[0].options).toHaveLength(16);
  const cfg = configSchema.parse(config);
  expect(nextCalendarDate(cfg, 'DAILY', new Date('2027-01-01T11:59:00Z')).toISOString()).toBe(
    '2027-01-01T12:00:00.000Z',
  );
  expect(friendlyError(new Error('postgres://secret'))).not.toContain('secret');
});
test('API readiness falha sem expor erro de dependência', async () => {
  const app = buildApi(async () => {
    throw Error('secret');
  });
  expect((await app.inject('/health')).statusCode).toBe(200);
  const res = await app.inject('/ready');
  expect(res.statusCode).toBe(503);
  expect(res.body).not.toContain('secret');
  await app.close();
});
