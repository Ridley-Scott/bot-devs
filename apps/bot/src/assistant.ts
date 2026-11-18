import { SlashCommandBuilder, AttachmentBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { randomUUID } from 'node:crypto';
import { Assistant, requireThat, friendlyError, type CommunityRouter } from '@dev/core';
export const assistantCommand = new SlashCommandBuilder()
  .setName('ia')
  .setDescription('Converse com o auxiliar TokenBypass; respostas privadas')
  .setDMPermission(false)
  .addSubcommand((s) =>
    s
      .setName('perguntar')
      .setDescription('Perguntar ao auxiliar, mantendo o contexto da conversa')
      .addStringOption((o) =>
        o
          .setName('texto')
          .setDescription('Pergunta ou código; será enviado ao serviço TokenBypass API')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(4000),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('revisar')
      .setDescription('Pedir revisão de código ou texto')
      .addStringOption((o) =>
        o
          .setName('texto')
          .setDescription('Texto para revisão; enviado ao serviço de IA')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(4000),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('erro')
      .setDescription('Entender um erro e receber sugestões')
      .addStringOption((o) =>
        o
          .setName('texto')
          .setDescription('Erro e contexto; remova senhas e tokens')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(4000),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('nova')
      .setDescription('Começar uma nova conversa com uma pergunta')
      .addStringOption((o) =>
        o
          .setName('texto')
          .setDescription('Primeira pergunta da nova conversa')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(4000),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('configuracao')
      .setDescription('Consultar como configurar canais, modelo e instruções no painel'),
  )
  .toJSON();
export async function handleAssistant(i: ChatInputCommandInteraction, router: CommunityRouter) {
  await i.deferReply({ flags: 64 });
  try {
    requireThat(i.guildId && i.channelId, 'GUILD_ONLY', 'Use este comando no servidor.');
    let a = await router.discord.actor(i.guildId, i.user.id);
    if (
      (process.env.BOT_OWNER_IDS ?? '')
        .split(',')
        .map((s) => s.trim())
        .includes(a.userId)
    )
      a = { ...a, admin: true };
    const service = new Assistant(router.kernel),
      action = i.options.getSubcommand();
    if (action === 'configuracao') {
      const cfg = await service.settings(a);
      await i.editReply({
        content: `**Auxiliar TokenBypass**\n${cfg.enabled ? 'Ativado' : 'Desativado'} · modelo: ${cfg.model}\nConfigure a chave, o modelo, as instruções e os canais em **Assistente de IA → Configurar IA** no painel. As respostas são privadas e a conversa é separada por usuário e canal.`,
        allowedMentions: { parse: [] },
      });
      return;
    }
    const text = i.options.getString('texto', true),
      prompt =
        action === 'revisar'
          ? `Revise o texto ou código a seguir e explique as melhorias:\n\n${text}`
          : action === 'erro'
            ? `Ajude a diagnosticar este erro, sem inventar acesso ao ambiente:\n\n${text}`
            : text;
    const result = await service.ask(a, {
      prompt,
      origin: 'discord',
      channelId: i.channelId,
      requestId: randomUUID(),
      newConversation: action === 'nova',
    });
    await i.editReply({
      content:
        result.text.length <= 1850
          ? result.text
          : `${result.text.slice(0, 1700)}\n\nResposta completa no arquivo anexado.`,
      ...(result.text.length > 1850
        ? { files: [new AttachmentBuilder(Buffer.from(result.text), { name: 'resposta-tokenbypass.md' })] }
        : {}),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    await i.editReply({ content: friendlyError(error), allowedMentions: { parse: [] } });
  }
}
