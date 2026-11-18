import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ServerLogs,
  serverLogSettingsSchema,
  serverLogQuerySchema,
  type CommunityRouter,
  type Actor,
} from '@dev/core';
export function registerServerLogs(
  app: FastifyInstance,
  router: CommunityRouter,
  actor: (req: FastifyRequest, mutation?: boolean) => Promise<Actor>,
) {
  const logs = new ServerLogs(router.kernel),
    base = '/api/guilds/:guildId/server-logs';
  app.get(base, async (req) => logs.list(await actor(req), serverLogQuerySchema.parse(req.query)));
  app.get(`${base}/settings`, async (req) => {
    const a = await actor(req);
    const cfg = await logs.authorize(a);
    return {
      ...cfg,
      canConfigure: Boolean(a.admin),
      channels: a.admin ? await router.discord.dashboardChannels(a.guildId) : [],
      roles: a.admin ? await router.discord.dashboardRoles(a.guildId) : [],
      capabilities: {
        messageEvents: true,
        memberEvents:
          (process.env.ENABLE_MEMBER_EVENTS ?? process.env.ENABLE_MESSAGE_CONTENT)?.trim().toLowerCase() ===
          'true',
      },
    };
  });
  app.patch(`${base}/settings`, async (req) => {
    const a = await actor(req, true);
    const cfg = serverLogSettingsSchema.parse(req.body);
    if (!a.admin) return logs.configure(a, cfg);
    if (cfg.channelId) await router.discord.assertChannel(a, cfg.channelId, 0);
    return logs.configure(a, cfg);
  });
}
