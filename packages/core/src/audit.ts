import type { Prisma } from '@prisma/client';
import { projectServerAudit } from './server-log-store.js';
export async function recordAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  const audit = await tx.auditLog.create({ data });
  await projectServerAudit(tx, data);
  const settings = await tx.domainRecord.findUnique({
    where: { guildId_kind_key: { guildId: data.guildId, kind: 'settings', key: 'logs' } },
  });
  const config = settings?.data as { enabled?: boolean; channelId?: string } | undefined;
  const operational = [
    'automod_window.updated',
    'raid_window.updated',
    'message_fingerprint.updated',
    'message_xp.updated',
    'event_receipt.updated',
  ];
  if (
    config?.enabled &&
    config.channelId &&
    data.actorId !== '00000000000000000' &&
    !operational.includes(data.action)
  ) {
    await tx.outboxEvent.create({
      data: {
        guildId: data.guildId,
        actorId: data.actorId,
        type: 'audit.created',
        idempotencyKey: `audit:${audit.id}`,
        payload: { auditId: audit.id },
      },
    });
  }
  return audit;
}
