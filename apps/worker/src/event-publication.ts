import { createHash } from 'node:crypto';
import {
  ButtonStyle,
  ChannelType,
  ComponentType,
  Routes,
  type APIChannel,
  type APIMessage,
} from 'discord.js';
import type { CommunityEvent, CommunityRouter, EventPublication } from '@dev/core';

const types: Record<CommunityEvent['type'], string> = {
  WORKSHOP: 'Workshop',
  CODE_SPRINT: 'Sprint de código',
  BUG_HUNT: 'Caça a bugs',
  TOURNAMENT: 'Torneio',
  QUIZ: 'Quiz',
  GIVEAWAY: 'Sorteio',
};
const stages: Record<string, string> = {
  SCHEDULED: 'Inscrições abertas',
  ACTIVE: 'Em andamento',
  CLOSED: 'Encerrado',
  CANCELLED: 'Cancelado',
};
const timestamp = (date: string, format = 'F') => `<t:${Math.floor(Date.parse(date) / 1000)}:${format}>`;
const nonce = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 24);

export const eventPublicationTypes = [
  'event.scheduled',
  'event.started',
  'event.closed',
  'event.cancelled',
  'event.reminder',
  'event.publish_requested',
];
export async function publishCommunityEvent(
  router: CommunityRouter,
  event: { id: string; guildId: string; type: string },
  id: string,
) {
  const { db } = router.kernel;
  const guildId_kind_key = { guildId: event.guildId, kind: 'event', key: id };
  const row = await db.domainRecord.findUnique({ where: { guildId_kind_key } });
  if (!row) return;
  const data = row.data as unknown as CommunityEvent;
  const channelId = data.channelId;
  if (!channelId || !stages[row.status]) return;
  const key = { ...guildId_kind_key, kind: 'event_publication' };
  const prior = (await db.domainRecord.findUnique({ where: { guildId_kind_key: key } }))?.data as
    EventPublication | undefined;
  const reminder = event.type === 'event.reminder';
  if (
    reminder &&
    (row.status !== 'SCHEDULED' || Date.parse(data.startsAt) <= router.kernel.clock().getTime())
  )
    return;
  const rest = router.discord.rest;
  let messageId = prior?.channelId === channelId ? prior.messageId : undefined;
  const save = (publication: EventPublication) =>
    db.domainRecord.upsert({
      where: { guildId_kind_key: key },
      create: { ...key, status: publication.status, data: publication },
      update: { status: publication.status, data: publication },
    });
  try {
    const channel = (await rest.get(Routes.channel(channelId))) as APIChannel;
    if (
      !('guild_id' in channel) ||
      channel.guild_id !== event.guildId ||
      ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
    )
      throw Object.assign(Error('Canal inválido'), { status: 404 });

    if (reminder) {
      await rest.post(Routes.channelMessages(channelId), {
        body: {
          content: `🔔 **${data.name}** começa ${timestamp(data.startsAt, 'R')}.`,
          allowed_mentions: { parse: [] },
          nonce: nonce(event.id),
          enforce_nonce: true,
        },
      });
      return;
    }
    const open =
      ['SCHEDULED', 'ACTIVE'].includes(row.status) &&
      Date.parse(data.endsAt) > router.kernel.clock().getTime();
    const winners = data.winners ?? [],
      giveaway = Boolean(data.winnerCount);
    const fields = [
      { name: 'Início', value: timestamp(data.startsAt), inline: true },
      { name: giveaway ? 'Sorteio em' : 'Encerramento', value: timestamp(data.endsAt), inline: true },
      { name: 'Vagas', value: String(data.capacity), inline: true },
      ...(data.roleId ? [{ name: 'Cargo para participar', value: `<@&${data.roleId}>` }] : []),
      ...(giveaway && data.prize ? [{ name: 'Prêmio', value: data.prize, inline: true }] : []),
      ...(giveaway && row.status !== 'CLOSED' && data.winnerCount
        ? [{ name: 'Ganhadores', value: String(data.winnerCount), inline: true }]
        : []),
      ...(giveaway && row.status === 'CLOSED'
        ? [
            {
              name: 'Resultado',
              value: winners.length
                ? winners.map((userId) => `<@${userId}>`).join(' · ')
                : 'Nenhuma inscrição válida.',
            },
          ]
        : []),
      ...(data.type === 'QUIZ' && open
        ? [{ name: 'Como jogar', value: `Inscreva-se e use \`/quiz iniciar id:${id}\` no horário do quiz.` }]
        : []),
    ];
    const body = {
      embeds: [
        {
          title: data.name,
          description: data.description || undefined,
          image: data.image ? { url: data.image } : undefined,
          color: row.status === 'CANCELLED' ? 0xf39d96 : giveaway ? 0xe9bd75 : 0x7edec7,
          fields,
          footer: { text: `${types[data.type]} · ${data.category} · ${stages[row.status]}` },
        },
      ],
      components: open
        ? [
            {
              type: ComponentType.ActionRow,
              components: [
                {
                  type: ComponentType.Button,
                  style: ButtonStyle.Success,
                  label: 'Participar',
                  custom_id: `community-event:join:${id}`,
                },
                {
                  type: ComponentType.Button,
                  style: ButtonStyle.Secondary,
                  label: 'Sair',
                  custom_id: `community-event:leave:${id}`,
                },
              ],
            },
          ]
        : [],
      allowed_mentions: { parse: [] },
    };
    if (messageId) {
      try {
        await rest.patch(Routes.channelMessage(channelId, messageId), { body });
      } catch (error) {
        if ((error as { code?: number }).code !== 10008) throw error;
        messageId = undefined;
      }
    }
    if (!messageId) {
      const message = (await rest.post(Routes.channelMessages(channelId), {
        body: { ...body, nonce: nonce(event.id), enforce_nonce: true },
      })) as APIMessage;
      messageId = message.id;
    }
    await save({ channelId, messageId, status: 'PUBLISHED' });
  } catch (error) {
    const { status } = error as { status?: number };
    const permanent = status === 403 || status === 404 || status === 400;
    if (!reminder)
      await save({
        channelId,
        messageId,
        status: 'FAILED',
        error: permanent
          ? 'Confira se o canal existe e se o bot pode enviar mensagens e incorporar links.'
          : 'Falha temporária ao atualizar a publicação.',
      });
    if (!permanent) throw error;
  }
}
