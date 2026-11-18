import { z } from 'zod';
import { Kernel, admin } from './kernel.js';
import { requireThat, type Actor } from './schemas.js';
import {
  serverLogSettingsSchema,
  serverLogCategories,
  storeServerLog,
  type ServerLogEvent,
} from './server-log-store.js';
export const serverLogQuerySchema = z
  .object({
    category: z.enum(serverLogCategories).optional(),
    q: z.string().trim().max(100).default(''),
    actorId: z
      .string()
      .regex(/^\d{17,20}$/)
      .optional(),
    page: z.coerce.number().int().min(0).max(999).default(0),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
  })
  .strict();
export class ServerLogs {
  constructor(readonly kernel: Kernel) {}
  async settings(guildId: string) {
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId, kind: 'settings', key: 'server_logs' } },
    });
    return serverLogSettingsSchema.parse(row?.data ?? {});
  }
  async authorize(a: Actor) {
    const cfg = await this.settings(a.guildId);
    requireThat(
      a.admin || a.manager || a.roles.some((id) => cfg.viewerRoleIds.includes(id)),
      'FORBIDDEN',
      'Os logs do servidor são restritos à equipe autorizada.',
    );
    return cfg;
  }
  async configure(a: Actor, input: unknown) {
    admin(a);
    const cfg = serverLogSettingsSchema.parse(input);
    return this.kernel.run(a, async (ctx) => {
      await ctx.put('settings', 'server_logs', cfg);
      return cfg;
    });
  }
  async capture(guildId: string, event: ServerLogEvent, dedupe?: string) {
    return this.kernel.run({ guildId, userId: '00000000000000000', roles: [], manager: false }, (ctx) =>
      storeServerLog(ctx.tx, guildId, event, ctx.now, dedupe),
    );
  }
  async list(a: Actor, query: unknown = {}) {
    const cfg = await this.authorize(a),
      q = serverLogQuerySchema.parse(query);
    const where = {
      guildId: a.guildId,
      kind: 'server_log',
      ...(q.actorId ? { userId: q.actorId } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
      AND: [
        ...(q.category ? [{ data: { path: ['category'], equals: q.category } }] : []),
        ...(q.q ? [{ OR: [{ data: { path: ['search'], string_contains: q.q.toLowerCase() } }] }] : []),
      ],
    };
    const [items, total, total24h] = await Promise.all([
      this.kernel.db.domainRecord.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 40,
        skip: q.page * 40,
      }),
      this.kernel.db.domainRecord.count({ where }),
      this.kernel.db.domainRecord.count({
        where: {
          guildId: a.guildId,
          kind: 'server_log',
          createdAt: { gte: new Date(this.kernel.clock().getTime() - 86400000) },
        },
      }),
    ]);
    return { items, total, total24h, page: q.page, enabled: cfg.enabled, canConfigure: Boolean(a.admin) };
  }
}
