import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, Context, admin, managerOnly, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
export const trustedRewardEvents = [
  'challenge.completed',
  'battle.finished',
  'tournament.closed',
  'question.resolved',
  'quiz.completed',
] as const;
export const achievementSchema = z
  .object({
    name: z.string().min(3).max(80),
    description: z.string().min(10).max(500),
    rarity: z.enum(['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'SECRET', 'SEASONAL']),
    event: z.enum(trustedRewardEvents),
    target: z.number().int().min(1).max(100000),
    rewardXp: z.number().int().min(0).max(10000).default(100),
    endsAt: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();
type Achievement = z.infer<typeof achievementSchema> & { version: number };
type MemberAchievement = {
  achievementId: string;
  progress: number;
  rewarded: boolean;
  rewardXp: number;
  unlockedAt?: string;
};
export class AchievementService {
  constructor(readonly kernel: Kernel) {}
  private async unlock(
    ctx: Context,
    id: string,
    userId: string,
    definition: Achievement,
    progress: MemberAchievement,
  ) {
    if (progress.unlockedAt) return;
    progress.progress = Math.max(progress.progress, definition.target);
    progress.unlockedAt = ctx.now.toISOString();
    if (!progress.rewarded) {
      await ctx.credit(
        userId,
        'xp',
        definition.rewardXp,
        `achievement:${id}:${userId}`,
        'Conquista desbloqueada',
      );
      progress.rewarded = true;
      progress.rewardXp = definition.rewardXp;
    }
    await ctx.put('member_achievement', `${id}:${userId}`, progress, { userId, status: 'UNLOCKED' });
    await ctx.emit(
      'achievement.unlocked',
      { achievementId: id, userId },
      `achievement-unlocked:${ctx.actor.guildId}:${id}:${userId}`,
    );
  }
  async consume(eventId: string) {
    const event = await this.kernel.db.outboxEvent.findUnique({ where: { id: eventId } });
    if (!event || !trustedRewardEvents.includes(event.type as never)) return;
    const parsed = z
      .object({ userId: snowflake, points: z.number().int().min(0).max(10000).default(0) })
      .passthrough()
      .safeParse(event.payload);
    if (!parsed.success) return;
    const payload = parsed.data;
    const actor: Actor = { guildId: event.guildId, userId: '00000000000000000', roles: [], manager: false };
    await this.kernel.run(actor, async (ctx) => {
      if (await ctx.get('event_receipt', event.id, false)) return;
      await ctx.credit(payload.userId, 'xp', payload.points, `event-xp:${event.id}`, 'Atividade validada');
      await ctx.credit(
        payload.userId,
        'coins',
        payload.points,
        `event-coins:${event.id}`,
        'Atividade validada',
      );
      if (typeof payload.squadId === 'string') {
        const squad = await ctx.must('squad', payload.squadId);
        await ctx.put('squad', squad.key, squad.data, { score: squad.score + payload.points });
        await ctx.put(
          'squad_score',
          event.id,
          { squadId: squad.key, userId: payload.userId, points: payload.points },
          { score: payload.points },
        );
      }
      for (const definition of await ctx.list<Achievement>('achievement', { status: 'ACTIVE' }, 10000)) {
        const a = definition.data;
        if (a.event !== event.type || (a.endsAt && new Date(a.endsAt) < event.createdAt)) continue;
        const key = `${definition.key}:${payload.userId}`,
          existing = await ctx.get<MemberAchievement>('member_achievement', key, false);
        if (existing?.status === 'REVOKED' || existing?.data.unlockedAt) continue;
        const progress = existing?.data ?? {
          achievementId: definition.key,
          progress: 0,
          rewarded: false,
          rewardXp: 0,
        };
        progress.progress++;
        await ctx.put('member_achievement', key, progress, { userId: payload.userId, status: 'PROGRESS' });
        await ctx.emit(
          'achievement.progressed',
          { achievementId: definition.key, userId: payload.userId, progress: progress.progress },
          `achievement-progress:${event.id}:${definition.key}`,
        );
        if (progress.progress >= a.target)
          await this.unlock(ctx, definition.key, payload.userId, a, progress);
      }
      await ctx.put('event_receipt', event.id, { processed: true });
    });
  }
  async catalog(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      const owned = await ctx.list<MemberAchievement>('member_achievement', { userId: a.userId }, 10000);
      return (await ctx.list<Achievement>('achievement', { status: 'ACTIVE' }, 1000))
        .filter(
          (row) =>
            row.data.rarity !== 'SECRET' ||
            owned.some((m) => m.data.achievementId === row.key && m.data.unlockedAt),
        )
        .map((row) => ({
          ...row,
          progress: owned.find((m) => m.data.achievementId === row.key)?.data.progress ?? 0,
        }));
    });
  }
  async manage(a: Actor, action: string, input: unknown, id?: string, userId?: string, confirmed = false) {
    return this.kernel.run(a, async (ctx) => {
      if (action === 'criar' || action === 'editar') {
        managerOnly(a);
        confirm(confirmed);
        const data = achievementSchema.parse(input);
        const key = id ?? randomUUID();
        let version = 1;
        if (action === 'editar') {
          const old = await ctx.must<Achievement>('achievement', key);
          requireThat(
            !(await ctx.list('member_achievement', { key: { startsWith: `${key}:` } }, 1)).length,
            'FROZEN',
            'Conquista já possui progresso; crie uma nova versão com outro ID.',
          );
          version = old.data.version + 1;
        }
        return ctx.put(
          'achievement',
          key,
          { ...data, version },
          { expiresAt: data.endsAt ? new Date(data.endsAt) : null },
        );
      }
      admin(a);
      confirm(confirmed);
      requireThat(id && userId, 'INVALID', 'Informe conquista e usuário.');
      snowflake.parse(userId);
      const definition = await ctx.must<Achievement>('achievement', id),
        key = `${id}:${userId}`;
      const old = await ctx.get<MemberAchievement>('member_achievement', key, false),
        progress = old?.data ?? { achievementId: id, progress: 0, rewarded: false, rewardXp: 0 };
      if (action === 'conceder') {
        requireThat(
          old?.status !== 'REVOKED',
          'REVOKED',
          'Conquista revogada não pode gerar nova premiação.',
        );
        await this.unlock(ctx, id, userId, definition.data, progress);
        return { status: 'UNLOCKED' };
      }
      requireThat(old, 'NOT_FOUND', 'Usuário não possui esta conquista.');
      if (old.status === 'REVOKED') return { status: 'REVOKED' };
      if (progress.rewarded) {
        const account = await ctx.account(userId);
        await ctx.credit(
          userId,
          'xp',
          -Math.min(account.xp, progress.rewardXp),
          `achievement-revoke:${id}:${userId}`,
          'Conquista revogada',
        );
      }
      await ctx.put('member_achievement', key, progress, { status: 'REVOKED' });
      await ctx.emit(
        'achievement.revoked',
        { achievementId: id, userId },
        `achievement-revoked:${a.guildId}:${key}`,
      );
      return { status: 'REVOKED' };
    });
  }
  async equip(a: Actor, ids: string[]) {
    z.array(z.string())
      .max(3)
      .refine((v) => new Set(v).size === v.length)
      .parse(ids);
    return this.kernel.run(a, async (ctx) => {
      for (const id of ids) {
        const row = await ctx.must<MemberAchievement>('member_achievement', `${id}:${a.userId}`);
        requireThat(
          ['UNLOCKED', 'EQUIPPED'].includes(row.status),
          'NOT_OWNED',
          'Você não possui esta medalha.',
        );
      }
      for (const row of await ctx.list<MemberAchievement>('member_achievement', { userId: a.userId }, 1000))
        if (['UNLOCKED', 'EQUIPPED'].includes(row.status))
          await ctx.put('member_achievement', row.key, row.data, {
            status: ids.includes(row.data.achievementId) ? 'EQUIPPED' : 'UNLOCKED',
          });
      return { equipped: ids };
    });
  }
  async ranking(a: Actor) {
    return this.kernel.run(a, (ctx) =>
      ctx.tx.domainRecord.groupBy({
        by: ['userId'],
        where: { guildId: a.guildId, kind: 'member_achievement', status: { in: ['UNLOCKED', 'EQUIPPED'] } },
        _count: true,
        orderBy: { _count: { id: 'desc' } },
        take: 20,
      }),
    );
  }
}
