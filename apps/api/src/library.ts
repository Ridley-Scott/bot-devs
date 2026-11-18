import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  TextLibrary,
  LibraryPublisher,
  libraryDraftSchema,
  publicationCategories,
  libraryUploadSchema,
  librarySettingsSchema,
  requireThat,
  friendlyError,
  type Actor,
  type CommunityRouter,
} from '@dev/core';
import { z } from 'zod';

export function registerLibrary(
  app: FastifyInstance,
  router: CommunityRouter,
  actor: (req: FastifyRequest, mutation?: boolean) => Promise<Actor>,
) {
  const library = new TextLibrary(router.kernel, router.discord);
  const publisher = new LibraryPublisher(library, router.discord);
  const uploads = z.array(libraryUploadSchema).max(2);
  async function publishSaved(a: Actor, postId: string, requested: boolean, channelId?: string) {
    if (!requested) return undefined;
    try {
      await publisher.request(a, postId, channelId);
      await publisher.deliver(a.guildId, postId).catch(() => {});
    } catch (error) {
      return `Salvo na biblioteca. Envio ao Discord: ${friendlyError(error)}`;
    }
    return undefined;
  }
  const base = '/api/guilds/:guildId/library';
  const id = (req: FastifyRequest) => z.object({ id: z.string().uuid() }).parse(req.params).id;
  app.get(base, async (req) => {
    const a = await actor(req);
    const q = z
      .object({
        q: z.string().max(100).optional(),
        saved: z.enum(['true', 'false']).optional(),
        page: z.coerce.number().int().min(0).max(49).optional(),
        category: z.enum(publicationCategories).optional(),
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
      channels: await router.discord.publicationChannels(a),
      roles: await router.discord.dashboardRoles(a.guildId),
    };
  });
  app.patch(`${base}/settings`, async (req) => {
    const a = await actor(req, true);
    const input = librarySettingsSchema.parse(req.body);
    requireThat(a.admin, 'FORBIDDEN', 'Somente administradores podem configurar a captura.');
    if (input.channelId) await router.discord.assertChannel(a, input.channelId, 0);
    for (const channelId of Object.values(input.categoryChannels))
      if (channelId) await router.discord.assertChannel(a, channelId, 0);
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
      delivery: await publisher.status(a, post.key),
    };
  });
  app.get(`${base}/:id/images/:index`, async (req, reply) => {
    const a = await actor(req),
      index = z.coerce
        .number()
        .int()
        .min(0)
        .max(1)
        .parse((req.params as { index: string }).index);
    const photo = await library.image(a, id(req), index);
    return reply.type(photo.mime).send(Buffer.from(photo.data, 'base64'));
  });
  app.post(`${base}/:id/publish`, async (req) => {
    const a = await actor(req, true);
    const postId = id(req);
    const { channelId } = z
      .object({
        channelId: z
          .string()
          .regex(/^\d{17,20}$/)
          .optional(),
      })
      .strict()
      .parse(req.body);
    await publisher.request(a, postId, channelId);
    await publisher.deliver(a.guildId, postId).catch(() => {});
    return publisher.status(a, postId);
  });
  app.post(base, { bodyLimit: 14_000_000 }, async (req) => {
    const a = await actor(req, true);
    const input = z
      .object({
        requestId: z.string().uuid(),
        draft: libraryDraftSchema,
        images: uploads.default([]),
        publishToDiscord: z.boolean().default(false),
        channelId: z
          .string()
          .regex(/^\d{17,20}$/)
          .optional(),
      })
      .strict()
      .parse(req.body);
    const row = await library.publish(a, input.draft, input.requestId, undefined, input.images);
    const publicationWarning = await publishSaved(a, row.key, input.publishToDiscord, input.channelId);
    return { ...row, publicationWarning, delivery: await publisher.status(a, row.key) };
  });
  app.patch(`${base}/:id`, { bodyLimit: 14_000_000 }, async (req) => {
    const a = await actor(req, true),
      postId = id(req);
    const input = z
      .union([
        z
          .object({
            draft: libraryDraftSchema,
            images: uploads.optional(),
            publishToDiscord: z.boolean().default(false),
            channelId: z
              .string()
              .regex(/^\d{17,20}$/)
              .optional(),
          })
          .strict(),
        libraryDraftSchema,
      ])
      .parse(req.body);
    const row = await library.edit(
      a,
      postId,
      'draft' in input ? input.draft : input,
      'images' in input ? input.images : undefined,
    );
    const publicationWarning = await publishSaved(
      a,
      postId,
      'publishToDiscord' in input && input.publishToDiscord,
      'channelId' in input ? input.channelId : undefined,
    );
    return { ...row, publicationWarning, delivery: await publisher.status(a, postId) };
  });
  app.post(`${base}/:id/save`, async (req) => library.save(await actor(req, true), id(req)));
  app.post(`${base}/:id/archive`, async (req) => library.archive(await actor(req, true), id(req)));
}
