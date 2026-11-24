import { serverLogSettingsSchema, type ServerLogEvent } from '@dev/core';
import { createHash } from 'node:crypto';
import { REST, Routes, type APIEmbed } from 'discord.js';
import type { PrismaClient } from '@prisma/client';

export interface NotificationPort {
  send(channelId: string, content: string, eventId: string, embed?: APIEmbed): Promise<void>;
}
export class DiscordNotifications implements NotificationPort {
  constructor(private rest: REST) {}
  async send(channelId: string, content: string, eventId: string, embed?: APIEmbed) {
    const nonce = createHash('sha256').update(eventId).digest('hex').slice(0, 24);
    await this.rest.post(Routes.channelMessages(channelId), {
      body: {
        ...(embed ? { embeds: [embed] } : { content: content.slice(0, 2000) }),
        allowed_mentions: { parse: [] },
        nonce,
        enforce_nonce: true,
      },
    });
  }
}
export async function deliverEvent(db: PrismaClient, port: NotificationPort, eventId: string) {
  const event = await db.outboxEvent.findUnique({ where: { id: eventId } });
  if (!event || event.deliveredAt) return;
  if (event.type === 'serverlog.recorded') {
    const { logKey } = event.payload as { logKey: string };
    const [row, settings] = await Promise.all([
      db.domainRecord.findUnique({
        where: { guildId_kind_key: { guildId: event.guildId, kind: 'server_log', key: logKey } },
      }),
      db.domainRecord.findUnique({
        where: { guildId_kind_key: { guildId: event.guildId, kind: 'settings', key: 'server_logs' } },
      }),
    ]);
    const cfg = serverLogSettingsSchema.parse(settings?.data ?? {}),
      log = row?.data as ServerLogEvent | undefined;
    if (row && log && cfg.enabled && cfg.channelId && cfg.categories.includes(log.category)) {
      try {
        await port.send(cfg.channelId, log.title, event.id, {
          title: log.title,
          color: log.level === 'danger' ? 0xf39d96 : log.level === 'warning' ? 0xe9bd75 : 0x7edec7,
          description: log.note,
          fields: [
            {
              name: 'Responsável',
              value: log.actorId
                ? `<@${log.actorId}>${log.actorName ? ' · ' + log.actorName : ''}`
                : 'Não informado pelo Discord',
              inline: true,
            },
            {
              name: 'Alvo',
              value: (log.targetName ? `${log.targetName} · ` : '') + (log.targetId ?? 'Servidor'),
              inline: true,
            },
            ...(log.channelId ? [{ name: 'Canal', value: `<#${log.channelId}>`, inline: true }] : []),
            ...log.changes
              .slice(0, 6)
              .map((c) => ({ name: c.field, value: `Antes: ${c.before}\nDepois: ${c.after}`.slice(0, 600) })),
          ],
          timestamp: row.createdAt.toISOString(),
          footer: { text: `${log.category} · ${log.source} · ${logKey}` },
        });
      } catch (error) {
        const e = error as { status?: number };
        if (e.status !== 403 && e.status !== 404) throw error;
      }
    }
  }
  if (event.type === 'audit.created') {
    const payload = event.payload as { auditId: string };
    const [audit, settings] = await Promise.all([
      db.auditLog.findFirst({ where: { id: payload.auditId, guildId: event.guildId } }),
      db.domainRecord.findUnique({
        where: { guildId_kind_key: { guildId: event.guildId, kind: 'settings', key: 'logs' } },
      }),
    ]);
    const config = settings?.data as { enabled?: boolean; channelId?: string } | undefined;
    if (audit && config?.enabled && config.channelId)
      await port.send(config.channelId, `Registro: ${audit.action}`, event.id, {
        color: 0xc2f970,
        title: 'Dev Community · Registro de atividade',
        fields: [
          { name: 'Ação', value: audit.action.slice(0, 200) },
          { name: 'Responsável', value: audit.actorId, inline: true },
          { name: 'Referência', value: audit.targetId.slice(0, 200), inline: true },
          { name: 'Resultado', value: audit.result },
        ],
        timestamp: audit.createdAt.toISOString(),
        footer: { text: `Auditoria ${audit.id}` },
      });
  }
  if (['automod.detected', 'automod.raid'].includes(event.type)) {
    const settings = await db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: event.guildId, kind: 'settings', key: 'moderation' } },
    });
    const config = settings?.data as { logChannelId?: string } | undefined;
    if (config?.logChannelId) {
      const payload = event.payload as {
        userId?: string;
        channelId?: string;
        reasons?: string[];
        count?: number;
      };
      await port.send(config.logChannelId, 'Registro do automod', event.id, {
        color: 0xffb454,
        title: event.type === 'automod.raid' ? 'Automod · Alerta de entradas' : 'Automod · Mensagem removida',
        description:
          event.type === 'automod.raid'
            ? `${payload.count ?? 0} entradas em um minuto. Verifique a comunidade.`
            : 'Uma regra de proteção foi acionada. O conteúdo da mensagem não é publicado neste log.',
        fields:
          event.type === 'automod.detected'
            ? [
                { name: 'Membro', value: payload.userId ?? '—', inline: true },
                { name: 'Canal', value: payload.channelId ?? '—', inline: true },
                { name: 'Regras', value: (payload.reasons ?? []).join(', ') || '—' },
              ]
            : [],
        timestamp: event.createdAt.toISOString(),
      });
    }
  }
  if (['challenge.published', 'challenge.closed'].includes(event.type)) {
    const { challengeId } = event.payload as { challengeId: string };
    const c = await db.challenge.findUniqueOrThrow({
      where: { guildId_id: { guildId: event.guildId, id: challengeId } },
    });
    if (c.channelId && !(event.type === 'challenge.published' && c.status !== 'OPEN')) {
      const content =
        event.type === 'challenge.published'
          ? `🧩 ${c.title}\n${c.statement.slice(0, 1100)}\n\nID: ${c.id}\n${c.reward} pontos • prazo <t:${Math.floor(c.closesAt.getTime() / 1000)}:F>\nUse /desafio ver e /desafio participar.`
          : `${c.status === 'CANCELLED' ? '🚫 Cancelado' : '🏁 Encerrado'}: ${c.title}\nID: ${c.id}${c.status === 'CLOSED' ? '\nConsulte a solução com /desafio ver.' : ''}`;
      await port.send(c.channelId, content, event.id);
    }
  }
  if (
    [
      'event.started',
      'event.reminder',
      'ticket.escalated',
      'question.reminder',
      'inventory.item_expired',
    ].includes(event.type)
  ) {
    const guild = await db.guild.findUniqueOrThrow({ where: { id: event.guildId } });
    const channelId = (guild.config as { channelId: string }).channelId;
    const labels: Record<string, string> = {
      'event.started': 'Evento iniciado',
      'event.reminder': 'Um evento começa em breve',
      'ticket.escalated': 'Há um ticket aguardando atendimento',
      'question.reminder': 'Há uma dúvida aguardando resposta',
      'automod.raid': 'Aumento de entradas detectado; confira a moderação',
      'inventory.item_expired': 'Um item temporário expirou',
    };
    const eventId = (event.payload as { eventId?: string }).eventId;
    const record =
      eventId && event.type.startsWith('event.')
        ? await db.domainRecord.findUnique({
            where: { guildId_kind_key: { guildId: event.guildId, kind: 'event', key: eventId } },
            select: { data: true },
          })
        : null;
    const configured = (record?.data as { channelId?: string } | undefined)?.channelId;
    if (channelId && !configured) await port.send(channelId, labels[event.type], event.id);
  }
  await db.outboxEvent.update({ where: { id: event.id }, data: { deliveredAt: new Date() } });
}
