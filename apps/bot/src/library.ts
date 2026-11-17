import {
  AttachmentBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Message,
} from 'discord.js';
import {
  TextLibrary,
  downloadLibraryText,
  friendlyError,
  requireThat,
  type CommunityRouter,
} from '@dev/core';
import { randomUUID } from 'node:crypto';

export const libraryCommand = new SlashCommandBuilder()
  .setName('jailbreak')
  .setDescription('Biblioteca da comunidade: textos, prompts e snippets')
  .setDMPermission(false)
  .addSubcommand((s) =>
    s
      .setName('publicar')
      .setDescription('Publicar texto completo ou anexo TXT')
      .addStringOption((o) =>
        o
          .setName('titulo')
          .setDescription('Título para a biblioteca')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(120),
      )
      .addStringOption((o) =>
        o.setName('texto').setDescription('Texto ou descrição do arquivo').setMaxLength(4000),
      )
      .addAttachmentOption((o) => o.setName('arquivo').setDescription('Arquivo TXT em UTF-8, até 256 KiB'))
      .addStringOption((o) =>
        o.setName('tags').setDescription('Até 8 tags separadas por vírgula').setMaxLength(250),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('buscar')
      .setDescription('Buscar títulos e tags na biblioteca')
      .addStringOption((o) => o.setName('busca').setDescription('Título ou tag').setMaxLength(100)),
  )
  .addSubcommand((s) =>
    s
      .setName('ver')
      .setDescription('Baixar o texto completo de uma publicação')
      .addStringOption((o) => o.setName('id').setDescription('Referência da publicação').setRequired(true)),
  )
  .addSubcommand((s) =>
    s
      .setName('salvar')
      .setDescription('Salvar ou remover da sua coleção')
      .addStringOption((o) => o.setName('id').setDescription('Referência da publicação').setRequired(true)),
  )
  .addSubcommand((s) => s.setName('salvos').setDescription('Consultar sua coleção de textos'))
  .toJSON();

export async function handleLibrary(i: ChatInputCommandInteraction, router: CommunityRouter) {
  await i.deferReply({ flags: 64 });
  try {
    requireThat(i.guildId, 'GUILD_REQUIRED', 'Use este comando no servidor.');
    const a = await router.discord.actor(i.guildId, i.user.id),
      lib = new TextLibrary(router.kernel, router.discord);
    const action = i.options.getSubcommand();
    if (action === 'publicar') {
      const file = i.options.getAttachment('arquivo');
      if (file)
        requireThat(
          /\.txt$/i.test(file.name) && file.size <= 262144,
          'FILE_SIZE',
          'Envie um TXT de até 256 KiB.',
        );
      const body = [i.options.getString('texto') ?? '', file ? await downloadLibraryText(file.url) : '']
        .filter(Boolean)
        .join('\n\n');
      const post = await lib.publish(
        a,
        {
          title: i.options.getString('titulo', true),
          body,
          tags: (i.options.getString('tags') ?? '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
        randomUUID(),
      );
      await i.editReply({ content: `Texto publicado na biblioteca. Referência: ${post.key}` });
    } else if (action === 'ver') {
      const post = await lib.read(a, i.options.getString('id', true));
      await i.editReply({
        content: `**${post.data.title}** · por <@${post.userId}> · texto completo`,
        files: [
          new AttachmentBuilder(Buffer.from(post.data.body, 'utf8'), { name: `publicacao-${post.key}.txt` }),
        ],
        allowedMentions: { parse: [] },
      });
    } else if (action === 'salvar') {
      const result = await lib.save(a, i.options.getString('id', true));
      await i.editReply(
        result.saved ? 'Publicação salva na sua coleção.' : 'Publicação removida dos seus salvos.',
      );
    } else {
      const result = await lib.list(a, { q: i.options.getString('busca') ?? '', saved: action === 'salvos' });
      await i.editReply({
        embeds: [
          {
            title: action === 'salvos' ? 'Sua coleção de textos' : 'Biblioteca da comunidade',
            color: 0x7edec7,
            description: result.items.length
              ? result.items
                  .slice(0, 10)
                  .map((p) => `**${p.data.title}**\n\`${p.key}\` · <@${p.userId}>`)
                  .join('\n\n')
              : 'Nenhuma publicação encontrada.',
            footer: {
              text: `${result.total} publicações · /jailbreak ver baixa o texto completo. Mais resultados no painel.`,
            },
          },
        ],
        allowedMentions: { parse: [] },
      });
    }
  } catch (error) {
    await i.editReply({ content: friendlyError(error), allowedMentions: { parse: [] } });
  }
}

export async function captureLibrary(message: Message, router: CommunityRouter) {
  if (!message.guildId || message.author.bot) return;
  const lib = new TextLibrary(router.kernel, router.discord);
  // Fast read avoids creating guild rows or locking the transaction for unrelated channels.
  const settings = await router.kernel.db.domainRecord.findUnique({
    where: { guildId_kind_key: { guildId: message.guildId, kind: 'settings', key: 'jailbreak_library' } },
  });
  const cfg = settings?.data as { enabled?: boolean; channelId?: string } | undefined;
  if (!cfg?.enabled || cfg.channelId !== message.channelId) return;
  const files = [...message.attachments.values()].filter((f) => /\.txt$/i.test(f.name));
  if (!files.length && !message.content.trim()) return;
  requireThat(
    files.length <= 4 && files.every((f) => f.size <= 262144),
    'FILE_SIZE',
    'Use até 4 arquivos TXT de 256 KiB por publicação.',
  );
  const parts = [message.content];
  for (const file of files) parts.push(`--- ${file.name} ---\n${await downloadLibraryText(file.url)}`);
  const a = await router.discord.actor(message.guildId, message.author.id);
  const firstLine = (message.content.trim().split('\n')[0] || files[0]?.name || 'Texto da comunidade').slice(
    0,
    120,
  );
  await lib.publish(
    a,
    {
      title: firstLine.length >= 3 ? firstLine : 'Texto da comunidade',
      body: parts.filter(Boolean).join('\n\n'),
      category: 'prompt',
    },
    randomUUID(),
    { channelId: message.channelId, messageId: message.id },
  );
}
