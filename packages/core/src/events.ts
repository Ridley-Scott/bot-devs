import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, Context, managerOnly, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
const questionSchema = z
  .object({
    text: z.string().min(5).max(1000),
    options: z.array(z.string().min(1).max(200)).min(2).max(6),
    answer: z.number().int().min(0).max(5),
    explanation: z.string().min(1).max(1000),
    seconds: z.number().int().min(10).max(300).default(60),
  })
  .strict()
  .refine((q) => q.answer < q.options.length);
export const eventSchema = z
  .object({
    name: z.string().trim().min(3).max(100),
    type: z.enum(['QUIZ', 'BUG_HUNT', 'CODE_SPRINT', 'WORKSHOP', 'TOURNAMENT', 'GIVEAWAY']),
    category: z.string().trim().min(1).max(50),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    capacity: z.number().int().min(1).max(1000).default(100),
    reward: z.number().int().min(0).max(1000).default(50),
    questions: z.array(questionSchema).max(30).default([]),
    description: z.string().trim().max(1500).optional(),
    image: z
      .url()
      .max(1500)
      .refine((url) => url.startsWith('https://'), 'Use um link HTTPS para a foto.')
      .optional(),
    channelId: snowflake.optional(),
    roleId: snowflake.optional(),
    reminderMinutes: z.number().int().min(0).max(1440).optional(),
    prize: z.string().trim().min(2).max(200).optional(),
    winnerCount: z.number().int().min(1).max(20).optional(),
    winners: z.array(snowflake).max(20).default([]),
  })
  .strict()
  .refine(
    (e) => new Date(e.endsAt) > new Date(e.startsAt) && (e.type !== 'QUIZ' || e.questions.length > 0),
    'O encerramento deve ser depois do início e o quiz precisa de pelo menos uma pergunta.',
  )
  .refine(
    (e) => e.type !== 'GIVEAWAY' || Boolean(e.prize && e.winnerCount && e.winnerCount <= e.capacity),
    'Informe o prêmio e uma quantidade de ganhadores dentro do limite de vagas.',
  )
  .refine(
    (e) => !e.winnerCount || (e.winnerCount <= e.capacity && e.type !== 'QUIZ'),
    'A quantidade de ganhadores deve caber nas vagas. Quiz usa pontuação, sem sorteio.',
  );
export type CommunityEvent = z.infer<typeof eventSchema>;
export type EventPublication =
  | { channelId: string; status: 'PUBLISHED'; messageId: string }
  | { channelId: string; status: 'FAILED'; error: string; messageId?: string };
type QuizAttempt = { eventId: string; index: number; score: number; deadline: string; finished: boolean };
export class EventService {
  constructor(readonly kernel: Kernel) {}
  async manage(a: Actor, action: string, input: unknown, id?: string, confirmed = false) {
    managerOnly(a);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'criar' || action === 'editar') {
        const data = { ...eventSchema.parse(input), winners: [] };
        requireThat(new Date(data.endsAt) > ctx.now, 'PAST', 'Agende o encerramento no futuro.');
        const key = id ?? randomUUID();
        if (action === 'editar') {
          const old = await ctx.must<CommunityEvent>('event', key);
          requireThat(old.status === 'SCHEDULED', 'FROZEN', 'Evento já iniciado.');
          const participants = await ctx.tx.domainRecord.count({
            where: this.participants(ctx, key),
          });
          requireThat(
            participants === 0 ||
              (data.capacity >= participants &&
                data.type === old.data.type &&
                data.roleId === old.data.roleId &&
                data.channelId === old.data.channelId),
            'FROZEN',
            'Com inscrições ativas, mantenha o tipo, o cargo e o canal, e ofereça vagas para todos os inscritos.',
          );
          requireThat(
            !old.data.channelId || data.channelId === old.data.channelId,
            'FROZEN',
            'Mantenha o canal da publicação original.',
          );
        } else {
          if (await ctx.get('event', key, false)) return { id: key };
          const open = await ctx.tx.domainRecord.count({
            where: { guildId: a.guildId, kind: 'event', status: { in: ['SCHEDULED', 'ACTIVE'] } },
          });
          requireThat(open < 1000, 'LIMIT', 'Há eventos demais em andamento ou agendados.');
        }
        await ctx.put('event', key, data, { status: 'SCHEDULED', expiresAt: new Date(data.startsAt) });
        if (new Date(data.startsAt) <= ctx.now) await this.start(ctx, key, data);
        else await ctx.emit('event.scheduled', { eventId: key, name: data.name, startsAt: data.startsAt });
        return { id: key };
      }
      confirm(confirmed);
      const row = await ctx.must<CommunityEvent>('event', id ?? '');
      if (action === 'publicar') {
        requireThat(row.data.channelId, 'INVALID_CHANNEL', 'Este evento não tem canal de publicação.');
        await ctx.emit('event.publish_requested', { eventId: row.key });
        return { id: row.key, status: row.status };
      }
      if (action === 'iniciar') {
        requireThat(
          row.status === 'SCHEDULED' && new Date(row.data.endsAt) > ctx.now,
          'INVALID_STATE',
          'Evento indisponível.',
        );
        return this.start(ctx, row.key, row.data);
      }
      if (action === 'encerrar') {
        requireThat(['ACTIVE', 'SCHEDULED'].includes(row.status), 'CLOSED', 'Evento encerrado.');
        return this.close(ctx, row.key, row.data);
      }
      if (action === 'cancelar') {
        requireThat(['ACTIVE', 'SCHEDULED'].includes(row.status), 'CLOSED', 'Evento encerrado.');
        await ctx.put('event', row.key, row.data, { status: 'CANCELLED', expiresAt: null });
        await ctx.emit('event.cancelled', { eventId: row.key }, `event-cancelled:${row.key}`);
        return { id: row.key, status: 'CANCELLED' };
      }
      requireThat(action === 'premiar', 'INVALID', 'Ação de evento desconhecida.');
      const data = z
        .object({ userId: snowflake, points: z.number().int().min(0).max(1000) })
        .strict()
        .parse(input);
      requireThat(
        row.status === 'CLOSED' && !['QUIZ', 'GIVEAWAY'].includes(row.data.type) && !row.data.winnerCount,
        'NOT_CLOSED',
        'Premiação manual exige evento não quiz encerrado.',
      );
      const participant = await ctx.must('event_participant', `${row.key}:${data.userId}`);
      requireThat(participant.status === 'ACTIVE', 'NOT_PARTICIPANT', 'Membro não inscrito.');
      await ctx.emit(
        'quiz.completed',
        { eventId: row.key, userId: data.userId, points: data.points },
        `event-reward:${row.key}:${data.userId}`,
      );
      return { status: 'REWARDED' };
    });
  }
  private async start(ctx: Context, id: string, data: CommunityEvent) {
    await ctx.put('event', id, data, { status: 'ACTIVE', expiresAt: new Date(data.endsAt) });
    await ctx.emit('event.started', { eventId: id, name: data.name }, `event-started:${id}`);
    return { id, status: 'ACTIVE' };
  }
  private async close(ctx: Context, id: string, data: CommunityEvent) {
    if (data.type === 'QUIZ')
      for (const attempt of await ctx.list<QuizAttempt>(
        'quiz_attempt',
        { key: { startsWith: `${id}:` } },
        1000,
      ))
        if (attempt.data.score > 0)
          await ctx.emit(
            'quiz.completed',
            {
              eventId: id,
              userId: attempt.userId,
              points: Math.floor((data.reward * attempt.data.score) / data.questions.length),
            },
            `event-reward:${id}:${attempt.userId}`,
          );
    if (data.winnerCount) {
      const entries = await ctx.tx.domainRecord.findMany({
        where: { ...this.participants(ctx, id), userId: { not: null } },
        select: { userId: true },
      });
      const eligible = entries.map((entry) => entry.userId!);
      const winners: string[] = [];
      while (winners.length < data.winnerCount! && eligible.length)
        winners.push(eligible.splice(randomInt(eligible.length), 1)[0]);
      data = { ...data, winners };
    }
    await ctx.put('event', id, data, { status: 'CLOSED', expiresAt: null });
    await ctx.emit('event.closed', { eventId: id, name: data.name }, `event-closed:${id}`);
    return { id, status: 'CLOSED' };
  }
  private participants(ctx: Context, id: string) {
    return {
      guildId: ctx.actor.guildId,
      kind: 'event_participant',
      key: { startsWith: `${id}:` },
      status: 'ACTIVE',
    };
  }
  async dashboard(a: Actor) {
    managerOnly(a);
    return this.kernel.run(a, async (ctx) => {
      const rows = await ctx.list<CommunityEvent>('event', {}, 50);
      return Promise.all(
        rows.map(async (row) => ({
          ...row.data,
          id: row.key,
          status: row.status,
          participants: await ctx.tx.domainRecord.count({ where: this.participants(ctx, row.key) }),
          publication: (await ctx.get<EventPublication>('event_publication', row.key, false))?.data ?? null,
        })),
      );
    });
  }
  async list(a: Actor) {
    return this.kernel.run(a, async (ctx) =>
      (await ctx.list<CommunityEvent>('event', {}, 50)).map((row) => ({
        id: row.key,
        status: row.status,
        name: row.data.name,
        type: row.data.type,
        category: row.data.category,
        channelId: row.data.channelId,
        startsAt: row.data.startsAt,
        endsAt: row.data.endsAt,
        image: row.data.image,
        ...(row.data.winnerCount
          ? { prize: row.data.prize, winnerCount: row.data.winnerCount, winners: row.data.winners ?? [] }
          : {}),
        ...(row.status === 'CLOSED'
          ? { questions: row.data.questions }
          : { questionCount: row.data.questions.length }),
      })),
    );
  }
  async participate(a: Actor, id: string, leave = false) {
    return this.kernel.run(a, async (ctx) => {
      const row = await ctx.must<CommunityEvent>('event', id);
      requireThat(
        leave || !row.data.roleId || a.roles.includes(row.data.roleId),
        'FORBIDDEN',
        'Você precisa do cargo indicado para participar.',
      );
      requireThat(
        ['SCHEDULED', 'ACTIVE'].includes(row.status) && new Date(row.data.endsAt) > ctx.now,
        'CLOSED',
        'Inscrições encerradas.',
      );
      const key = `${id}:${a.userId}`,
        prior = await ctx.get('event_participant', key, false);
      if ((leave && prior?.status !== 'ACTIVE') || (!leave && prior?.status === 'ACTIVE')) return prior;
      if (!leave) {
        const count = await ctx.tx.domainRecord.count({
          where: {
            guildId: a.guildId,
            kind: 'event_participant',
            key: { startsWith: `${id}:` },
            status: 'ACTIVE',
          },
        });
        requireThat(count < row.data.capacity, 'FULL', 'Evento lotado.');
      }
      if (leave)
        requireThat(
          !(await ctx.get('quiz_attempt', key, false)),
          'STARTED',
          'Não é possível sair após iniciar o quiz.',
        );
      return ctx.put(
        'event_participant',
        key,
        { eventId: id },
        { userId: a.userId, status: leave ? 'LEFT' : 'ACTIVE' },
      );
    });
  }
  async quiz(a: Actor, id?: string, category?: string, answer?: number, questionIndex?: number) {
    return this.kernel.run(a, async (ctx) => {
      const event = id
        ? await ctx.must<CommunityEvent>('event', id)
        : (await ctx.list<CommunityEvent>('event', { status: 'ACTIVE' })).find(
            (e) => e.data.type === 'QUIZ' && (!category || e.data.category === category),
          );
      requireThat(event && event.data.type === 'QUIZ', 'NOT_FOUND', 'Quiz não encontrado.');
      const e = event.data;
      requireThat(
        event.status === 'ACTIVE' && new Date(e.endsAt) > ctx.now,
        'QUIZ_EXPIRED',
        'Quiz encerrado.',
      );
      const key = `${event.key}:${a.userId}`;
      const participant = await ctx.must('event_participant', key);
      requireThat(participant.status === 'ACTIVE', 'NOT_PARTICIPANT', 'Inscreva-se no evento primeiro.');
      const row = await ctx.get<QuizAttempt>('quiz_attempt', key, false);
      const attempt: QuizAttempt = row?.data ?? {
        eventId: event.key,
        index: 0,
        score: 0,
        deadline: new Date(
          Math.min(ctx.now.getTime() + e.questions[0].seconds * 1000, new Date(e.endsAt).getTime()),
        ).toISOString(),
        finished: false,
      };
      requireThat(!attempt.finished, 'COMPLETED', 'Você já finalizou este quiz.');
      if (answer !== undefined)
        requireThat(
          questionIndex === attempt.index,
          'STALE_QUESTION',
          'Informe o índice da questão atual; resposta repetida ou desatualizada.',
        );
      const timedOut = ctx.now > new Date(attempt.deadline);
      if (answer !== undefined || timedOut) {
        const q = e.questions[attempt.index];
        if (answer !== undefined)
          z.number()
            .int()
            .min(0)
            .max(q.options.length - 1)
            .parse(answer);
        if (!timedOut && answer === q.answer) attempt.score++;
        await ctx.put(
          'quiz_answer',
          `${key}:${attempt.index}`,
          { answer: timedOut ? null : answer, question: attempt.index },
          { userId: a.userId },
        );
        await ctx.emit(
          'quiz.answered',
          { eventId: event.key, userId: a.userId, question: attempt.index },
          `quiz-answer:${key}:${attempt.index}`,
        );
        attempt.index++;
        attempt.finished = attempt.index >= e.questions.length;
        if (!attempt.finished)
          attempt.deadline = new Date(
            Math.min(
              ctx.now.getTime() + e.questions[attempt.index].seconds * 1000,
              new Date(e.endsAt).getTime(),
            ),
          ).toISOString();
      }
      await ctx.put('quiz_attempt', key, attempt, {
        userId: a.userId,
        status: attempt.finished ? 'FINISHED' : 'ACTIVE',
        score: attempt.score,
        expiresAt: new Date(attempt.deadline),
      });
      if (attempt.finished)
        return {
          eventId: event.key,
          status: 'FINISHED',
          message: 'Respostas registradas. Resultados após o encerramento.',
        };
      const q = e.questions[attempt.index];
      return {
        eventId: event.key,
        index: attempt.index,
        text: q.text,
        options: q.options,
        deadline: attempt.deadline,
      };
    });
  }
  async results(a: Actor, history = false) {
    return this.kernel.run(a, async (ctx) => {
      const closed = await ctx.list<CommunityEvent>('event', { status: 'CLOSED' }, 10000);
      const ids = closed.map((e) => e.key);
      return (await ctx.list<QuizAttempt>('quiz_attempt', history ? { userId: a.userId } : {}, 10000))
        .filter((r) => ids.includes(r.data.eventId))
        .slice(0, 30);
    });
  }
  async tick(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      for (const event of await ctx.list<CommunityEvent>(
        'event',
        { status: { in: ['SCHEDULED', 'ACTIVE'] } },
        1000,
      )) {
        if (new Date(event.data.endsAt) <= ctx.now) await this.close(ctx, event.key, event.data);
        else if (event.status === 'SCHEDULED' && new Date(event.data.startsAt) <= ctx.now)
          await this.start(ctx, event.key, event.data);
        else if (
          event.status === 'SCHEDULED' &&
          (event.data.reminderMinutes ?? 10) > 0 &&
          new Date(event.data.startsAt).getTime() - ctx.now.getTime() <=
            (event.data.reminderMinutes ?? 10) * 60000
        )
          await ctx.emit(
            'event.reminder',
            { eventId: event.key, name: event.data.name },
            `event-reminder:${event.key}:${event.data.startsAt}`,
          );
      }
    });
  }
}
