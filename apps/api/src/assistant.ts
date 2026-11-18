import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Assistant, assistantConfigSchema, admin, type CommunityRouter, type Actor } from '@dev/core';
export function registerAssistant(
  app: FastifyInstance,
  router: CommunityRouter,
  actor: (req: FastifyRequest, mutation?: boolean) => Promise<Actor>,
) {
  const service = new Assistant(router.kernel),
    base = '/api/guilds/:guildId/assistant';
  app.get(`${base}/settings`, async (req) => {
    const a = await actor(req);
    return {
      ...(await service.settings(a)),
      channels: a.admin ? await router.discord.dashboardChannels(a.guildId) : [],
      roles: a.admin ? await router.discord.dashboardRoles(a.guildId) : [],
    };
  });
  app.put(`${base}/settings`, async (req) => {
    const a = await actor(req, true);
    admin(a);
    const d = z
      .object({ config: assistantConfigSchema, apiKey: z.string().min(20).max(500).optional() })
      .strict()
      .parse(req.body);
    for (const id of d.config.channelIds) await router.discord.assertChannel(a, id, 0);
    return service.configure(a, d.config, d.apiKey);
  });
  app.get(`${base}/models`, async (req) => ({ models: await service.models(await actor(req)) }));
  app.get(`${base}/conversations`, async (req) => service.conversations(await actor(req)));
  app.get(`${base}/conversations/:id`, async (req) =>
    service.history(await actor(req), z.object({ id: z.uuid() }).parse(req.params).id),
  );
  app.post(`${base}/ask`, { bodyLimit: 65000 }, async (req) => {
    const a = await actor(req, true);
    const d = z
      .object({
        prompt: z.string().trim().min(3).max(12000),
        conversationId: z.uuid().optional(),
        requestId: z.uuid(),
        includeDiagnostics: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);
    return service.ask(a, { ...d, origin: 'web' });
  });
}
