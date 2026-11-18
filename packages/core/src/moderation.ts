import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
import { redactSecrets } from './questions.js';
import { storeServerLog } from './server-log-store.js';
export const moderationInput = z
  .object({
    userId: snowflake.optional(),
    channelId: snowflake.optional(),
    reason: z.string().trim().min(10).max(500),
    minutes: z.number().int().min(1).max(40320).optional(),
    count: z.number().int().min(1).max(100).optional(),
    seconds: z.number().int().min(0).max(21600).optional(),
    confirm: z.boolean(),
  })
  .strict();
export type ModerationAction = z.infer<typeof moderationInput> & {
  action: string;
  actorId: string;
  until?: string;
  messageIds?: string[];
  previousSend?: boolean | null;
};
export interface ModerationPort {
  prepare(a: Actor, action: ModerationAction): Promise<ModerationAction>;
  perform(guildId: string, action: ModerationAction): Promise<void>;
}
export const automodSchema = z
  .object({
    enabled: z.boolean().default(false),
    floodCount: z.number().int().min(3).max(30).default(6),
    mentionLimit: z.number().int().min(1).max(30).default(5),
    blockInvites: z.boolean().default(true),
    blockEveryone: z.boolean().default(true),
    maxLinks: z.number().int().min(0).max(30).default(5),
    capsPercent: z.number().int().min(0).max(100).default(85),
    words: z.array(z.string().min(2).max(80)).max(100).default([]),
    blockedDomains: z.array(z.string().min(3).max(100)).max(100).default([]),
    excludedRoles: z.array(snowflake).max(50).default([]),
    excludedChannels: z.array(snowflake).max(100).default([]),
    logChannelId: snowflake.optional(),
    raidThreshold: z.number().int().min(3).max(100).default(10),
  })
  .strict();
export class ModerationService {
  constructor(
    readonly kernel: Kernel,
    readonly port: ModerationPort,
  ) {}
  async configure(a: Actor, input: unknown, confirmed: boolean) {
    admin(a);
    confirm(confirmed);
    const config = automodSchema.parse(input);
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'moderation', config));
  }
  async request(a: Actor, action: string, input: unknown, requestId: string) {
    requireThat(a.moderator || a.admin, 'FORBIDDEN', 'Ação restrita à moderação.');
    const d = moderationInput.parse(input);
    confirm(d.confirm);
    const prepared = await this.port.prepare(a, {
      ...d,
      action,
      actorId: a.userId,
      ...(d.minutes
        ? { until: new Date(this.kernel.clock().getTime() + d.minutes * 60000).toISOString() }
        : {}),
    });
    return this.kernel.run(a, async (ctx) => {
      const prior = await ctx.get('moderation_case', requestId, false);
      if (prior) return { id: requestId, status: prior.status };
      await ctx.put('moderation_case', requestId, prepared, {
        userId: d.userId ?? a.userId,
        status: 'PENDING',
      });
      await ctx.emit('moderation.case_created', { caseId: requestId }, `mod-case:${a.guildId}:${requestId}`);
      return { id: requestId, status: 'PENDING' };
    });
  }
  async process(guildId: string, caseId: string) {
    const system: Actor = { guildId, userId: '00000000000000000', roles: [], manager: false };
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId, kind: 'moderation_case', key: caseId } },
    });
    if (!row || row.status === 'APPLIED') return;
    const action = row.data as unknown as ModerationAction;
    try {
      await this.port.perform(guildId, action);
    } catch (error) {
      await this.kernel.run(system, async (ctx) => {
        await ctx.put('moderation_case', caseId, action, { status: 'RETRYING' });
        await storeServerLog(
          ctx.tx,
          guildId,
          {
            category: 'moderation',
            event: 'moderation.failed',
            title: 'Ação de moderação aguardando nova tentativa',
            actorId: action.actorId,
            targetId: action.userId ?? caseId,
            channelId: action.channelId,
            source: 'bot',
            level: 'warning',
            changes: [{ field: 'Ação', before: 'Solicitada', after: action.action }],
            note: 'Falha de dependência ou permissão. A conclusão não foi confirmada.',
          },
          ctx.now,
          `mod-failed:${caseId}`,
        );
        await ctx.tx.auditLog.create({
          data: {
            guildId,
            actorId: action.actorId,
            action: 'moderation.failed',
            targetId: caseId,
            result: 'DEPENDENCY_OR_PERMISSION_FAILURE',
          },
        });
      });
      throw error;
    }
    await this.kernel.run(system, async (ctx) => {
      await ctx.put('moderation_case', caseId, action, { status: 'APPLIED' });
      await storeServerLog(
        ctx.tx,
        guildId,
        {
          category: 'moderation',
          event: 'moderation.applied',
          title: 'Ação de moderação aplicada',
          actorId: action.actorId,
          targetId: action.userId ?? caseId,
          channelId: action.channelId,
          source: 'bot',
          level: 'warning',
          changes: [{ field: 'Ação', before: 'Solicitada', after: action.action }],
          note: 'Execução confirmada pelo bot. O motivo privado não é copiado.',
        },
        ctx.now,
        `mod-applied:${caseId}`,
      );
    });
  }
  async warnings(a: Actor, userId?: string, removeId?: string, confirmed = false) {
    requireThat(a.moderator || a.admin, 'FORBIDDEN', 'Ação restrita à moderação.');
    return this.kernel.run(a, async (ctx) => {
      if (removeId) {
        confirm(confirmed);
        const row = await ctx.must<ModerationAction>('moderation_case', removeId);
        requireThat(row.data.action === 'warn', 'INVALID', 'Registro não é uma advertência.');
        return ctx.put('moderation_case', row.key, row.data, { status: 'REVOKED' });
      }
      return (
        await ctx.list<ModerationAction>(
          'moderation_case',
          { ...(userId ? { userId } : {}), status: 'APPLIED' },
          1000,
        )
      )
        .filter((c) => c.data.action === 'warn')
        .slice(0, 30);
    });
  }
  async message(
    a: Actor,
    input: { channelId: string; messageId: string; content: string; mentions: number },
  ) {
    return this.kernel.run(a, async (ctx) => {
      const config = automodSchema.parse((await ctx.get('settings', 'moderation', false))?.data ?? {});
      if (
        !config.enabled ||
        a.admin ||
        a.moderator ||
        a.roles.some((r) => config.excludedRoles.includes(r)) ||
        config.excludedChannels.includes(input.channelId)
      )
        return;
      const key = `${a.userId}:${input.channelId}`,
        old = await ctx.get<{ at: string; count: number }>('automod_window', key, false);
      const count =
        old && ctx.now.getTime() - new Date(old.data.at).getTime() < 10000 ? old.data.count + 1 : 1;
      await ctx.put(
        'automod_window',
        key,
        { at: count === 1 ? ctx.now.toISOString() : old!.data.at, count },
        { userId: a.userId, expiresAt: new Date(ctx.now.getTime() + 60000) },
      );
      const reasons = [];
      if (count >= config.floodCount) reasons.push('flood');
      if (input.mentions > config.mentionLimit) reasons.push('mentions');
      if (config.blockEveryone && /@(everyone|here)\b/.test(input.content)) reasons.push('mass_mention');
      const letters = input.content.match(/[A-Za-zÀ-ÿ]/g) ?? [];
      if (
        config.capsPercent &&
        letters.length >= 20 &&
        (letters.filter((letter) => letter === letter.toUpperCase()).length / letters.length) * 100 >=
          config.capsPercent
      )
        reasons.push('caps');
      if (config.blockInvites && /discord(?:\.gg|\.com\/invite)\//i.test(input.content))
        reasons.push('invite');
      if (config.words.some((w) => input.content.toLowerCase().includes(w.toLowerCase())))
        reasons.push('word');
      const urls = input.content.match(/https?:\/\/[^\s<>]+/g) ?? [];
      if (urls.length > config.maxLinks) reasons.push('links');
      if (
        urls.some((u) => {
          try {
            const host = new URL(u).hostname;
            return config.blockedDomains.some((d) => host === d || host.endsWith(`.${d}`));
          } catch {
            return false;
          }
        })
      )
        reasons.push('domain');
      if (reasons.length) {
        await ctx.put(
          'automod_incident',
          input.messageId,
          { channelId: input.channelId, messageId: input.messageId, reasons },
          { userId: a.userId },
        );
        await ctx.emit(
          'automod.detected',
          { channelId: input.channelId, messageId: input.messageId, reasons, userId: a.userId },
          `automod:${a.guildId}:${input.messageId}`,
        );
      }
      return { reasons };
    });
  }
  async joined(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      const config = automodSchema.parse((await ctx.get('settings', 'moderation', false))?.data ?? {});
      if (!config.enabled) return;
      const minute = Math.floor(ctx.now.getTime() / 60000).toString(),
        row = await ctx.get<{ count: number }>('raid_window', minute, false),
        count = (row?.data.count ?? 0) + 1;
      await ctx.put('raid_window', minute, { count }, { expiresAt: new Date(ctx.now.getTime() + 120000) });
      if (count === config.raidThreshold)
        await ctx.emit('automod.raid', { count }, `raid:${a.guildId}:${minute}`);
    });
  }
}

export const ticketSettingsSchema = z
  .object({
    categoryId: snowflake,
    staffRoleIds: z.array(snowflake).min(1).max(20),
    retentionDays: z.number().int().min(1).max(90).default(7),
    escalationHours: z.number().int().min(1).max(72).default(1),
  })
  .strict();
export type TicketSettings = z.infer<typeof ticketSettingsSchema>;
export type Ticket = {
  author: string;
  subject: string;
  staffRoleIds: string[];
  participants: string[];
  categoryId: string;
  channelId?: string;
  assignee?: string;
  rating?: number;
  retentionDays: number;
  closedAt?: string;
};
export interface TicketPort {
  create(guildId: string, id: string, ticket: Ticket): Promise<string>;
  close(guildId: string, ticket: Ticket): Promise<void>;
  transcript(guildId: string, channelId: string): Promise<string>;
  sync(guildId: string, ticket: Ticket): Promise<void>;
}
export class TicketService {
  constructor(
    readonly kernel: Kernel,
    readonly port: TicketPort,
  ) {}
  async configure(a: Actor, input: unknown, confirmed: boolean) {
    admin(a);
    confirm(confirmed);
    const data = ticketSettingsSchema.parse(input);
    requireThat(
      !data.staffRoleIds.includes(a.guildId),
      'UNSAFE_ROLE',
      'O cargo @everyone não pode atender tickets privados.',
    );
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'tickets', data));
  }
  async execute(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        id: z.string().optional(),
        subject: z.string().min(5).max(100).optional(),
        userId: snowflake.optional(),
        rating: z.number().int().min(1).max(5).optional(),
        confirm: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'abrir') {
        requireThat(d.subject, 'INVALID', 'Informe o assunto.');
        const cfg = ticketSettingsSchema.parse((await ctx.must('settings', 'tickets')).data);
        const open = await ctx.list(
          'ticket',
          { userId: a.userId, status: { in: ['PENDING', 'OPEN', 'CLOSING'] } },
          3,
        );
        requireThat(open.length < 3, 'LIMIT', 'Você já possui três tickets em aberto.');
        const id = randomUUID();
        await ctx.put(
          'ticket',
          id,
          {
            author: a.userId,
            subject: redactSecrets(d.subject),
            staffRoleIds: cfg.staffRoleIds,
            participants: [],
            categoryId: cfg.categoryId,
            retentionDays: cfg.retentionDays,
          } satisfies Ticket,
          {
            userId: a.userId,
            status: 'PENDING',
            expiresAt: new Date(ctx.now.getTime() + cfg.escalationHours * 3600000),
          },
        );
        await ctx.emit('ticket.opened', { ticketId: id }, `ticket-open:${id}`);
        return { id, status: 'PENDING' };
      }
      const row = await ctx.must<Ticket>('ticket', d.id ?? ''),
        t = row.data;
      const staff = Boolean(a.admin || a.roles.some((r) => t.staffRoleIds.includes(r)));
      const participant = t.author === a.userId || t.participants.includes(a.userId);
      requireThat(staff || participant, 'FORBIDDEN', 'Você não tem acesso a este ticket.');
      if (action === 'avaliar') {
        requireThat(
          t.author === a.userId && row.status === 'CLOSED' && d.rating,
          'FORBIDDEN',
          'Somente o autor pode avaliar um ticket fechado.',
        );
        t.rating = d.rating;
        return ctx.put('ticket', row.key, t);
      }
      if (action === 'fechar') {
        confirm(d.confirm);
        requireThat(['OPEN', 'PENDING'].includes(row.status), 'CLOSED', 'Ticket já encerrado.');
        await ctx.put('ticket', row.key, t, { status: 'CLOSING' });
        await ctx.emit('ticket.closed', { ticketId: row.key }, `ticket-close:${row.key}`);
        return { status: 'CLOSING' };
      }
      requireThat(staff, 'FORBIDDEN', 'Ação restrita aos atendentes autorizados.');
      if (action === 'transcricao') {
        const transcript = await ctx.get<{ text: string }>('ticket_transcript', row.key, false);
        if (transcript && transcript.expiresAt! > ctx.now) return { transcript: transcript.data.text };
        requireThat(
          row.status === 'OPEN' && t.channelId,
          'UNAVAILABLE',
          'Transcrição expirada ou indisponível.',
        );
        return { transcript: await this.port.transcript(a.guildId, t.channelId) };
      }
      requireThat(row.status === 'OPEN', 'CLOSED', 'Ticket não está aberto.');
      if (action === 'assumir') {
        requireThat(!t.assignee || t.assignee === a.userId, 'CLAIMED', 'Ticket já atribuído.');
        t.assignee = a.userId;
      } else if (action === 'transferir') {
        requireThat(d.userId, 'INVALID', 'Informe o atendente.');
        t.assignee = d.userId;
      } else if (action === 'participante') {
        requireThat(d.userId, 'INVALID', 'Informe o participante.');
        t.participants = [...new Set([...t.participants, d.userId])];
      } else throw Error('unknown_ticket_action');
      await ctx.put('ticket', row.key, t);
      await ctx.emit(
        'ticket.assigned',
        { ticketId: row.key },
        `ticket-assigned:${row.key}:${ctx.now.toISOString()}`,
      );
      return { id: row.key, assignee: t.assignee };
    });
  }
  async process(guildId: string, id: string) {
    const a: Actor = { guildId, userId: '00000000000000000', roles: [], manager: false };
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId, kind: 'ticket', key: id } },
    });
    if (!row) return;
    const t = row.data as unknown as Ticket;
    if (row.status === 'PENDING') {
      t.channelId = await this.port.create(guildId, id, t);
      await this.kernel.run(a, (ctx) => ctx.put('ticket', id, t, { status: 'OPEN' }));
    } else if (row.status === 'CLOSING') {
      const text = t.channelId
        ? await this.port.transcript(guildId, t.channelId)
        : 'Ticket fechado antes da criação do canal.';
      await this.port.close(guildId, t);
      t.closedAt = this.kernel.clock().toISOString();
      await this.kernel.run(a, async (ctx) => {
        await ctx.put('ticket', id, t, { status: 'CLOSED', expiresAt: null });
        await ctx.tx.domainRecord.upsert({
          where: { guildId_kind_key: { guildId, kind: 'ticket_transcript', key: id } },
          create: {
            guildId,
            kind: 'ticket_transcript',
            key: id,
            data: { text },
            userId: t.author,
            expiresAt: new Date(ctx.now.getTime() + t.retentionDays * 86400000),
          },
          update: { data: { text } },
        });
        await ctx.audit('ticket.transcript_saved', id, null, { retentionDays: t.retentionDays });
      });
    } else if (row.status === 'OPEN') await this.port.sync(guildId, t);
  }
}
