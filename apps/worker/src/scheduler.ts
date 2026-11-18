import type { Queue } from 'bullmq';
import type { PrismaClient } from '@prisma/client';

export async function reconcile(db: PrismaClient, queue: Queue, now = Date.now()) {
  for (const batch of await db.domainRecord.findMany({
    where: { kind: 'sticker_import', status: 'ACTIVE', expiresAt: { lte: new Date(now) } },
    select: { key: true, guildId: true },
    take: 50,
  }))
    await queue.add(
      'stickers',
      { id: batch.key, guildId: batch.guildId },
      {
        jobId: `stickers-${batch.key}-${Math.floor(now / 15000)}`,
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
  for (const guild of await db.guild.findMany({ select: { id: true } }))
    await queue.add(
      'maintenance',
      { guildId: guild.id },
      {
        jobId: `maintenance-${guild.id}-${Math.floor(now / 60000)}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 120 },
        removeOnFail: false,
      },
    );
  const challenges = await db.challenge.findMany({
    where: { status: { in: ['SCHEDULED', 'OPEN'] } },
    select: { id: true, guildId: true, status: true, publishAt: true, closesAt: true },
  });
  for (const c of challenges) {
    const options = {
      attempts: 6,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: false as const,
    };
    if (c.status === 'SCHEDULED')
      await queue.add(
        'tick',
        { guildId: c.guildId, challengeId: c.id },
        { ...options, jobId: `publish-${c.id}`, delay: Math.max(0, c.publishAt!.getTime() - now) },
      );
    await queue.add(
      'tick',
      { guildId: c.guildId, challengeId: c.id },
      { ...options, jobId: `close-${c.id}`, delay: Math.max(0, c.closesAt.getTime() - now) },
    );
  }
  const events = await db.outboxEvent.findMany({
    where: { deliveredAt: null },
    select: { id: true, type: true },
    orderBy: { createdAt: 'asc' },
    take: 500,
  });
  for (const event of events)
    await queue.add(
      'event',
      { eventId: event.id },
      {
        jobId: `event-${event.id}`,
        attempts: event.type === 'library.publish_requested' ? 8 : 6,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
}
