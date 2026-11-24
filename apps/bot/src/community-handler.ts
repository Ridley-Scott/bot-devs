import {
  AttachmentBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { friendlyError, requireThat, type CommunityRouter } from '@dev/core';
import { commandCatalog } from './community-commands.js';
import { resultEmbed } from './presentation.js';
export async function handleEventButton(i: ButtonInteraction, router: CommunityRouter) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const match = /^community-event:(join|leave):([0-9a-f-]{36})$/i.exec(i.customId);
    requireThat(i.guildId && match, 'INVALID_EVENT', 'Inscrição indisponível.');
    requireThat(!i.user.bot, 'FORBIDDEN', 'Apenas membros podem participar.');
    const actor = await router.discord.actor(i.guildId, i.user.id);
    const leave = match[1] === 'leave';
    await router.assertEventChannel(actor, match[2]);
    await router.events.participate(actor, match[2], leave);
    await i.editReply(leave ? 'Sua inscrição foi removida.' : 'Sua inscrição está confirmada.');
  } catch (error) {
    await i.editReply(friendlyError(error));
  }
}
export async function handleCommunity(i: ChatInputCommandInteraction, router: CommunityRouter) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    requireThat(i.guildId, 'GUILD_ONLY', 'Use em um servidor.');
    requireThat(
      Object.hasOwn(commandCatalog, i.commandName),
      'UNKNOWN_COMMAND',
      'Este comando está desatualizado. Use /ajuda para consultar os comandos disponíveis.',
    );
    const actor = await router.discord.actor(i.guildId, i.user.id);
    const raw = i.options.getString('dados');
    let d: Record<string, unknown> = {};
    if (raw) {
      try {
        d = JSON.parse(raw);
      } catch {
        throw Error('invalid_json');
      }
      requireThat(d && typeof d === 'object' && !Array.isArray(d), 'INVALID_JSON', 'Envie um objeto JSON.');
    }
    const id = i.options.getString('id'),
      user = i.options.getUser('usuario'),
      text = i.options.getString('texto'),
      value = i.options.getInteger('valor'),
      reason = i.options.getString('motivo'),
      channel = i.options.getChannel('canal'),
      confirmed = i.options.getBoolean('confirmar');
    const group = i.commandName === 'batalha' ? 'battle' : i.commandName,
      action = i.options.getSubcommand(false) ?? 'ver';
    if (id) d.id = id;
    if (user) d.userId = user.id;
    if (value !== null) d.value = value;
    if (reason) d.reason = reason;
    if (channel) d.channelId = channel.id;
    if (confirmed !== null) d.confirm = confirmed;
    if (text) {
      const field =
        group === 'mensagem'
          ? 'content'
          : group === 'ia'
            ? 'prompt'
            : group === 'ticket'
              ? 'subject'
              : group === 'titulo'
                ? 'title'
                : group === 'squad'
                  ? 'name'
                  : 'text';
      d[field] = text;
    }
    if (
      group === 'ia' &&
      !['configurar', 'limite', 'canais', 'estatisticas', 'ativar', 'desativar'].includes(action)
    ) {
      d.channelId = i.channelId;
      d.consent = confirmed ?? false;
      delete d.confirm;
    }
    const attachment = i.options.getAttachment('arquivo');
    if (attachment) {
      requireThat(
        ['mensagem', 'bot'].includes(group) && attachment.size <= 8 * 1024 * 1024,
        'IMAGE_LIMIT',
        'Arquivo deve ser uma imagem de até 8 MB.',
      );
      const url = new URL(attachment.url);
      requireThat(
        url.protocol === 'https:' && ['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname),
        'INVALID_IMAGE',
        'Origem de arquivo inválida.',
      );
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      requireThat(response.ok, 'UPLOAD_FAILED', 'Não foi possível ler a imagem.');
      const image = {
        name: attachment.name,
        data: Buffer.from(await response.arrayBuffer()).toString('base64'),
      };
      if (group === 'bot') d.avatar = image;
      else d.images = [image];
    }
    const result = await router.execute(actor, group, action, d, i.id);
    const content = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
    await i.editReply({
      embeds: [resultEmbed(group, result, user ?? i.user)],
      ...(content.length > 3800 || (Array.isArray(result) && result.length > 10)
        ? {
            files: [
              new AttachmentBuilder(Buffer.from(content), {
                name: group === 'ticket' && action === 'transcricao' ? 'transcricao.json' : 'resultado.json',
              }),
            ],
          }
        : {}),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('community_command_failed', {
      command: i.commandName,
      guildId: i.guildId,
      name: (error as Error).name,
      code: (error as { code?: unknown }).code,
      status: (error as { status?: number }).status,
    });
    await i
      .editReply({
        content:
          error instanceof Error && error.message === 'invalid_json'
            ? 'JSON inválido. Confira os exemplos no README.'
            : friendlyError(error),
        allowedMentions: { parse: [] },
      })
      .catch(() => console.warn('interaction_reply_failed'));
  }
}
