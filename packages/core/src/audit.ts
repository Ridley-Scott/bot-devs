import type { Prisma } from '@prisma/client';
export async function recordAudit(tx: Prisma.TransactionClient, data: Prisma.AuditLogUncheckedCreateInput) {
  const audit = await tx.auditLog.create({ data });
  const settings = await tx.domainRecord.findUnique({
    where: { guildId_kind_key: { guildId: data.guildId, kind: 'settings', key: 'logs' } },
  });
  const config = settings?.data as { enabled?: boolean; channelId?: string } | undefined;
  if (config?.enabled && config.channelId && data.actorId !== '00000000000000000') {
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
