import {
  AttachmentBuilder,
  ChannelType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Message,
} from 'discord.js';
import {
  TextLibrary,
  LibraryPublisher,
  libraryGuidance,
  isLibraryQuestion,
  downloadLibraryPhoto,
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
      .setDescription('Publicar no Discord: texto, TXT ou MD e foto opcional')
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
      .addAttachmentOption((o) =>
        o.setName('arquivo').setDescription('Arquivo TXT ou MD em UTF-8, até 256 KiB'),
      )
      .addAttachmentOption((o) => o.setName('foto').setDescription('Foto opcional, até 8 MB'))
      .addStringOption((o) =>
        o
          .setName('categoria')
          .setDescription('Tipo da publicação')
          .addChoices(
            ...[
              { name: 'Prompt', value: 'prompt' },
              { name: 'Snippet', value: 'snippet' },
              { name: 'Guia', value: 'guide' },
              { name: 'Aplicativo', value: 'app' },
              { name: 'Versão / atualização', value: 'release' },
              { name: 'Tutorial', value: 'tutorial' },
              { name: 'Recurso', value: 'resource' },
              { name: 'Aviso', value: 'announcement' },
            ],
          ),
      )
      .addChannelOption((o) =>
        o
          .setName('canal')
          .setDescription('Destino; vazio usa o canal padrão da categoria')
          .addChannelTypes(ChannelType.GuildText),
      )
      .addStringOption((o) => o.setName('projeto').setDescription('Projeto ou aplicativo').setMaxLength(80))
      .addStringOption((o) => o.setName('versao').setDescription('Versão do projeto').setMaxLength(40))
      .addStringOption((o) =>
        o.setName('link').setDescription('Link HTTPS do projeto ou recurso').setMaxLength(1500),
      )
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
  .addSubcommand((s) => s.setName('canal').setDescription('Mostrar o canal de jailbreaks da comunidade'))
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
          /\.(txt|md)$/i.test(file.name) && file.size <= 262144,
          'FILE_SIZE',
          'Envie um TXT ou MD de até 256 KiB.',
        );
      const body = [i.options.getString('texto') ?? '', file ? await downloadLibraryText(file.url) : '']
        .filter(Boolean)
        .join('\n\n');
      const image = i.options.getAttachment('foto');
      if (image) requireThat(image.size <= 8 * 1024 * 1024, 'IMAGE_LIMIT', 'A foto deve ter até 8 MB.');
      const post = await lib.publish(
        a,
        {
          title: i.options.getString('titulo', true),
          category: i.options.getString('categoria') ?? 'prompt',
          project: i.options.getString('projeto') ?? '',
          version: i.options.getString('versao') ?? '',
          url: i.options.getString('link') ?? '',
          body,
          format: file?.name.toLowerCase().endsWith('.md') ? 'md' : 'txt',
          tags: (i.options.getString('tags') ?? '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
        randomUUID(),
        undefined,
        image ? [await downloadLibraryPhoto(image.url)] : [],
      );
      const publisher = new LibraryPublisher(lib, router.discord),
        cfg = await lib.settings(a);
      const destination =
        i.options.getChannel('canal')?.id || cfg.categoryChannels[post.data.category] || cfg.channelId;
      if (destination) {
        await publisher.request(a, post.key, destination);
        await publisher.deliver(a.guildId, post.key).catch(() => {});
      }
      const delivery = await publisher.status(a, post.key);
      await i.editReply({
        content:
          delivery?.status === 'SENT'
            ? `Publicado no Discord e na biblioteca: ${delivery.url}`
            : `Salvo na biblioteca. ${destination ? 'Envio ao Discord em processamento; acompanhe pelo painel.' : 'Escolha um canal na opção canal ou no editor do painel.'} Referência: ${post.key}`,
      });
    } else if (action === 'ver') {
      const post = await lib.read(a, i.options.getString('id', true));
      await i.editReply({
        content: `**${post.data.title}** · por <@${post.userId}> · texto completo`,
        files: [
          new AttachmentBuilder(Buffer.from(post.data.body, 'utf8'), {
            name: `publicacao-${post.key}.${post.data.format ?? 'txt'}`,
          }),
        ],
        allowedMentions: { parse: [] },
      });
    } else if (action === 'canal') {
      const cfg = await lib.settings(a);
      const visible = cfg.channelId && (await router.discord.canView(a, cfg.channelId));
      await i.editReply({
        content: visible
          ? `Os jailbreaks estão em <#${cfg.channelId}>. Use também \`/jailbreak buscar\`.`
          : 'Nenhum canal de jailbreak acessível foi configurado para você.',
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
  const cfg = settings?.data as
    { enabled?: boolean; channelId?: string; autoPublishCaptured?: boolean } | undefined;
  if (!cfg?.enabled || cfg.channelId !== message.channelId) return;
  const files = [...message.attachments.values()].filter((f) => /\.(txt|md)$/i.test(f.name));
  const images = [...message.attachments.values()].filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name));
  if (!files.length && !message.content.trim()) return;
  if (!files.length && isLibraryQuestion(message.content)) return;
  requireThat(
    files.length <= 4 && files.every((f) => f.size <= 262144),
    'FILE_SIZE',
    'Use até 4 arquivos TXT ou MD de 256 KiB por publicação.',
  );
  requireThat(
    images.length <= 2 && images.reduce((n, f) => n + f.size, 0) <= 8 * 1024 * 1024,
    'IMAGE_LIMIT',
    'Use até 2 fotos e 8 MB no total.',
  );
  const parts = [message.content];
  for (const file of files) parts.push(`--- ${file.name} ---\n${await downloadLibraryText(file.url)}`);
  const a = await router.discord.actor(message.guildId, message.author.id);
  const firstLine = (message.content.trim().split('\n')[0] || files[0]?.name || 'Texto da comunidade').slice(
    0,
    120,
  );
  const uploads = [];
  for (const image of images) uploads.push(await downloadLibraryPhoto(image.url));
  const post = await lib.publish(
    a,
    {
      title: firstLine.length >= 3 ? firstLine : 'Texto da comunidade',
      body: parts.filter(Boolean).join('\n\n'),
      category: 'prompt',
      format: files.some((f) => f.name.toLowerCase().endsWith('.md')) ? 'md' : 'txt',
    },
    randomUUID(),
    { channelId: message.channelId, messageId: message.id },
    uploads,
  );
  if (cfg.autoPublishCaptured) {
    const publisher = new LibraryPublisher(lib, router.discord);
    await publisher.request(a, post.key);
    await publisher.deliver(a.guildId, post.key).catch(() => {});
  }
}

export async function guideLibraryQuestion(
  message: Message,
  router: CommunityRouter,
  a?: import('@dev/core').Actor,
) {
  if (!message.guildId || message.author.bot || !isLibraryQuestion(message.content)) return;
  const actor = a ?? (await router.discord.actor(message.guildId, message.author.id));
  const hint = await libraryGuidance(
    new TextLibrary(router.kernel, router.discord),
    actor,
    message.channelId,
  );
  if (hint) await message.reply({ content: hint.text, allowedMentions: { parse: [], repliedUser: false } });
}
