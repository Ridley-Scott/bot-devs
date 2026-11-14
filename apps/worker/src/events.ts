import { createHash } from 'node:crypto';
import { REST, Routes } from 'discord.js';
import type { PrismaClient } from '@prisma/client';

export interface NotificationPort {
  send(channelId: string, content: string, eventId: string): Promise<void>;
}
export class DiscordNotifications implements NotificationPort {
  constructor(private rest: REST) {}
  async send(channelId: string, content: string, eventId: string) {
    const nonce = createHash('sha256').update(eventId).digest('hex').slice(0, 24);
    await this.rest.post(Routes.channelMessages(channelId), {
      body: { content: content.slice(0, 2000), allowed_mentions: { parse: [] }, nonce, enforce_nonce: true },
    });
  }
}
export async function deliverEvent(db: PrismaClient, port: NotificationPort, eventId: string) {
  const event = await db.outboxEvent.findUnique({ where: { id: eventId } });
  if (!event || event.deliveredAt) return;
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
      'automod.raid',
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
    await port.send(channelId, labels[event.type], event.id);
  }
  await db.outboxEvent.update({ where: { id: event.id }, data: { deliveredAt: new Date() } });
}
