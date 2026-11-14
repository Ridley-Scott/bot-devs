import { beforeAll, afterAll, test, expect, vi } from 'vitest';
import {
  ApplicationCommandOptionType,
  Collection,
  CommandInteractionOptionResolver,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { ChallengeService, CommunityRouter, DiscordGateway, Kernel } from '@dev/core';
import { testDatabase, manager, config } from './database.js';
import { commandCatalog } from '../apps/bot/src/community-commands.js';
import { handleCommunity } from '../apps/bot/src/community-handler.js';
import { handleUtility } from '../apps/bot/src/utility.js';
import { resultEmbed } from '../apps/bot/src/presentation.js';
let fixture: Awaited<ReturnType<typeof testDatabase>>, router: CommunityRouter, service: ChallengeService;
const user = {
  id: manager.userId,
  displayName: 'Scott',
  displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
  createdTimestamp: Date.now() - 86400000,
};
function interaction(
  commandName: string,
  action?: string,
  values: { name: string; type: number; value?: unknown; user?: unknown; channel?: unknown }[] = [],
) {
  const replies: Record<string, unknown>[] = [];
  const fake = {
    id: `${Date.now()}${Math.floor(Math.random() * 10000)}`,
    commandName,
    guildId: manager.guildId,
    channelId: config.channelId,
    user,
    client: { ws: { ping: 42 } },
    options: new CommandInteractionOptionResolver(
      {} as never,
      (action
        ? [{ name: action, type: ApplicationCommandOptionType.Subcommand, options: values }]
        : values) as never,
    ),
    deferReply: async () => {},
    editReply: async (reply: Record<string, unknown>) => {
      replies.push(reply);
    },
    guild: {
      id: manager.guildId,
      name: 'Comunidade',
      ownerId: manager.userId,
      memberCount: 10,
      createdTimestamp: user.createdTimestamp,
      iconURL: () => null,
      members: {
        fetch: async () => ({ roles: { cache: new Collection() }, permissions: { has: () => true } }),
        fetchMe: async () => ({}),
      },
      channels: { fetch: async () => ({ type: 0, permissionsFor: () => ({ has: () => true }) }) },
      roles: { cache: new Collection() },
    },
  };
  return { i: fake as unknown as ChatInputCommandInteraction, replies };
}
beforeAll(async () => {
  fixture = await testDatabase();
  service = new ChallengeService(fixture.db);
  await service.configure(manager, config, true);
  const gateway = new DiscordGateway('test-token', fixture.db);
  gateway.actor = async () => ({ ...manager, owner: true });
  gateway.context = async () => ({
    guild: { owner_id: manager.userId } as never,
    roles: [],
    member: { roles: [] } as never,
    permissions: ~0n,
    highest: 100,
  });
  gateway.self = async () => '99999999999999999';
  gateway.assertChannel = async () => ({}) as never;
  gateway.rest.get = vi.fn(async () => []) as never;
  router = new CommunityRouter(new Kernel(fixture.db), gateway);
});
afterAll(async () => {
  await fixture?.close();
});

for (const [command, actions] of Object.entries(commandCatalog)) {
  for (const action of actions.length ? actions : [undefined]) {
    test(`Discord /${command}${action ? ` ${action}` : ''}: executa ou explica os dados necessários`, async () => {
      const { i, replies } = interaction(command, action);
      await handleCommunity(i, router);
      expect(replies.length).toBe(1);
      expect(replies[0]).not.toHaveProperty(
        'content',
        'Não foi possível concluir agora. Tente novamente em instantes.',
      );
      expect(replies[0].content || replies[0].embeds).toBeTruthy();
    });
  }
}

for (const command of ['ajuda', 'avatar', 'userinfo', 'serverinfo', 'moeda', 'dado', 'ping']) {
  test(`Utilitário /${command} responde com embed sem depender da configuração`, async () => {
    const { i, replies } = interaction(command);
    await handleUtility(i, service);
    expect(replies[0]?.embeds).toBeTruthy();
  });
}
test('Social usa o membro selecionado e desativa menções automáticas', async () => {
  const target = { ...user, id: '33333333333333333', displayName: 'Ana' };
  for (const command of ['abracar', 'beijar', 'tapa', 'ship']) {
    const { i, replies } = interaction(command, undefined, [
      { name: 'usuario', type: ApplicationCommandOptionType.User, value: target.id, user: target },
    ]);
    await handleUtility(i, service);
    expect(JSON.stringify(replies[0]?.embeds)).toContain('Ana');
    expect(replies[0]?.allowedMentions).toEqual({ parse: [] });
  }
});
test('Comandos antigos orientam para ajuda e servidor novo recebe instrução de configuração', async () => {
  const legacy = interaction('comando-antigo');
  await handleCommunity(legacy.i, router);
  expect(legacy.replies[0]?.content).toContain('/ajuda');
  const fresh = interaction('perfil');
  fresh.i.guildId = '66666666666666666';
  await handleCommunity(fresh.i, router);
  expect(fresh.replies[0]?.content).toContain('/configurar');
});
test('Perfil é apresentado com progresso, foto e valores, sem dados privados dos testes', () => {
  const embed = resultEmbed('perfil', { xp: 50, level: 0, progress: 0.5, tests: ['segredo'] }, user as never);
  expect(embed.description).toContain('50%');
  expect(embed.thumbnail?.url).toContain('cdn.discordapp.com');
  expect(JSON.stringify(embed)).not.toContain('segredo');
});
test('Configuração inicial dispensa JSON e uma nova tentativa preserva o saldo existente', async () => {
  const { i, replies } = interaction('configurar', undefined, [
    { name: 'canal', type: ApplicationCommandOptionType.Channel, channel: { id: config.channelId } },
    { name: 'confirmar', type: ApplicationCommandOptionType.Boolean, value: true },
  ]);
  await fixture.db.account.upsert({
    where: { guildId_userId: { guildId: manager.guildId, userId: manager.userId } },
    create: { guildId: manager.guildId, userId: manager.userId, coins: 123 },
    update: { coins: 123 },
  });
  await handleUtility(i, service);
  expect(replies[0]?.content).toContain('já foi configurado');
  expect(
    (
      await fixture.db.account.findUniqueOrThrow({
        where: { guildId_userId: { guildId: manager.guildId, userId: manager.userId } },
      })
    ).coins,
  ).toBe(123);
  const fresh = interaction('configurar', undefined, [
    { name: 'canal', type: ApplicationCommandOptionType.Channel, channel: { id: config.channelId } },
    { name: 'confirmar', type: ApplicationCommandOptionType.Boolean, value: true },
  ]);
  Object.assign(fresh.i, { guildId: '77777777777777777' });
  Object.assign(fresh.i.guild!, { id: '77777777777777777' });
  await handleUtility(fresh.i, service);
  expect(fresh.replies[0]?.content).toContain('Servidor configurado');
  expect(
    (await fixture.db.guild.findUniqueOrThrow({ where: { id: '77777777777777777' } })).config,
  ).toMatchObject({ channelId: config.channelId });
});
