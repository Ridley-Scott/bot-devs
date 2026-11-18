import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
export interface ChannelAccessPort {
  canView(a: Actor, channelId: string): Promise<boolean>;
}
export function redactSecrets(text: string) {
  return text
    .replace(
      /(?:tb_live_[\w-]{16,}|dckr_pat_[\w-]{16,}|gh[pousr]_[\w]{16,}|mfa\.[\w-]{20,}|[\w-]{24,}\.[\w-]{6}\.[\w-]{25,}|sk-[\w-]{16,}|(?:token|password|senha|api[_-]?key)\s*[:=]\s*["']?[^\s"']+)/gi,
      '[SEGREDO REMOVIDO]',
    )
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[EMAIL REMOVIDO]')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF REMOVIDO]');
}
export const questionSchema = z
  .object({
    title: z.string().min(5).max(100),
    technology: z.string().min(1).max(40),
    context: z.string().min(20).max(3000),
    code: z.string().max(6000).default(''),
    error: z.string().max(2000).default(''),
  })
  .strict();
export type Question = z.infer<typeof questionSchema> & {
  author: string;
  channelId: string;
  threadId?: string;
  assignee?: string;
  acceptedAnswer?: string;
  rewarded: boolean;
};
type Answer = { questionId: string; author: string; content: string };
export class QuestionService {
  constructor(
    readonly kernel: Kernel,
    readonly access: ChannelAccessPort,
  ) {}
  private async channel(a: Actor) {
    const config = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: a.guildId, kind: 'settings', key: 'questions' } },
    });
    const data = z
      .object({ channelId: snowflake })
      .passthrough()
      .parse(config?.data ?? {});
    requireThat(
      await this.access.canView(a, data.channelId),
      'FORBIDDEN',
      'Você não pode acessar o canal de dúvidas.',
    );
    return data.channelId;
  }
  async configure(a: Actor, input: unknown, confirmed: boolean) {
    admin(a);
    confirm(confirmed);
    const data = z
      .object({ channelId: snowflake, escalationHours: z.number().int().min(1).max(168).default(24) })
      .strict()
      .parse(input);
    requireThat(await this.access.canView(a, data.channelId), 'FORBIDDEN', 'Canal inacessível.');
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'questions', data));
  }
  async create(a: Actor, input: unknown) {
    const raw = questionSchema.parse(input),
      channelId = await this.channel(a);
    const data = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, redactSecrets(v)])) as z.infer<
      typeof questionSchema
    >;
    return this.kernel.run(a, async (ctx) => {
      const open = await ctx.list<Question>('question', {
        userId: a.userId,
        status: { in: ['OPEN', 'WAITING', 'IN_REVIEW'] },
      });
      requireThat(open.length < 5, 'LIMIT', 'Resolva ou feche dúvidas existentes antes de abrir outras.');
      const id = randomUUID();
      await ctx.put(
        'question',
        id,
        { ...data, author: a.userId, channelId, rewarded: false } satisfies Question,
        { userId: a.userId, status: 'OPEN', expiresAt: new Date(ctx.now.getTime() + 86400000) },
      );
      await ctx.emit('question.created', { questionId: id, channelId }, `question-created:${id}`);
      return { id };
    });
  }
  async execute(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        id: z.string().optional(),
        answerId: z.string().optional(),
        text: z.string().max(6000).optional(),
        query: z.string().max(80).optional(),
        userId: snowflake.optional(),
        reason: z.string().min(10).max(500).optional(),
        verified: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    await this.channel(a);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'buscar' || action === 'minhas') {
        const rows = await ctx.list<Question>(
          'question',
          action === 'minhas' ? { userId: a.userId } : {},
          1000,
        );
        const visible = [];
        for (const row of rows)
          if (
            (!d.query ||
              `${row.data.title} ${row.data.technology}`.toLowerCase().includes(d.query.toLowerCase())) &&
            (await this.access.canView(a, row.data.threadId ?? row.data.channelId))
          )
            visible.push(row);
        return visible.slice(0, 30);
      }
      const row = await ctx.must<Question>('question', d.id ?? ''),
        q = row.data;
      requireThat(
        await this.access.canView(a, q.threadId ?? q.channelId),
        'FORBIDDEN',
        'Você não pode acessar esta dúvida.',
      );
      if (action === 'responder') {
        requireThat(['OPEN', 'WAITING', 'IN_REVIEW'].includes(row.status), 'CLOSED', 'Dúvida encerrada.');
        requireThat(d.text && d.text.trim().length >= 10, 'INVALID', 'Resposta muito curta.');
        const id = randomUUID();
        await ctx.put(
          'question_answer',
          id,
          { questionId: row.key, author: a.userId, content: redactSecrets(d.text) } satisfies Answer,
          { userId: a.userId },
        );
        await ctx.emit(
          'question.answered',
          { questionId: row.key, answerId: id, userId: a.userId },
          `question-answer:${id}`,
        );
        return { id };
      }
      const owner = q.author === a.userId;
      if (!owner) {
        ctx.staff();
        requireThat(d.reason, 'REASON_REQUIRED', 'Intervenções exigem justificativa.');
      }
      if (action === 'resolver') {
        requireThat(
          ['OPEN', 'WAITING', 'IN_REVIEW'].includes(row.status) ||
            (row.status === 'RESOLVED' && d.verified && d.answerId === q.acceptedAnswer),
          'CLOSED',
          'Dúvida já encerrada.',
        );
        requireThat(d.answerId, 'INVALID', 'Informe a resposta aceita.');
        const answer = await ctx.must<Answer>('question_answer', d.answerId);
        requireThat(
          answer.data.questionId === row.key,
          'INVALID_ANSWER',
          'Resposta pertence a outra dúvida.',
        );
        q.acceptedAnswer = answer.key;
        await ctx.put('question', row.key, q, { status: 'RESOLVED', expiresAt: null });
        await ctx.emit(
          'question.resolved',
          { questionId: row.key, answerId: answer.key },
          `question-resolved:${row.key}:${answer.key}`,
        );
        // Reward requires independent mentor validation; owner acceptance alone cannot mint currency.
        if (!q.rewarded && answer.data.author !== q.author && d.verified) {
          ctx.staff();
          requireThat(
            a.userId !== answer.data.author,
            'SELF_REVIEW',
            'A validação deve ser independente do autor da resposta.',
          );
          q.rewarded = true;
          await ctx.put('question', row.key, q);
          await ctx.emit(
            'question.resolved',
            { questionId: row.key, userId: answer.data.author, points: 30, answerId: answer.key },
            `question-reward:${row.key}`,
          );
        }
      } else if (action === 'reabrir') {
        requireThat(['RESOLVED', 'CLOSED'].includes(row.status), 'INVALID_STATE', 'Dúvida já aberta.');
        await ctx.put('question', row.key, q, {
          status: 'OPEN',
          expiresAt: new Date(ctx.now.getTime() + 86400000),
        });
        await ctx.emit(
          'question.reopened',
          { questionId: row.key },
          `question-reopened:${row.key}:${ctx.now.toISOString()}`,
        );
      } else if (action === 'chamar-mentor')
        await ctx.put('question', row.key, q, { status: 'WAITING', expiresAt: ctx.now });
      else if (action === 'atribuir') {
        ctx.staff();
        requireThat(d.userId, 'INVALID', 'Informe o responsável.');
        q.assignee = d.userId;
        await ctx.put('question', row.key, q, { status: 'IN_REVIEW' });
      } else if (action === 'fechar') {
        ctx.staff();
        await ctx.put('question', row.key, q, { status: 'CLOSED', expiresAt: null });
      } else throw Error('unknown_question_action');
      return { id: row.key, status: (await ctx.must('question', row.key)).status };
    });
  }
}
