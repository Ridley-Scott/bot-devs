import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { ChallengeService, friendlyError, requireThat } from '@dev/core';
import { actorFromInteraction } from './handler.js';
import { createHash, randomInt } from 'node:crypto';
const social = {
  abracar: 'abraçou',
  beijar: 'mandou um beijo para',
  tapa: 'deu um tapinha de brincadeira em',
} as const;
const extraUtilities = [
  ...Object.keys(social).map((name) =>
    new SlashCommandBuilder()
      .setName(name)
      .setDescription('Interação social entre membros')
      .setDMPermission(false)
      .addUserOption((option) => option.setName('usuario').setDescription('Membro').setRequired(true)),
  ),
  new SlashCommandBuilder()
    .setName('ship')
    .setDescription('Compatibilidade de brincadeira entre dois membros')
    .setDMPermission(false)
    .addUserOption((option) => option.setName('usuario').setDescription('Outro membro').setRequired(true)),
  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('Informações e cargos de um membro')
    .setDMPermission(false)
    .addUserOption((option) => option.setName('usuario').setDescription('Membro; vazio = você')),
  new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Informações do servidor')
    .setDMPermission(false),
  new SlashCommandBuilder().setName('moeda').setDescription('Jogar cara ou coroa').setDMPermission(false),
  new SlashCommandBuilder()
    .setName('dado')
    .setDescription('Rolar um dado')
    .setDMPermission(false)
    .addIntegerOption((option) =>
      option.setName('lados').setDescription('Entre 2 e 100 lados').setMinValue(2).setMaxValue(100),
    ),
  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Consultar a latência do bot')
    .setDMPermission(false),
];

export const utilityCommands = [
  new SlashCommandBuilder()
    .setName('ajuda')
    .setDescription('Como configurar e usar o bot da comunidade')
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName('avatar')
    .setDescription('Exibir a foto de um membro')
    .setDMPermission(false)
    .addUserOption((option) => option.setName('usuario').setDescription('Membro; vazio = você')),
  new SlashCommandBuilder()
    .setName('configurar')
    .setDescription('Configuração inicial do servidor, sem JSON')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) =>
      option
        .setName('canal')
        .setDescription('Canal de texto dos desafios')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true),
    )
    .addBooleanOption((option) =>
      option.setName('confirmar').setDescription('Confirmar a configuração inicial').setRequired(true),
    ),
  ...extraUtilities,
].map((command) => command.toJSON());
export const utilityNames = new Set(utilityCommands.map((command) => command.name));

export async function handleUtility(i: ChatInputCommandInteraction, service: ChallengeService) {
  await i.deferReply({
    flags: ['ajuda', 'configurar'].includes(i.commandName) ? MessageFlags.Ephemeral : undefined,
  });
  try {
    const embed = { color: 0xc2f970, footer: { text: 'Dev Community · Social' } };
    const target = i.options.getUser('usuario') ?? i.user;
    if (Object.hasOwn(social, i.commandName)) {
      requireThat(target.id !== i.user.id, 'SELF_TARGET', 'Escolha outro membro para esta interação.');
      await i.editReply({
        embeds: [
          {
            ...embed,
            title: 'Um momento na comunidade',
            description: `**${i.user.displayName}** ${social[i.commandName as keyof typeof social]} **${target.displayName}** 💚`,
            thumbnail: { url: target.displayAvatarURL({ size: 256 }) },
          },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (i.commandName === 'ship') {
      const pair = [i.user.id, target.id].sort().join(':');
      const score = createHash('sha256').update(`${i.guildId}:${pair}`).digest().readUInt32BE(0) % 101;
      await i.editReply({
        embeds: [
          {
            ...embed,
            title: '💚 Compatibilidade',
            description: `**${i.user.displayName}** + **${target.displayName}**\n\n**${score}%** · Só uma brincadeira!`,
          },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (i.commandName === 'userinfo') {
      requireThat(i.guild, 'GUILD_ONLY', 'Use em um servidor.');
      const member = await i.guild.members.fetch(target.id);
      await i.editReply({
        embeds: [
          {
            ...embed,
            title: `Membro · ${target.displayName}`,
            thumbnail: { url: target.displayAvatarURL({ size: 256 }) },
            fields: [
              { name: 'ID', value: target.id, inline: true },
              {
                name: 'Conta criada',
                value: `<t:${Math.floor(target.createdTimestamp / 1000)}:D>`,
                inline: true,
              },
              {
                name: 'Entrou no servidor',
                value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : '—',
                inline: true,
              },
              {
                name: 'Cargos',
                value:
                  member.roles.cache
                    .filter((role) => role.id !== i.guildId)
                    .map((role) => role.name)
                    .slice(0, 20)
                    .join(' · ')
                    .slice(0, 1000) || 'Nenhum cargo adicional',
              },
            ],
          },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (i.commandName === 'serverinfo') {
      requireThat(i.guild, 'GUILD_ONLY', 'Use em um servidor.');
      const icon = i.guild.iconURL({ size: 256 });
      await i.editReply({
        embeds: [
          {
            ...embed,
            title: i.guild.name,
            ...(icon ? { thumbnail: { url: icon } } : {}),
            fields: [
              { name: 'ID', value: i.guild.id, inline: true },
              { name: 'Membros', value: String(i.guild.memberCount), inline: true },
              { name: 'Cargos', value: String(i.guild.roles.cache.size), inline: true },
              { name: 'Criado em', value: `<t:${Math.floor(i.guild.createdTimestamp / 1000)}:D>` },
            ],
          },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (['moeda', 'dado', 'ping'].includes(i.commandName)) {
      const description =
        i.commandName === 'moeda'
          ? `🪙 **${randomInt(2) ? 'Cara' : 'Coroa'}**`
          : i.commandName === 'ping'
            ? `🏓 **${Math.max(0, i.client.ws.ping)} ms**`
            : `🎲 **${randomInt(1, (i.options.getInteger('lados') ?? 6) + 1)}**`;
      await i.editReply({
        embeds: [{ ...embed, title: 'Dev Community', description }],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (i.commandName === 'ajuda') {
      await i.editReply({
        embeds: [
          {
            ...embed,
            title: 'Dev Community · Ajuda',
            description:
              '**Comece aqui**\nCada módulo funciona de forma independente. Para publicar desafios, escolha um canal pelo site ou use `/configurar`.\n\n**Perfil e economia**\n`/perfil` · `/daily` · `/coins` · `/ranking` · `/loja abrir`\n\n**Biblioteca Dev**\n`/jailbreak publicar` · `/jailbreak buscar` · `/jailbreak ver` · `/jailbreak salvar` · `/jailbreak salvos` · `/jailbreak canal`\nImporta TXT/MD e fotos; publica pelo bot no canal configurado; no painel escolha o canal de captura e os cargos.\n\n**Auxiliar IA**\n`/ia perguntar` · `/ia revisar` · `/ia erro` · `/ia nova` · `/ia configuracao`\nRespostas privadas, com contexto. Configure modelo e instruções no painel.\n\n**Comunidade**\n`/desafio` · `/battle` · `/batalha` · `/squad` · `/evento` · `/duvida`\n\n**Social**\n`/avatar` · `/userinfo` · `/serverinfo` · `/abracar` · `/beijar` · `/tapa` · `/ship` · `/moeda` · `/dado`\n\n**Equipe**\n`/mensagem` · `/mod` · `/ticket` · `/cargos`\nNo site, o dono configura os cargos em **Acesso ao painel**.',
          },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    if (i.commandName === 'avatar') {
      const user = i.options.getUser('usuario') ?? i.user;
      await i.editReply({
        embeds: [
          { title: `Avatar de ${user.displayName}`, image: { url: user.displayAvatarURL({ size: 1024 }) } },
        ],
        allowedMentions: { parse: [] },
      });
      return;
    }
    requireThat(i.guildId && i.guild, 'GUILD_ONLY', 'Use este comando em um servidor.');
    const a = await actorFromInteraction(i);
    requireThat(a.manager, 'FORBIDDEN', 'Você precisa de Gerenciar Servidor.');
    requireThat(i.options.getBoolean('confirmar', true), 'CONFIRM_REQUIRED', 'Confirme a configuração.');
    const channel = i.options.getChannel('canal', true);
    const me = await i.guild.members.fetchMe();
    const destination = await i.guild.channels.fetch(channel.id);
    requireThat(
      destination?.type === ChannelType.GuildText &&
        destination
          .permissionsFor(me)
          ?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
      'CHANNEL_PERMISSION',
      'Escolha um canal de texto que o bot possa ver e onde possa enviar mensagens.',
    );
    const prior = await service.db.guild.findUnique({ where: { id: i.guildId } });
    requireThat(
      !prior || !(prior.config as { channelId?: string }).channelId,
      'ALREADY_CONFIGURED',
      'Este servidor já foi configurado. Ajuste-o pelo painel ou /desafio configurar; seus dados foram preservados.',
    );
    await service.configure(a, { ...((prior?.config as object) ?? {}), channelId: channel.id }, true);
    await i.editReply({
      content:
        'Servidor configurado. Agora use /perfil, /daily ou /ajuda. No painel, escolha os cargos em Acesso ao painel.',
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('utility_failed', {
      command: i.commandName,
      name: (error as Error).name,
      code: (error as { code?: unknown }).code,
    });
    await i.editReply({ content: friendlyError(error), allowedMentions: { parse: [] } });
  }
}
