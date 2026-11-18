import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

export const serverLogCategories = [
  'members',
  'roles',
  'channels',
  'messages',
  'voice',
  'moderation',
  'server',
  'commands',
  'publications',
  'panel',
] as const;
const snowflake = z.string().regex(/^\d{17,20}$/);
export const serverLogSettingsSchema = z
  .object({
    enabled: z.boolean().default(false),
    channelId: snowflake.or(z.literal('')).default(''),
    categories: z
      .array(z.enum(serverLogCategories))
      .max(10)
      .default([...serverLogCategories]),
    viewerRoleIds: z.array(snowflake).max(30).default([]),
    excludedChannelIds: z.array(snowflake).max(50).default([]),
    logBots: z.boolean().default(false),
    discordAudit: z.boolean().default(true),
  })
  .strict();
export type ServerLogSettings = z.infer<typeof serverLogSettingsSchema>;
export const serverLogEventSchema = z
  .object({
    category: z.enum(serverLogCategories),
    event: z.string().max(90),
    title: z.string().max(180),
    actorId: snowflake.optional(),
    actorName: z.string().max(100).optional(),
    targetId: z.string().max(100).optional(),
    targetName: z.string().max(180).optional(),
    channelId: snowflake.optional(),
    source: z.enum(['discord', 'discord-audit', 'panel', 'bot']).default('discord'),
    level: z.enum(['info', 'warning', 'danger']).default('info'),
    changes: z
      .array(
        z
          .object({ field: z.string().max(80), before: z.string().max(350), after: z.string().max(350) })
          .strict(),
      )
      .max(15)
      .default([]),
    note: z.string().max(400).optional(),
  })
  .strict();
export type ServerLogEvent = z.infer<typeof serverLogEventSchema>;
export function redactLog(value: string) {
  return value
    .replace(/https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, '[webhook protegido]')
    .replace(
      /\b(?:mfa\.[\w-]{20,}|[\w-]{23,28}\.[\w-]{6}\.[\w-]{20,}|dckr_pat_[\w-]+|gh[pousr]_[\w]+)\b/g,
      '[segredo protegido]',
    )
    .replace(/((?:token|secret|password|senha|authorization|api[_-]?key)\s*[=:]\s*)\S+/gi, '$1[protegido]');
}
export async function storeServerLog(
  tx: Prisma.TransactionClient,
  guildId: string,
  input: ServerLogEvent,
  now = new Date(),
  dedupe?: string,
) {
  const row = await tx.domainRecord.findUnique({
    where: { guildId_kind_key: { guildId, kind: 'settings', key: 'server_logs' } },
  });
  const cfg = serverLogSettingsSchema.parse(row?.data ?? {});
  const event = serverLogEventSchema.parse(input);
  if (
    !cfg.enabled ||
    !cfg.categories.includes(event.category) ||
    (event.channelId &&
      (event.channelId === cfg.channelId || cfg.excludedChannelIds.includes(event.channelId)))
  )
    return null;
  // Structured metadata only: message bodies, file contents, tokens and HTTP payloads never enter this store.
  const clean = JSON.parse(
    JSON.stringify(
      {
        ...event,
        search: [event.title, event.event, event.actorName, event.targetName, event.targetId]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      },
      (_key, value) => (typeof value === 'string' ? redactLog(value) : value),
    ),
  ) as Prisma.InputJsonValue;
  const key = dedupe ?? randomUUID();
  const saved = await tx.domainRecord.upsert({
    where: { guildId_kind_key: { guildId, kind: 'server_log', key } },
    create: { guildId, kind: 'server_log', key, data: clean, createdAt: now, userId: event.actorId },
    update: {},
  });
  if (cfg.channelId)
    await tx.outboxEvent.upsert({
      where: { idempotencyKey: `serverlog:${guildId}:${key}` },
      create: {
        guildId,
        actorId: event.actorId ?? '00000000000000000',
        type: 'serverlog.recorded',
        idempotencyKey: `serverlog:${guildId}:${key}`,
        payload: { logKey: saved.key },
        createdAt: now,
      },
      update: {},
    });
  return saved;
}

// Only field names and a small set of safe public metadata are projected from internal audit records.
export async function projectServerAudit(
  tx: Prisma.TransactionClient,
  audit: Prisma.AuditLogUncheckedCreateInput,
) {
  if (audit.actorId === '00000000000000000') return;
  const action = audit.action;
  const category =
    action.startsWith('library.') || action === 'communication.sent'
      ? 'publications'
      : action.startsWith('moderation.') ||
          action.startsWith('moderation_case.') ||
          action.startsWith('automod_incident.')
        ? 'moderation'
        : action.startsWith('role.')
          ? 'roles'
          : action === 'settings.updated' ||
              action === 'guild.configured' ||
              action.startsWith('staff.') ||
              action.startsWith('panel.') ||
              action.startsWith('dashboard.access.') ||
              action.startsWith('bot.profile_') ||
              action.startsWith('roles.')
            ? 'panel'
            : null;
  if (!category) return;
  const before = (audit.before ?? {}) as Record<string, unknown>,
    after = (audit.after ?? {}) as Record<string, unknown>;
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .slice(0, 15);
  const visible = new Set([
    'title',
    'channelId',
    'enabled',
    'revision',
    'imageCount',
    'result',
    'status',
    'requestedBy',
    'messageId',
    'version',
    'project',
    'action',
    'actorId',
    'userId',
    'minutes',
    'count',
    'seconds',
    'until',
    'name',
    'color',
  ]);
  const value = (key: string, v: unknown) =>
    v == null
      ? '—'
      : visible.has(key) && ['string', 'boolean', 'number'].includes(typeof v)
        ? String(v).slice(0, 350)
        : '[valor protegido]';
  await storeServerLog(tx, audit.guildId, {
    category,
    event: action,
    title:
      category === 'publications'
        ? 'Publicação da biblioteca'
        : category === 'moderation'
          ? 'Ação de moderação'
          : 'Configuração atualizada',
    actorId: audit.actorId,
    targetId: String(audit.targetId).slice(0, 100),
    source: 'panel',
    level: 'info',
    changes: fields.map((field) => ({
      field,
      before: value(field, before[field]),
      after: value(field, after[field]),
    })),
  });
}
