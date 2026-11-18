import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, toJson, type Context } from './kernel.js';
import { requireThat, DomainError, type Actor } from './schemas.js';
import { prepareLibraryPhotos, type LibraryUpload, type LibraryPhoto } from './library-media.js';
export const publicationCategories = [
  'prompt',
  'snippet',
  'guide',
  'app',
  'release',
  'tutorial',
  'resource',
  'announcement',
  'other',
] as const;

export const librarySettingsSchema = z
  .object({
    enabled: z.boolean().default(false),
    channelId: z
      .string()
      .regex(/^\d{17,20}$/)
      .or(z.literal(''))
      .default(''),
    publisherRoleIds: z
      .array(z.string().regex(/^\d{17,20}$/))
      .max(30)
      .default([]),
    moderatorRoleIds: z
      .array(z.string().regex(/^\d{17,20}$/))
      .max(30)
      .default([]),
    autoPublishCaptured: z.boolean().default(false),
    helperEnabled: z.boolean().default(true),
    helperChannelIds: z
      .array(z.string().regex(/^\d{17,20}$/))
      .max(30)
      .default([]),
    helperCooldownSeconds: z.number().int().min(30).max(3600).default(90),
    categoryChannels: z
      .partialRecord(
        z.enum(publicationCategories),
        z
          .string()
          .regex(/^\d{17,20}$/)
          .or(z.literal('')),
      )
      .default({}),
  })
  .strict();
export const libraryDraftSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    body: z.string().min(1).max(1_000_000),
    category: z.enum(publicationCategories).default('prompt'),
    tags: z.array(z.string().trim().min(1).max(32)).max(8).default([]),
    format: z.enum(['txt', 'md']).default('txt'),
    project: z.string().trim().max(80).default(''),
    version: z.string().trim().max(40).default(''),
    platform: z
      .enum(['', 'windows', 'linux', 'macos', 'android', 'ios', 'web', 'cross-platform', 'other'])
      .default(''),
    url: z
      .string()
      .max(1500)
      .refine((s) => {
        if (!s) return true;
        try {
          const u = new URL(s);
          return u.protocol === 'https:' && !u.username && !u.password;
        } catch {
          return false;
        }
      }, 'Use um link HTTPS válido, sem credenciais.')
      .default(''),
    attachFile: z.boolean().default(true),
    summary: z.string().trim().max(400).default(''),
    discordStyle: z.enum(['card', 'full']).default('card'),
  })
  .strict();
export type LibraryDraft = z.infer<typeof libraryDraftSchema>;
export type Publication = LibraryDraft & {
  search: string;
  source: 'panel' | 'discord';
  channelId?: string;
  messageId?: string;
  revision: number;
  updatedAt: string;
  images?: { name: string; mime: string; bytes: number }[];
};
const keySchema = z.string().uuid();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const TXT_LIMIT = 262144;

/** Decode data only. Imported content is never interpreted as HTML, code or instructions. */
export function decodeLibraryText(bytes: Uint8Array) {
  requireThat(
    bytes.byteLength > 0 && bytes.byteLength <= TXT_LIMIT,
    'FILE_SIZE',
    'Cada TXT ou MD deve ter entre 1 byte e 256 KiB.',
  );
  let text: string;
  try {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new DomainError('TEXT_ENCODING', 'Use um arquivo TXT em UTF-8 ou UTF-16 LE.');
  }
  requireThat(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text),
    'BINARY_FILE',
    'O arquivo contém dados binários. Envie somente texto.',
  );
  requireThat(text.trim(), 'EMPTY_FILE', 'O arquivo de texto está vazio.');
  return text;
}

export async function downloadLibraryText(url: string, fetcher: typeof fetch = fetch) {
  const u = new URL(url);
  requireThat(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      ['cdn.discordapp.com', 'media.discordapp.net'].includes(u.hostname) &&
      u.pathname.startsWith('/attachments/') &&
      /\.(txt|md)$/i.test(decodeURIComponent(u.pathname)),
    'FILE_SOURCE',
    'Use um anexo TXT ou MD enviado ao Discord.',
  );
  const response = await fetcher(u.href, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  requireThat(
    response.ok && response.body,
    'FILE_UNAVAILABLE',
    'Não foi possível baixar o arquivo de texto.',
  );
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      requireThat(size <= TXT_LIMIT, 'FILE_SIZE', 'O arquivo excede 256 KiB.');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return decodeLibraryText(Buffer.concat(chunks));
}

export class TextLibrary {
  constructor(
    readonly kernel: Kernel,
    readonly visibility?: { canView(a: Actor, channelId: string): Promise<boolean> },
  ) {}
  private async canRead(a: Actor, post: Publication) {
    return Boolean(
      a.admin || !post.channelId || (post.channelId && (await this.visibility?.canView(a, post.channelId))),
    );
  }
  private async settingsIn(ctx: Context) {
    return librarySettingsSchema.parse((await ctx.get('settings', 'jailbreak_library', false))?.data ?? {});
  }
  private moderator(a: Actor, s: z.infer<typeof librarySettingsSchema>) {
    return Boolean(a.admin || a.roles.some((r) => s.moderatorRoleIds.includes(r)));
  }
  async settings(a: Actor) {
    return this.kernel.run(a, async (ctx) => ({
      ...(await this.settingsIn(ctx)),
      canConfigure: Boolean(a.admin),
      captureAvailable: process.env.ENABLE_MESSAGE_CONTENT?.toLowerCase() === 'true',
    }));
  }
  async configure(a: Actor, input: unknown) {
    admin(a);
    const s = librarySettingsSchema.parse(input);
    requireThat(!s.enabled || s.channelId, 'CHANNEL_REQUIRED', 'Escolha o canal antes de ativar a captura.');
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'jailbreak_library', s));
  }
  async publish(
    a: Actor,
    input: unknown,
    requestId: string,
    source?: { channelId: string; messageId: string },
    uploads: LibraryUpload[] = [],
  ) {
    const draft = libraryDraftSchema.parse(input);
    requireThat(
      Buffer.byteLength(draft.body, 'utf8') <= 1_000_000 && draft.body.trim(),
      'TEXT_SIZE',
      'A publicação deve conter texto e ter no máximo 1 MB.',
    );
    const key = source ? undefined : keySchema.parse(requestId);
    const photos = await prepareLibraryPhotos(uploads);
    return this.kernel.run(a, async (ctx) => {
      const s = await this.settingsIn(ctx);
      requireThat(
        !s.publisherRoleIds.length ||
          this.moderator(a, s) ||
          a.roles.some((r) => s.publisherRoleIds.includes(r)),
        'FORBIDDEN',
        'Seu cargo não pode publicar nesta biblioteca.',
      );
      if (source)
        requireThat(
          s.enabled && s.channelId === source.channelId && /^\d{17,20}$/.test(source.messageId),
          'CAPTURE_DISABLED',
          'Captura desativada para este canal.',
        );
      const receiptKey = source ? `discord:${source.messageId}` : `${a.userId}:${key}`;
      const receipt = await ctx.get<{ id: string; hash: string }>('library_receipt', receiptKey, false);
      const hash = digest(JSON.stringify({ draft, photos: photos.map((p) => digest(p.data)) }));
      if (receipt) {
        requireThat(
          receipt.data.hash === hash,
          'IDEMPOTENCY_CONFLICT',
          'Esta requisição já foi usada com outro texto.',
        );
        return ctx.must<Publication>('jailbreak_post', receipt.data.id);
      }
      const recent = await ctx.tx.domainRecord.count({
        where: {
          guildId: a.guildId,
          kind: 'jailbreak_post',
          userId: a.userId,
          createdAt: { gt: new Date(ctx.now.getTime() - 60000) },
        },
      });
      requireThat(
        recent < 10,
        'LIBRARY_COOLDOWN',
        'Você já publicou 10 textos neste minuto. Aguarde um pouco.',
      );
      requireThat(
        (await ctx.tx.domainRecord.count({ where: { guildId: a.guildId, kind: 'jailbreak_post' } })) < 1000,
        'LIBRARY_FULL',
        'Esta biblioteca atingiu 1.000 publicações. Consulte o responsável.',
      );
      const id = randomUUID();
      const data: Publication = {
        ...draft,
        search:
          `${draft.title} ${draft.project} ${draft.version} ${draft.platform} ${draft.tags.join(' ')} ${draft.category}`.toLowerCase(),
        source: source ? 'discord' : 'panel',
        ...source,
        revision: 1,
        updatedAt: ctx.now.toISOString(),
        images: photos.map(({ data: _, ...p }) => p),
      };
      const row = await ctx.tx.domainRecord.create({
        data: {
          guildId: a.guildId,
          kind: 'jailbreak_post',
          key: id,
          userId: a.userId,
          status: 'PUBLISHED',
          data: toJson(data),
          createdAt: ctx.now,
        },
      });
      await ctx.put('library_receipt', receiptKey, { id, hash });
      await this.storePhotos(ctx, id, photos);
      await ctx.audit('library.published', id, null, {
        title: draft.title,
        bytes: Buffer.byteLength(draft.body),
        hash,
        source: data.source,
      });
      return { ...row, data };
    });
  }
  private async storePhotos(ctx: Context, id: string, photos: LibraryPhoto[]) {
    await ctx.tx.domainRecord.deleteMany({
      where: { guildId: ctx.actor.guildId, kind: 'library_image', key: { startsWith: `${id}:` } },
    });
    for (const [index, photo] of photos.entries())
      await ctx.tx.domainRecord.create({
        data: {
          guildId: ctx.actor.guildId,
          kind: 'library_image',
          key: `${id}:${index}`,
          userId: ctx.actor.userId,
          data: toJson(photo),
        },
      });
  }
  async image(a: Actor, id: string, index: number) {
    await this.read(a, id);
    requireThat(Number.isInteger(index) && index >= 0 && index < 2, 'NOT_FOUND', 'Foto não encontrada.');
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: a.guildId, kind: 'library_image', key: `${id}:${index}` } },
    });
    requireThat(row, 'NOT_FOUND', 'Foto não encontrada.');
    return row.data as unknown as LibraryPhoto;
  }
  async list(a: Actor, query: { q?: string; category?: string; saved?: boolean; page?: number } = {}) {
    const q = z
      .string()
      .max(100)
      .parse(query.q ?? '')
      .trim()
      .toLowerCase();
    const page = z
      .number()
      .int()
      .min(0)
      .max(49)
      .parse(query.page ?? 0);
    const accessible: string[] = [];
    if (!a.admin) {
      const rows = await this.kernel.db.$queryRaw<
        { key: string; channel: string | null }[]
      >`SELECT key, data->>'channelId' AS channel FROM domain_records WHERE guild_id=${a.guildId} AND kind='jailbreak_post' AND status='PUBLISHED'`;
      const channels = [...new Set(rows.map((r) => r.channel).filter((c): c is string => Boolean(c)))];
      const allowed = new Set<string>();
      for (let offset = 0; offset < channels.length; offset += 5)
        await Promise.all(
          channels.slice(offset, offset + 5).map(async (c) => {
            if (await this.visibility?.canView(a, c)) allowed.add(c);
          }),
        );
      accessible.push(...rows.filter((r) => !r.channel || allowed.has(r.channel)).map((r) => r.key));
    }
    return this.kernel.run(a, async (ctx) => {
      const settings = await this.settingsIn(ctx);
      const saves = await ctx.list<{ postId: string }>('library_saved', { userId: a.userId }, 1000);
      const saved = new Set(saves.map((s) => s.data.postId));
      const where = {
        guildId: a.guildId,
        kind: 'jailbreak_post',
        status: 'PUBLISHED',
        ...(!a.admin || query.saved
          ? {
              key: {
                in: query.saved ? [...saved].filter((k) => a.admin || accessible.includes(k)) : accessible,
              },
            }
          : {}),
        ...(q ? { data: { path: ['search'], string_contains: q } } : {}),
        ...(query.category
          ? {
              AND: [
                {
                  data: {
                    path: ['category'],
                    equals: z.enum(publicationCategories).parse(query.category),
                  },
                },
              ],
            }
          : {}),
      };
      const rows = await ctx.tx.domainRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: page * 20,
        take: 20,
      });
      const deliveries = await ctx.tx.domainRecord.findMany({
        where: { guildId: a.guildId, kind: 'library_delivery', key: { in: rows.map((r) => r.key) } },
      });
      return {
        items: rows.map((row) => {
          const { body, search: _, ...data } = row.data as unknown as Publication;
          return {
            ...row,
            data: { ...data, preview: body.slice(0, 180) },
            saved: saved.has(row.key),
            canEdit: row.userId === a.userId || this.moderator(a, settings),
            delivery: (() => {
              const d = deliveries.find((d) => d.key === row.key)?.data as
                | {
                    status?: string;
                    revision?: number;
                    url?: string;
                    channelId?: string;
                    updatedAt?: string;
                    error?: string;
                    leaseUntil?: string;
                  }
                | undefined;
              return d
                ? {
                    status:
                      d.status === 'SENDING' && d.leaseUntil && new Date(d.leaseUntil) < ctx.now
                        ? 'FAILED'
                        : d.status,
                    revision: d.revision,
                    url: d.url,
                    channelId: d.channelId,
                    updatedAt: d.updatedAt,
                    error: d.error,
                  }
                : null;
            })(),
          };
        }),
        page,
        total: await ctx.tx.domainRecord.count({ where }),
        canModerate: this.moderator(a, settings),
      };
    });
  }
  async read(a: Actor, id: string) {
    keySchema.parse(id);
    return this.kernel.run(a, async (ctx) => {
      const row = await ctx.must<Publication>('jailbreak_post', id);
      requireThat(row.status === 'PUBLISHED', 'NOT_FOUND', 'Publicação indisponível.');
      requireThat(
        await this.canRead(a, row.data),
        'FORBIDDEN',
        'Você não tem acesso ao canal de origem deste texto.',
      );
      return { ...row, canEdit: row.userId === a.userId || this.moderator(a, await this.settingsIn(ctx)) };
    });
  }
  async edit(a: Actor, id: string, input: unknown, uploads?: LibraryUpload[]) {
    keySchema.parse(id);
    const draft = libraryDraftSchema.parse(input);
    requireThat(
      Buffer.byteLength(draft.body) <= 1_000_000 && draft.body.trim(),
      'TEXT_SIZE',
      'Texto vazio ou maior que 1 MB.',
    );
    const photos = uploads === undefined ? undefined : await prepareLibraryPhotos(uploads);
    return this.kernel.run(a, async (ctx) => {
      const row = await ctx.must<Publication>('jailbreak_post', id);
      requireThat(
        row.status === 'PUBLISHED' &&
          (row.userId === a.userId || this.moderator(a, await this.settingsIn(ctx))),
        'FORBIDDEN',
        'Somente o autor ou moderador pode editar.',
      );
      const data = {
        ...row.data,
        ...draft,
        search:
          `${draft.title} ${draft.project} ${draft.version} ${draft.platform} ${draft.tags.join(' ')} ${draft.category}`.toLowerCase(),
        revision: row.data.revision + 1,
        updatedAt: ctx.now.toISOString(),
        ...(photos ? { images: photos.map(({ data: _, ...p }) => p) } : {}),
      };
      await ctx.tx.domainRecord.update({ where: { id: row.id }, data: { data: toJson(data) } });
      if (photos) await this.storePhotos(ctx, id, photos);
      await ctx.audit(
        'library.edited',
        id,
        { hash: digest(row.data.body) },
        { hash: digest(draft.body), revision: data.revision },
      );
      return { ...row, data };
    });
  }
  async archive(a: Actor, id: string) {
    keySchema.parse(id);
    return this.kernel.run(a, async (ctx) => {
      const row = await ctx.must<Publication>('jailbreak_post', id);
      requireThat(
        row.userId === a.userId || this.moderator(a, await this.settingsIn(ctx)),
        'FORBIDDEN',
        'Somente o autor ou moderador pode arquivar.',
      );
      await ctx.tx.domainRecord.update({ where: { id: row.id }, data: { status: 'ARCHIVED' } });
      await ctx.audit('library.archived', id, { status: row.status }, { status: 'ARCHIVED' });
      return { archived: true };
    });
  }
  async save(a: Actor, id: string) {
    keySchema.parse(id);
    await this.read(a, id);
    return this.kernel.run(a, async (ctx) => {
      const post = await ctx.must('jailbreak_post', id);
      requireThat(post.status === 'PUBLISHED', 'NOT_FOUND', 'Publicação indisponível.');
      const key = `${a.userId}:${id}`,
        existing = await ctx.get('library_saved', key, false);
      if (existing) await ctx.tx.domainRecord.delete({ where: { id: existing.id } });
      else await ctx.put('library_saved', key, { postId: id }, { userId: a.userId });
      return { saved: !existing };
    });
  }
}
