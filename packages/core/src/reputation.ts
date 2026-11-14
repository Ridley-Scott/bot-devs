import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
export interface EvidencePort {
  verify(a: Actor, url: string, targetId: string): Promise<void>;
}
type Vote = { giver: string; recipient: string; reason: string; evidence: string; flags: string[] };
const limitsSchema = z
  .object({
    dailyLimit: z.number().int().min(1).max(20).default(5),
    cooldownHours: z.number().min(1).max(168).default(1),
    pairDays: z.number().min(1).max(365).default(7),
  })
  .strict();
export class ReputationService {
  constructor(
    readonly kernel: Kernel,
    readonly evidence: EvidencePort,
  ) {}
  async give(a: Actor, input: unknown) {
    const d = z
      .object({ userId: snowflake, reason: z.string().trim().min(15).max(500), evidence: z.url().max(200) })
      .strict()
      .parse(input);
    requireThat(d.userId !== a.userId, 'SELF_VOTE', 'Você não pode dar reputação a si mesmo.');
    await this.evidence.verify(a, d.evidence, d.userId);
    return this.kernel.run(a, async (ctx) => {
      const config = limitsSchema.parse((await ctx.get('settings', 'reputation', false))?.data ?? {});
      const evidenceKey = `${a.userId}:${createHash('sha256').update(d.evidence).digest('hex')}`;
      requireThat(
        !(await ctx.get('reputation_evidence', evidenceKey, false)),
        'DUPLICATE',
        'Esta evidência já foi avaliada por você.',
      );
      const recent = await ctx.list<Vote>(
        'reputation_vote',
        {
          userId: a.userId,
          createdAt: { gte: new Date(ctx.now.getTime() - Math.max(config.pairDays, 1) * 86400000) },
        },
        10000,
      );
      requireThat(
        !recent.some((v) => v.data.evidence === d.evidence),
        'DUPLICATE',
        'Esta evidência já foi avaliada por você.',
      );
      requireThat(
        !recent.some((v) => v.data.recipient === d.userId),
        'PAIR_LIMIT',
        'Aguarde o prazo para avaliar este membro novamente.',
      );
      requireThat(
        recent.filter((v) => v.createdAt.getTime() > ctx.now.getTime() - 86400000).length < config.dailyLimit,
        'DAILY_LIMIT',
        'Limite diário de reputação atingido.',
      );
      requireThat(
        !recent.some((v) => v.createdAt.getTime() > ctx.now.getTime() - config.cooldownHours * 3600000),
        'COOLDOWN',
        'Aguarde antes de dar reputação novamente.',
      );
      const reciprocal = (
        await ctx.list<Vote>('reputation_vote', {
          userId: d.userId,
          createdAt: { gte: new Date(ctx.now.getTime() - 7 * 86400000) },
        })
      ).some((v) => v.data.recipient === a.userId);
      const id = randomUUID(),
        flags = reciprocal ? ['RECIPROCAL_VOTE'] : [];
      await ctx.put(
        'reputation_vote',
        id,
        {
          giver: a.userId,
          recipient: d.userId,
          reason: d.reason,
          evidence: d.evidence,
          flags,
        } satisfies Vote,
        { userId: a.userId, status: reciprocal ? 'FLAGGED' : 'VALID' },
      );
      await ctx.put('reputation_evidence', evidenceKey, { voteId: id }, { userId: a.userId });
      await ctx.emit(
        reciprocal ? 'reputation.flagged' : 'reputation.received',
        { voteId: id, userId: d.userId },
        `rep:${id}`,
      );
      return { id, status: reciprocal ? 'FLAGGED' : 'VALID' };
    });
  }
  async execute(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        id: z.string().optional(),
        userId: snowflake.optional(),
        reason: z.string().min(10).max(500).optional(),
        confirm: z.boolean().optional(),
        settings: limitsSchema.optional(),
      })
      .strict()
      .parse(input);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'configurar') {
        admin(a);
        confirm(d.confirm);
        requireThat(d.settings, 'INVALID', 'Informe as configurações.');
        return ctx.put('settings', 'reputation', d.settings);
      }
      if (action === 'ranking') {
        const votes = await ctx.list<Vote>('reputation_vote', { status: 'VALID' }, 10000),
          scores = new Map<string, number>();
        for (const vote of votes) scores.set(vote.data.recipient, (scores.get(vote.data.recipient) ?? 0) + 1);
        return [...scores]
          .sort((x, y) => y[1] - x[1])
          .slice(0, 20)
          .map(([userId, reputation]) => ({ userId, reputation }));
      }
      if (action === 'perfil' || action === 'historico') {
        const votes = await ctx.list<Vote>('reputation_vote', { status: 'VALID' }, 10000),
          userId = d.userId ?? a.userId;
        const rows = votes.filter((v) => v.data.recipient === userId);
        return action === 'perfil' ? { userId, reputation: rows.length } : rows.slice(0, 30);
      }
      if (action === 'investigar') {
        requireThat(a.moderator || a.admin, 'FORBIDDEN', 'Ação restrita à moderação.');
        return ctx.list<Vote>('reputation_vote', { status: 'FLAGGED' }, 50);
      }
      const vote = await ctx.must<Vote>('reputation_vote', d.id ?? '');
      requireThat(d.reason, 'INVALID', 'Informe uma justificativa.');
      if (action === 'denunciar') {
        await ctx.put(
          'reputation_flag',
          `${vote.key}:${a.userId}`,
          { reason: d.reason, voteId: vote.key },
          { userId: a.userId },
        );
        await ctx.emit('reputation.flagged', { voteId: vote.key }, `rep-report:${vote.key}:${a.userId}`);
        return { status: 'REPORTED' };
      }
      requireThat(a.moderator || a.admin, 'FORBIDDEN', 'Ação restrita à moderação.');
      confirm(d.confirm);
      await ctx.put('reputation_vote', vote.key, vote.data, { status: 'REVERSED' });
      await ctx.emit(
        'reputation.reversed',
        { voteId: vote.key, userId: vote.data.recipient, reason: d.reason },
        `rep-reversed:${vote.key}`,
      );
      return { status: 'REVERSED' };
    });
  }
}
