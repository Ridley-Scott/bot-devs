import type { FastifyInstance, FastifyRequest } from 'fastify';
import { TextLibrary, librarySettingsSchema, requireThat, type Actor, type CommunityRouter } from '@dev/core';
import { z } from 'zod';

export function registerLibrary(
  app: FastifyInstance,
  router: CommunityRouter,
  actor: (req: FastifyRequest, mutation?: boolean) => Promise<Actor>,
) {
  const library = new TextLibrary(router.kernel, router.discord);
  const base = '/api/guilds/:guildId/library';
  const id = (req: FastifyRequest) => z.object({ id: z.string().uuid() }).parse(req.params).id;
  app.get(base, async (req) => {
    const a = await actor(req);
    const q = z
      .object({
        q: z.string().max(100).optional(),
        saved: z.enum(['true', 'false']).optional(),
        page: z.coerce.number().int().min(0).max(49).optional(),
      })
      .strict()
      .parse(req.query);
    const result = await library.list(a, { ...q, saved: q.saved === 'true' });
    const names = new Map<string, string>();
    const ids = [...new Set(result.items.map((p) => p.userId).filter((id): id is string => Boolean(id)))];
    for (let offset = 0; offset < ids.length; offset += 5)
      await Promise.all(
        ids.slice(offset, offset + 5).map(async (userId) => {
          const person = await router.discord.memberIdentity(a.guildId, userId).catch(() => null);
          if (person) names.set(userId, `${person.displayName} · @${person.username}`);
        }),
      );
    return {
      ...result,
      items: result.items.map((p) => ({
        ...p,
        authorName: names.get(p.userId ?? '') ?? 'Membro da comunidade',
      })),
    };
  });
  app.get(`${base}/settings`, async (req) => {
    const a = await actor(req);
    return {
      ...(await library.settings(a)),
      channels: await router.discord.dashboardChannels(a.guildId),
      roles: await router.discord.dashboardRoles(a.guildId),
    };
  });
  app.patch(`${base}/settings`, async (req) => {
    const a = await actor(req, true);
    const input = librarySettingsSchema.parse(req.body);
    requireThat(a.admin, 'FORBIDDEN', 'Somente administradores podem configurar a captura.');
    if (input.channelId) await router.discord.assertChannel(a, input.channelId, 0);
    return library.configure(a, input);
  });
  app.get(`${base}/:id`, async (req) => {
    const a = await actor(req),
      post = await library.read(a, id(req));
    const person = post.userId
      ? await router.discord.memberIdentity(a.guildId, post.userId).catch(() => null)
      : null;
    return {
      ...post,
      authorName: person ? `${person.displayName} · @${person.username}` : 'Membro da comunidade',
    };
  });
  app.post(base, { bodyLimit: 1_200_000 }, async (req) => {
    const a = await actor(req, true);
    const input = z.object({ requestId: z.string().uuid(), draft: z.unknown() }).strict().parse(req.body);
    return library.publish(a, input.draft, input.requestId);
  });
  app.patch(`${base}/:id`, { bodyLimit: 1_200_000 }, async (req) =>
    library.edit(await actor(req, true), id(req), req.body),
  );
  app.post(`${base}/:id/save`, async (req) => library.save(await actor(req, true), id(req)));
  app.post(`${base}/:id/archive`, async (req) => library.archive(await actor(req, true), id(req)));
}
