import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm, type Context } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';

export const levelConfigSchema = z
  .object({
    base: z.number().int().min(10).max(10000).default(100),
    cooldownSeconds: z.number().int().min(10).max(86400).default(60),
    dailyCap: z.number().int().min(0).max(10000).default(200),
    messageXp: z.number().int().min(0).max(100).default(10),
    excludedChannels: z.array(snowflake).max(100).default([]),
    roles: z
      .array(z.object({ level: z.number().int().min(1).max(1000), roleId: snowflake }))
      .max(30)
      .default([]),
  })
  .strict();
export type LevelConfig = z.infer<typeof levelConfigSchema>;
export const levelFor = (xp: number, base = 100) => Math.floor(Math.sqrt(xp / base));
export type RoleRule = { name: string; roleId: string; type: 'LANGUAGE' | 'INTEREST' };
export class LevelService {
  constructor(readonly kernel: Kernel) {}
  async configure(a: Actor, input: unknown, confirmed: boolean) {
    admin(a);
    confirm(confirmed);
    const data = levelConfigSchema.parse(input);
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'levels', data));
  }
  async message(a: Actor, channelId: string, content: string, messageId: string) {
    return this.kernel.run(a, async (ctx) => {
      const cfg = levelConfigSchema.parse(
        (await ctx.get<LevelConfig>('settings', 'levels', false))?.data ?? {},
      );
      if (content.trim().length < 20 || cfg.excludedChannels.includes(channelId)) return { granted: 0 };
      const hash = createHash('sha256')
        .update(content.trim().toLowerCase().replace(/\s+/g, ' '))
        .digest('hex');
      const fingerprint = `${a.userId}:${ctx.now.toISOString().slice(0, 10)}:${hash}`;
      if (await ctx.get('message_fingerprint', fingerprint, false)) return { granted: 0 };
      const last = await ctx.get<{ hash: string; at: string }>('message_xp', a.userId, false);
      if (
        last &&
        (last.data.hash === hash ||
          ctx.now.getTime() - new Date(last.data.at).getTime() < cfg.cooldownSeconds * 1000)
      )
        return { granted: 0 };
      const since = new Date(ctx.now);
      since.setUTCHours(0, 0, 0, 0);
      const sum = await ctx.tx.ledgerEntry.aggregate({
        where: {
          guildId: a.guildId,
          userId: a.userId,
          metric: 'xp',
          reason: 'Mensagem qualificada',
          createdAt: { gte: since },
        },
        _sum: { amount: true },
      });
      const amount = Math.max(0, Math.min(cfg.messageXp, cfg.dailyCap - (sum._sum.amount ?? 0)));
      if (amount) {
        await ctx.credit(a.userId, 'xp', amount, `message:${messageId}`, 'Mensagem qualificada');
        await ctx.put('message_xp', a.userId, { hash, at: ctx.now.toISOString() }, { userId: a.userId });
        await ctx.put(
          'message_fingerprint',
          fingerprint,
          { hash },
          { userId: a.userId, expiresAt: new Date(ctx.now.getTime() + 86400000) },
        );
      }
      return { granted: amount };
    });
  }
  async profile(a: Actor, userId = a.userId) {
    snowflake.parse(userId);
    return this.kernel.run(a, async (ctx) => {
      const account = await ctx.account(userId),
        cfg = levelConfigSchema.parse((await ctx.get<LevelConfig>('settings', 'levels', false))?.data ?? {}),
        level = levelFor(account.xp, cfg.base);
      const titleRow = await ctx.get<{ title: string }>('profile_title', userId, false);
      const title =
        titleRow?.status === 'ACTIVE' && (!titleRow.expiresAt || titleRow.expiresAt > ctx.now)
          ? titleRow.data.title
          : undefined;
      return {
        userId,
        xp: account.xp,
        level,
        nextLevelXp: (level + 1) ** 2 * cfg.base,
        progress: (account.xp - level ** 2 * cfg.base) / ((2 * level + 1) * cfg.base),
        title,
        medals: await ctx.list('member_achievement', { userId, status: 'EQUIPPED' }, 3),
      };
    });
  }
  async ranking(a: Actor, period = 'geral') {
    return this.kernel.run(a, async (ctx) => {
      if (period === 'geral')
        return ctx.tx.account.findMany({
          where: { guildId: a.guildId },
          select: { userId: true, xp: true },
          orderBy: { xp: 'desc' },
          take: 20,
        });
      const days = period === 'diario' ? 1 : period === 'semanal' ? 7 : 30;
      return ctx.tx.ledgerEntry.groupBy({
        by: ['userId'],
        where: {
          guildId: a.guildId,
          metric: 'xp',
          createdAt: { gte: new Date(ctx.now.getTime() - days * 86400000) },
        },
        _sum: { amount: true },
        orderBy: { _sum: { amount: 'desc' } },
        take: 20,
      });
    });
  }
  async history(a: Actor) {
    return this.kernel.run(a, (ctx) =>
      ctx.tx.ledgerEntry.findMany({
        where: { guildId: a.guildId, userId: a.userId, metric: 'xp' },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    );
  }
  async adjust(a: Actor, userId: string, action: string, value: number, reason: string, requestId: string) {
    admin(a);
    snowflake.parse(userId);
    z.number().int().min(0).max(1000000).parse(value);
    z.string().min(10).max(500).parse(reason);
    return this.kernel.run(a, async (ctx) => {
      const prior = await ctx.tx.ledgerEntry.findUnique({
        where: { guildId_key: { guildId: a.guildId, key: `xp-admin:${requestId}` } },
      });
      if (prior) return prior;
      const account = await ctx.account(userId);
      const delta = action === 'definir' ? value - account.xp : action === 'remover' ? -value : value;
      return ctx.credit(userId, 'xp', delta, `xp-admin:${requestId}`, reason);
    });
  }
  async roles(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        roleId: snowflake.optional(),
        name: z.string().min(2).max(60).optional(),
        type: z.enum(['LANGUAGE', 'INTEREST']).optional(),
        confirm: z.boolean().optional(),
        remove: z.boolean().default(false),
      })
      .strict()
      .parse(input);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'listar') return ctx.list<RoleRule>('custom_role');
      requireThat(d.roleId, 'INVALID', 'Informe o cargo.');
      if (action === 'configurar') {
        admin(a);
        confirm(d.confirm);
        requireThat(d.name && d.type, 'INVALID', 'Informe nome e tipo.');
        return ctx.put('custom_role', d.roleId, { name: d.name, roleId: d.roleId, type: d.type });
      }
      await ctx.must<RoleRule>('custom_role', d.roleId);
      return ctx.put(
        'role_choice',
        `${a.userId}:${d.roleId}`,
        { roleId: d.roleId },
        { userId: a.userId, status: d.remove ? 'REMOVED' : 'ACTIVE' },
      );
    });
  }
  async title(a: Actor, title: string) {
    z.string().min(1).max(80).parse(title);
    return this.kernel.run(a, async (ctx) => {
      const items = await ctx.list<{ type: string; value: string }>(
        'inventory',
        { userId: a.userId, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: ctx.now } }] },
        1000,
      );
      const item = items.find((i) => i.data.type === 'TITLE' && i.data.value === title);
      requireThat(item, 'NOT_OWNED', 'Você não possui esse título ativo.');
      return ctx.put(
        'profile_title',
        a.userId,
        { title, inventoryId: item.key },
        { userId: a.userId, status: 'ACTIVE', expiresAt: item.expiresAt },
      );
    });
  }
}
