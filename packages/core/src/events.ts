import { randomUUID } from 'node:crypto';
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
    name: z.string().min(3).max(100),
    type: z.enum(['QUIZ', 'BUG_HUNT', 'CODE_SPRINT', 'WORKSHOP', 'TOURNAMENT']),
    category: z.string().min(1).max(50),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    capacity: z.number().int().min(1).max(1000).default(100),
    reward: z.number().int().min(0).max(1000).default(50),
    questions: z.array(questionSchema).max(30).default([]),
  })
  .strict()
  .refine(
    (e) => new Date(e.endsAt) > new Date(e.startsAt) && (e.type !== 'QUIZ' || e.questions.length > 0),
    'Datas inválidas ou quiz sem questões.',
  );
export type CommunityEvent = z.infer<typeof eventSchema>;
type QuizAttempt = { eventId: string; index: number; score: number; deadline: string; finished: boolean };
export class EventService {
  constructor(readonly kernel: Kernel) {}
  async manage(a: Actor, action: string, input: unknown, id?: string, confirmed = false) {
    managerOnly(a);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'criar' || action === 'editar') {
        const data = eventSchema.parse(input);
        requireThat(new Date(data.startsAt) > ctx.now, 'PAST', 'Agende o início no futuro.');
        const key = id ?? randomUUID();
        if (action === 'editar') {
          const old = await ctx.must<CommunityEvent>('event', key);
          requireThat(old.status === 'SCHEDULED', 'FROZEN', 'Evento já iniciado.');
        }
        await ctx.put('event', key, data, { status: 'SCHEDULED', expiresAt: new Date(data.startsAt) });
        await ctx.emit(
          'event.scheduled',
          { eventId: key, name: data.name, startsAt: data.startsAt },
          `event-scheduled:${key}:${data.startsAt}`,
        );
        return { id: key };
      }
      confirm(confirmed);
      const row = await ctx.must<CommunityEvent>('event', id ?? '');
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
      const data = z
        .object({ userId: snowflake, points: z.number().int().min(0).max(1000) })
        .strict()
        .parse(input);
      requireThat(
        row.status === 'CLOSED' && row.data.type !== 'QUIZ',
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
    await ctx.put('event', id, data, { status: 'CLOSED', expiresAt: null });
    await ctx.emit('event.closed', { eventId: id, name: data.name }, `event-closed:${id}`);
    return { id, status: 'CLOSED' };
  }
  async list(a: Actor) {
    return this.kernel.run(a, async (ctx) =>
      (await ctx.list<CommunityEvent>('event', {}, 50)).map((row) => ({
        id: row.key,
        status: row.status,
        name: row.data.name,
        type: row.data.type,
        category: row.data.category,
        startsAt: row.data.startsAt,
        endsAt: row.data.endsAt,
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
        ['SCHEDULED', 'ACTIVE'].includes(row.status) && new Date(row.data.endsAt) > ctx.now,
        'CLOSED',
        'Inscrições encerradas.',
      );
      const key = `${id}:${a.userId}`,
        prior = await ctx.get('event_participant', key, false);
      if (!leave && prior?.status !== 'ACTIVE') {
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
          new Date(event.data.startsAt).getTime() - ctx.now.getTime() <= 600000
        )
          await ctx.emit(
            'event.reminder',
            { eventId: event.key, name: event.data.name },
            `event-reminder:${event.key}`,
          );
      }
    });
  }
}
