import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, toJson, type Context } from './kernel.js';
import { requireThat, DomainError, type Actor } from './schemas.js';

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
  })
  .strict();
export const libraryDraftSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    body: z.string().min(1).max(1_000_000),
    category: z.enum(['prompt', 'snippet', 'guide', 'other']).default('prompt'),
    tags: z.array(z.string().trim().min(1).max(32)).max(8).default([]),
  })
  .strict();
export type LibraryDraft = z.infer<typeof libraryDraftSchema>;
type Publication = LibraryDraft & {
  search: string;
  source: 'panel' | 'discord';
  channelId?: string;
  messageId?: string;
  revision: number;
  updatedAt: string;
};
const keySchema = z.string().uuid();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const TXT_LIMIT = 262144;

/** Decode data only. Imported content is never interpreted as HTML, code or instructions. */
export function decodeLibraryText(bytes: Uint8Array) {
  requireThat(
    bytes.byteLength > 0 && bytes.byteLength <= TXT_LIMIT,
    'FILE_SIZE',
    'Cada TXT deve ter entre 1 byte e 256 KiB.',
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
      /\.txt$/i.test(decodeURIComponent(u.pathname)),
    'FILE_SOURCE',
    'Use um anexo TXT enviado ao Discord.',
  );
  const response = await fetcher(u.href, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  requireThat(response.ok && response.body, 'FILE_UNAVAILABLE', 'Não foi possível baixar o TXT.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      requireThat(size <= TXT_LIMIT, 'FILE_SIZE', 'O TXT excede 256 KiB.');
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
      a.admin ||
      post.source === 'panel' ||
      (post.channelId && (await this.visibility?.canView(a, post.channelId))),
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
  ) {
    const draft = libraryDraftSchema.parse(input);
    requireThat(
      Buffer.byteLength(draft.body, 'utf8') <= 1_000_000 && draft.body.trim(),
      'TEXT_SIZE',
      'A publicação deve conter texto e ter no máximo 1 MB.',
    );
    const key = source ? undefined : keySchema.parse(requestId);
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
      const hash = digest(JSON.stringify(draft));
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
        search: `${draft.title} ${draft.tags.join(' ')} ${draft.category}`.toLowerCase(),
        source: source ? 'discord' : 'panel',
        ...source,
        revision: 1,
        updatedAt: ctx.now.toISOString(),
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
      await ctx.audit('library.published', id, null, {
        title: draft.title,
        bytes: Buffer.byteLength(draft.body),
        hash,
        source: data.source,
      });
      return { ...row, data };
    });
  }
  async list(a: Actor, query: { q?: string; saved?: boolean; page?: number } = {}) {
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
      const channels = await this.kernel.db.$queryRaw<
        { id: string }[]
      >`SELECT DISTINCT data->>'channelId' AS id FROM domain_records WHERE guild_id=${a.guildId} AND kind='jailbreak_post' AND status='PUBLISHED' AND data->>'source'='discord'`;
      for (let offset = 0; offset < channels.length; offset += 5)
        await Promise.all(
          channels.slice(offset, offset + 5).map(async (c) => {
            if (c.id && (await this.visibility?.canView(a, c.id))) accessible.push(c.id);
          }),
        );
    }
    return this.kernel.run(a, async (ctx) => {
      const settings = await this.settingsIn(ctx);
      const saves = await ctx.list<{ postId: string }>('library_saved', { userId: a.userId }, 1000);
      const saved = new Set(saves.map((s) => s.data.postId));
      const where = {
        guildId: a.guildId,
        kind: 'jailbreak_post',
        status: 'PUBLISHED',
        ...(!a.admin
          ? {
              OR: [
                { data: { path: ['source'], equals: 'panel' } },
                ...accessible.map((id) => ({ data: { path: ['channelId'], equals: id } })),
              ],
            }
          : {}),
        ...(query.saved ? { key: { in: [...saved] } } : {}),
        ...(q ? { data: { path: ['search'], string_contains: q } } : {}),
      };
      const rows = await ctx.tx.domainRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: page * 20,
        take: 20,
      });
      return {
        items: rows.map((row) => {
          const { body, search: _, ...data } = row.data as unknown as Publication;
          return {
            ...row,
            data: { ...data, preview: body.slice(0, 180) },
            saved: saved.has(row.key),
            canEdit: row.userId === a.userId || this.moderator(a, settings),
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
  async edit(a: Actor, id: string, input: unknown) {
    keySchema.parse(id);
    const draft = libraryDraftSchema.parse(input);
    requireThat(
      Buffer.byteLength(draft.body) <= 1_000_000 && draft.body.trim(),
      'TEXT_SIZE',
      'Texto vazio ou maior que 1 MB.',
    );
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
        search: `${draft.title} ${draft.tags.join(' ')} ${draft.category}`.toLowerCase(),
        revision: row.data.revision + 1,
        updatedAt: ctx.now.toISOString(),
      };
      await ctx.tx.domainRecord.update({ where: { id: row.id }, data: { data: toJson(data) } });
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
