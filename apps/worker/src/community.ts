import { Routes, type APIThreadChannel } from 'discord.js';
import { eventPublicationTypes, publishCommunityEvent } from './event-publication.js';
import {
  type CommunityRouter,
  type Actor,
  type InventoryItem,
  type LevelConfig,
  levelConfigSchema,
  levelFor,
  type Question,
  type Ticket,
  TextLibrary,
  LibraryPublisher,
} from '@dev/core';

export async function closeExhaustedLibraryEvent(router: CommunityRouter, eventId: string) {
  // Keep the event and FAILED delivery for inspection, but release the shared outbox to later work.
  await router.kernel.db.outboxEvent.updateMany({
    where: { id: eventId, type: 'library.publish_requested', deliveredAt: null },
    data: { deliveredAt: router.kernel.clock() },
  });
}

export async function communityEvent(router: CommunityRouter, eventId: string) {
  const db = router.kernel.db,
    event = await db.outboxEvent.findUniqueOrThrow({ where: { id: eventId } }),
    payload = event.payload as Record<string, unknown>;
  if (event.deliveredAt) return;
  if (eventPublicationTypes.includes(event.type) && typeof payload.eventId === 'string')
    await publishCommunityEvent(router, event, payload.eventId);
  await router.achievements.consume(event.id);
  if (event.type === 'library.publish_requested') {
    try {
      await new LibraryPublisher(new TextLibrary(router.kernel, router.discord), router.discord).deliver(
        event.guildId,
        String(payload.postId),
      );
    } catch (error) {
      const e = error as { code?: string | number; status?: number };
      const terminal =
        ['FORBIDDEN', 'NOT_FOUND', 'CHANNEL_CHANGED', 50013, 50001, 10003, 10008].includes(e.code ?? '') ||
        e.status === 403 ||
        e.status === 404;
      if (!terminal) throw error;
      // Delivery state remains FAILED in the library; consume terminal jobs so they do not poison the outbox.
    }
  }
  if (event.type === 'moderation.case_created')
    await router.moderation.process(event.guildId, String(payload.caseId));
  if (['ticket.opened', 'ticket.closed', 'ticket.assigned'].includes(event.type))
    await router.tickets.process(event.guildId, String(payload.ticketId));
  if (event.type === 'automod.detected')
    await router.discord.rest
      .delete(Routes.channelMessage(String(payload.channelId), String(payload.messageId)))
      .catch((e) => {
        if (e.status !== 404) throw e;
      });
  if (event.type === 'question.created') {
    const row = await db.domainRecord.findUniqueOrThrow({
        where: {
          guildId_kind_key: { guildId: event.guildId, kind: 'question', key: String(payload.questionId) },
        },
      }),
      q = row.data as unknown as Question;
    if (!q.threadId) {
      const active = (await router.discord.rest.get(Routes.guildActiveThreads(event.guildId))) as {
        threads: APIThreadChannel[];
      };
      let thread = active.threads.find((t) => t.parent_id === q.channelId && t.name.endsWith(row.key));
      if (!thread)
        thread = (await router.discord.rest.post(Routes.threads(q.channelId), {
          body: {
            name: `${q.title.slice(0, 60)} ${row.key}`,
            auto_archive_duration: 1440,
            message: {
              content: `${q.context.slice(0, 1400)}\nTecnologia: ${q.technology}\nAutor: <@${q.author}>\nID: ${row.key}`,
              allowed_mentions: { parse: [] },
            },
          },
        })) as APIThreadChannel;
      q.threadId = thread.id;
      await router.kernel.run(
        { guildId: event.guildId, userId: '00000000000000000', roles: [], manager: false },
        (ctx) => ctx.put('question', row.key, q),
      );
    }
  }
  if (
    ['question.answered', 'question.resolved', 'question.reopened'].includes(event.type) &&
    !payload.userId
  ) {
    const row = await db.domainRecord.findUnique({
      where: {
        guildId_kind_key: { guildId: event.guildId, kind: 'question', key: String(payload.questionId) },
      },
    });
    const q = row?.data as unknown as Question | undefined;
    if (q?.threadId)
      await router.discord.rest.post(Routes.channelMessages(q.threadId), {
        body: {
          content:
            event.type === 'question.resolved'
              ? `Solução aceita: ${String(payload.answerId)}. Consulte /duvida buscar para os detalhes.`
              : 'Dúvida reaberta.',
          allowed_mentions: { parse: [] },
          nonce: event.id.replaceAll('-', '').slice(0, 24),
          enforce_nonce: true,
        },
      });
  }
  if (event.type === 'question.answered') {
    const row = await db.domainRecord.findUniqueOrThrow({
      where: {
        guildId_kind_key: { guildId: event.guildId, kind: 'question', key: String(payload.questionId) },
      },
    });
    const q = row.data as unknown as Question;
    const answer = await db.domainRecord.findUniqueOrThrow({
      where: {
        guildId_kind_key: { guildId: event.guildId, kind: 'question_answer', key: String(payload.answerId) },
      },
    });
    if (q.threadId)
      await router.discord.rest.post(Routes.channelMessages(q.threadId), {
        body: {
          content: `Resposta ${answer.key}\n${(answer.data as { content: string }).content.slice(0, 1800)}`,
          allowed_mentions: { parse: [] },
          nonce: event.id.replaceAll('-', '').slice(0, 24),
          enforce_nonce: true,
        },
      });
  }
}
export async function maintenance(router: CommunityRouter, guildId: string) {
  const a: Actor = { guildId, userId: '00000000000000000', roles: [], manager: false };
  await router.battles.tick(a);
  await router.events.tick(a);
  await router.economy.expire(a);
  const db = router.kernel.db,
    now = router.kernel.clock();
  const accountRows = await db.account.findMany({ where: { guildId }, select: { userId: true, xp: true } });
  const selections = await db.domainRecord.findMany({
    where: { guildId, kind: { in: ['role_choice', 'inventory', 'managed_roles'] } },
  });
  const userIds = new Set([
    ...accountRows.map((x) => x.userId),
    ...selections.map((x) => x.userId).filter((x): x is string => Boolean(x)),
  ]);
  const configRow = await db.domainRecord.findUnique({
    where: { guildId_kind_key: { guildId, kind: 'settings', key: 'levels' } },
  });
  const cfg = levelConfigSchema.parse(configRow?.data ?? {});
  for (const userId of userIds) {
    const account = accountRows.find((x) => x.userId === userId),
      level = levelFor(account?.xp ?? 0, cfg.base),
      desired = new Set(cfg.roles.filter((r) => r.level <= level).map((r) => r.roleId));
    for (const row of selections.filter(
      (x) => x.userId === userId && x.status === 'ACTIVE' && (!x.expiresAt || x.expiresAt > now),
    )) {
      if (row.kind === 'role_choice') desired.add((row.data as { roleId: string }).roleId);
      if (row.kind === 'inventory') {
        const item = row.data as unknown as InventoryItem;
        if (item.type === 'ROLE' && item.used) desired.add(item.value);
      }
    }
    const managed = selections.find((x) => x.kind === 'managed_roles' && x.userId === userId),
      previous = (managed?.data as { roleIds: string[] } | undefined)?.roleIds ?? [];
    try {
      let member;
      try {
        member = await router.discord.context(guildId, userId);
      } catch (e) {
        if ((e as { status?: number }).status === 404) continue;
        throw e;
      }
      for (const role of desired)
        if (!member.member.roles.includes(role)) await router.discord.role(guildId, userId, role, true);
      for (const role of previous)
        if (!desired.has(role) && member.member.roles.includes(role))
          await router.discord.role(guildId, userId, role, false);
      if (JSON.stringify([...desired].sort()) !== JSON.stringify([...previous].sort()))
        await router.kernel.run(a, async (ctx) => {
          await ctx.put('managed_roles', userId, { roleIds: [...desired] }, { userId });
          await ctx.emit('role.eligible', { userId, roleIds: [...desired] });
        });
    } catch {
      console.warn('role_reconciliation_failed', { guildId, userId });
    }
  }
  await router.kernel.run(a, async (ctx) => {
    await ctx.tx.domainRecord.updateMany({
      where: {
        guildId,
        kind: { in: ['squad_invite', 'squad_request'] },
        status: 'PENDING',
        expiresAt: { lte: now },
      },
      data: { status: 'EXPIRED' },
    });
    for (const row of await ctx.list<Question>(
      'question',
      { status: { in: ['OPEN', 'WAITING', 'IN_REVIEW'] }, expiresAt: { lte: now } },
      1000,
    )) {
      await ctx.emit(
        'question.reminder',
        { questionId: row.key, assignee: row.data.assignee },
        `question-reminder:${row.key}`,
      );
      await ctx.put('question', row.key, row.data, { expiresAt: null });
    }
    for (const row of await ctx.list<Ticket>('ticket', { status: 'OPEN', expiresAt: { lte: now } }, 1000)) {
      if (!row.data.assignee)
        await ctx.emit('ticket.escalated', { ticketId: row.key }, `ticket-escalated:${row.key}`);
      await ctx.put('ticket', row.key, row.data, { expiresAt: null });
    }
    const counts = await ctx.tx.domainRecord.groupBy({
      by: ['kind', 'status'],
      where: { guildId },
      _count: true,
    });
    const dayCounts = await ctx.tx.$queryRaw<
      { day: string; count: number }[]
    >`SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day, count(*)::int AS count FROM challenge_submissions WHERE guild_id=${guildId} AND created_at>=${new Date(now.getTime() - 7 * 86400000)} GROUP BY day`;
    const activity = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(now.getTime() - (6 - i) * 86400000).toISOString().slice(0, 10);
      return { day, count: dayCounts.find((d) => d.day === day)?.count ?? 0 };
    });
    const snapshot = {
      members: await ctx.tx.account.count({ where: { guildId } }),
      challenges: await ctx.tx.challenge.count({ where: { guildId } }),
      activeChallenges: await ctx.tx.challenge.count({ where: { guildId, status: 'OPEN' } }),
      totalCoins:
        (await ctx.tx.account.aggregate({ where: { guildId }, _sum: { coins: true } }))._sum.coins ?? 0,
      records: counts,
      activity,
      updatedAt: now.toISOString(),
    };
    // Operational snapshots deliberately avoid one audit entry every 15 seconds.
    await ctx.tx.domainRecord.upsert({
      where: { guildId_kind_key: { guildId, kind: 'analytics', key: 'overview' } },
      create: { guildId, kind: 'analytics', key: 'overview', data: snapshot },
      update: { data: snapshot },
    });
    await ctx.tx.domainRecord.deleteMany({
      where: {
        guildId,
        kind: {
          in: ['ticket_transcript', 'automod_window', 'raid_window', 'ai_request', 'message_fingerprint'],
        },
        expiresAt: { lte: now },
      },
    });
  });
  for (const row of await db.domainRecord.findMany({
    where: { guildId, kind: 'ticket', status: 'CLOSED' },
  })) {
    const t = row.data as unknown as Ticket;
    if (t.closedAt && now.getTime() - new Date(t.closedAt).getTime() >= t.retentionDays * 86400000) {
      if (t.channelId)
        await router.discord.rest.delete(Routes.channel(t.channelId)).catch((e) => {
          if (e.status !== 404) throw e;
        });
      await router.kernel.run(a, (ctx) =>
        ctx.put(
          'ticket',
          row.key,
          {
            author: t.author,
            subject: 'Conteúdo removido após retenção',
            closedAt: t.closedAt,
            staffRoleIds: t.staffRoleIds,
            participants: [],
            categoryId: t.categoryId,
            retentionDays: t.retentionDays,
          },
          { status: 'PURGED' },
        ),
      );
    }
  }
  await db.oAuthSession.deleteMany({ where: { expiresAt: { lte: now } } });
}
