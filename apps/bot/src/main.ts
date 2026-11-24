import { handleAssistant } from './assistant.js';
import { bindServerLogs } from './server-logs.js';
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { ChallengeService, CommunityRouter, DiscordGateway, Kernel, database, requiredEnv } from '@dev/core';
import { handleChallenge } from './handler.js';
import { handleCommunity, handleEventButton } from './community-handler.js';
import { handleUtility, utilityNames } from './utility.js';
import { captureLibrary, handleLibrary, guideLibraryQuestion } from './library.js';

const db = database();
const service = new ChallengeService(db);
const router = new CommunityRouter(new Kernel(db), new DiscordGateway(requiredEnv('DISCORD_TOKEN'), db));
const messagesEnabled = process.env.ENABLE_MESSAGE_CONTENT?.trim().toLowerCase() === 'true';
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    ...((process.env.ENABLE_MEMBER_EVENTS ?? process.env.ENABLE_MESSAGE_CONTENT)?.trim().toLowerCase() ===
    'true'
      ? [GatewayIntentBits.GuildMembers]
      : []),
    ...(messagesEnabled ? [GatewayIntentBits.MessageContent] : []),
  ],
  partials: [Partials.Message, Partials.Channel, Partials.GuildMember],
  allowedMentions: { parse: [] },
});
bindServerLogs(client, router);
client.once(Events.ClientReady, () => console.log('Bot conectado.'));
client.on(Events.InteractionCreate, (i) => {
  if (i.isButton() && i.customId.startsWith('community-event:'))
    void handleEventButton(i, router).catch(() => console.error('event_button_failed'));
  else if (i.isChatInputCommand() && i.commandName === 'ia')
    void handleAssistant(i, router).catch(() => console.error('assistant_interaction_failed'));
  else if (i.isChatInputCommand() && i.commandName === 'jailbreak')
    void handleLibrary(i, router).catch(() => console.error('library_interaction_failed'));
  else if (i.isChatInputCommand() && utilityNames.has(i.commandName))
    void handleUtility(i, service).catch(() => console.error('interaction_failed'));
  else if (i.isChatInputCommand() && i.commandName === 'desafio')
    void handleChallenge(i, service).catch(() => console.error('interaction_failed'));
  else if (i.isChatInputCommand())
    void handleCommunity(i, router).catch(() => console.error('interaction_failed'));
});
client.on(Events.MessageCreate, async (message) => {
  if (!message.guildId || message.author.bot || !messagesEnabled) return;
  try {
    const a = await router.discord.actor(message.guildId, message.author.id);
    const result = await router.moderation.message(a, {
      channelId: message.channelId,
      messageId: message.id,
      content: message.content,
      mentions: message.mentions.users.size + message.mentions.roles.size,
    });
    if (!result?.reasons.length) {
      await captureLibrary(message, router).catch(async () => {
        const notice = await message
          .reply({
            content:
              'Não foi possível importar. Confira os cargos e limites: 4 TXT/MD de 256 KiB, texto até 1 MB e 2 fotos de até 8 MB no total.',
            allowedMentions: { parse: [], repliedUser: false },
          })
          .catch(() => null);
        if (notice)
          setTimeout(() => {
            void notice.delete().catch(() => {});
          }, 15000).unref();
      });
      await guideLibraryQuestion(message, router, a).catch(() => console.warn('library_guidance_failed'));
      await router.levels.message(a, message.channelId, message.content, message.id);
    }
  } catch {
    console.warn('message_processing_failed');
  }
});
client.on(Events.GuildMemberAdd, async (member) => {
  try {
    await router.moderation.joined({
      guildId: member.guild.id,
      userId: member.id,
      roles: [...member.roles.cache.keys()],
      manager: false,
    });
  } catch {
    console.warn('join_processing_failed');
  }
});
client.on(Events.Error, () => console.error('discord_connection_error'));
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    client.destroy();
    await db.$disconnect();
  });
await client.login(requiredEnv('DISCORD_TOKEN'));
