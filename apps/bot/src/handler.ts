import {
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { z } from 'zod';
import { resultEmbed } from './presentation.js';
import {
  ChallengeService,
  configSchema,
  friendlyError,
  nextCalendarDate,
  requireThat,
  type Actor,
} from '@dev/core';

export async function actorFromInteraction(i: ChatInputCommandInteraction): Promise<Actor> {
  requireThat(i.guild, 'GUILD_ONLY', 'Use este comando em um servidor.');
  const member = await i.guild.members.fetch(i.user.id);
  return {
    guildId: i.guild.id,
    userId: i.user.id,
    roles: [...member.roles.cache.keys()],
    manager: member.permissions.has(PermissionFlagsBits.ManageGuild),
    admin: member.permissions.has(PermissionFlagsBits.Administrator),
    owner: i.guild.ownerId === i.user.id,
  };
}
function parseJson(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('INVALID_JSON');
  }
}
async function checkChannel(i: ChatInputCommandInteraction, channelId: string) {
  const channel = await i.guild!.channels.fetch(channelId);
  requireThat(
    channel && channel.isTextBased() && !channel.isThread(),
    'CHANNEL_INVALID',
    'Escolha um canal de texto válido deste servidor.',
  );
  const me = await i.guild!.members.fetchMe();
  const permissions = channel.permissionsFor(me);
  requireThat(
    permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
    'CHANNEL_PERMISSION',
    'O bot precisa ver o canal e enviar mensagens.',
  );
}
export async function handleChallenge(i: ChatInputCommandInteraction, service: ChallengeService) {
  if (!i.inGuild()) {
    await i.reply({ content: 'Use em um servidor.', flags: MessageFlags.Ephemeral });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const a = await actorFromInteraction(i);
    const s = (name: string) => i.options.getString(name, true);
    const sub = i.options.getSubcommand();
    let result: unknown;
    switch (sub) {
      case 'configurar': {
        const input = parseJson(s('dados'));
        requireThat(
          input && typeof input === 'object' && !Array.isArray(input),
          'INVALID_CONFIG',
          'Para configurar sem JSON, use /configurar canal:#canal confirmar:true. Cada módulo também pode ser ajustado pelo site.',
        );
        const config = configSchema.parse(input);
        requireThat(a.manager, 'FORBIDDEN', 'Somente gestores podem configurar o servidor.');
        await checkChannel(i, config.channelId);
        for (const roleId of [...config.mentorRoleIds, ...config.allowedRoleIds])
          requireThat(
            await i.guild!.roles.fetch(roleId),
            'ROLE_NOT_FOUND',
            'Cargo não encontrado neste servidor.',
          );
        result = await service.configure(a, config, i.options.getBoolean('confirmar', true));
        break;
      }
      case 'criar':
        result = await service.create(a, parseJson(s('dados')));
        break;
      case 'editar':
        result = await service.edit(a, s('id'), parseJson(s('dados')));
        break;
      case 'publicar': {
        requireThat(a.manager, 'FORBIDDEN', 'Somente gestores podem publicar.');
        const guild = await service.db.guild.findUnique({ where: { id: a.guildId } });
        requireThat(guild, 'NOT_CONFIGURED', 'Configure o servidor primeiro.');
        const config = configSchema.parse(guild.config);
        await checkChannel(i, config.channelId);
        const date = i.options.getString('horario');
        const calendar = i.options.getBoolean('calendario');
        requireThat(!(date && calendar), 'INVALID_SCHEDULE', 'Escolha horário explícito ou calendário.');
        let at = date ? new Date(z.iso.datetime({ offset: true }).parse(date)) : undefined;
        if (calendar) {
          const c = await service.db.challenge.findUnique({
            where: { guildId_id: { guildId: a.guildId, id: s('id') } },
          });
          requireThat(c, 'NOT_FOUND', 'Desafio não encontrado.');
          at = nextCalendarDate(config, c.period);
        }
        result = await service.publish(a, s('id'), at);
        break;
      }
      case 'cancelar':
        result = await service.cancel(a, s('id'), i.options.getBoolean('confirmar', true));
        break;
      case 'diario':
      case 'semanal':
        result = await service.view(a, {
          period: sub === 'diario' ? 'DAILY' : 'WEEKLY',
          language: i.options.getString('tecnologia') ?? undefined,
        });
        break;
      case 'ver':
        result = await service.view(a, { id: s('id') });
        break;
      case 'participar':
        result = await service.participate(a, s('id'));
        break;
      case 'dica':
        result = await service.hint(a, s('id'), i.id);
        break;
      case 'enviar':
        result = await service.submit(a, { challengeId: s('id'), requestId: i.id, content: s('solucao') });
        break;
      case 'historico':
        result = await service.history(a, i.options.getInteger('pagina') ?? 1);
        break;
      case 'ranking':
        result = await service.ranking(a, i.options.getString('periodo') as 'DAILY' | 'WEEKLY' | undefined);
        break;
      case 'progresso':
        result = await service.progress(a);
        break;
      case 'pendentes':
        result = await service.pending(a, i.options.getString('submissao') ?? undefined);
        break;
      case 'revisar':
        result = await service.review(a, {
          submissionId: s('submissao'),
          approve: i.options.getBoolean('aprovar', true),
          note: s('motivo'),
          safetyChecked: i.options.getBoolean('verificado', true),
        });
        break;
    }
    const text = JSON.stringify(result, null, 2);
    await i.editReply({
      embeds: [resultEmbed('desafios', result, i.user)],
      ...(text.length > 3800 || (Array.isArray(result) && result.length > 10)
        ? { files: [new AttachmentBuilder(Buffer.from(text), { name: 'resultado.json' })] }
        : {}),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('challenge_command_failed', {
      command: i.commandName,
      guildId: i.guildId,
      name: (error as Error).name,
      code: (error as { code?: unknown }).code,
      status: (error as { status?: number }).status,
    });
    const message =
      error instanceof Error && error.message === 'INVALID_JSON'
        ? 'JSON inválido. Confira o exemplo no README.'
        : friendlyError(error);
    await i.editReply({ content: message, allowedMentions: { parse: [] } }).catch(() => {
      console.warn('interaction_reply_failed');
    });
  }
}
