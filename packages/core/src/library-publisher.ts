import { createHash, randomUUID } from 'node:crypto';
import { Routes, type APIMessage } from 'discord.js';
import { TextLibrary, librarySettingsSchema, type Publication } from './library.js';
import { toJson } from './kernel.js';
import { requireThat, type Actor } from './schemas.js';
import type { DiscordGateway } from './discord.js';
import type { LibraryPhoto } from './library-media.js';

type Delivery = {
  status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED';
  revision: number;
  channelId: string;
  requestedBy?: string;
  messageId?: string;
  url?: string;
  token?: string;
  leaseUntil?: string;
  error?: string;
  attempt?: number;
  updatedAt: string;
};
export function libraryDeliveryView(input: unknown) {
  const d = input as Delivery | null | undefined;
  return d
    ? {
        status: d.status,
        revision: d.revision,
        channelId: d.channelId,
        messageId: d.messageId,
        url: d.url,
        error: d.error,
        updatedAt: d.updatedAt,
      }
    : null;
}
export class LibraryPublisher {
  constructor(
    readonly library: TextLibrary,
    readonly discord: DiscordGateway,
  ) {}
  async status(a: Actor, id: string) {
    await this.library.read(a, id);
    const row = await this.library.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: a.guildId, kind: 'library_delivery', key: id } },
    });
    const d = row?.data as Delivery | undefined;
    return libraryDeliveryView(
      d?.status === 'SENDING' && d.leaseUntil && new Date(d.leaseUntil) < this.library.kernel.clock()
        ? { ...d, status: 'FAILED', error: 'LEASE_EXPIRED' }
        : d,
    );
  }
  async request(a: Actor, id: string, selectedChannelId?: string) {
    const post = await this.library.read(a, id);
    requireThat(
      post.canEdit,
      'FORBIDDEN',
      'Somente o autor ou moderador pode publicar este texto no Discord.',
    );
    const cfg = await this.library.settings(a);
    const destination =
      selectedChannelId || post.data.channelId || cfg.categoryChannels[post.data.category] || cfg.channelId;
    requireThat(
      destination && /^\d{17,20}$/.test(destination),
      'CHANNEL_REQUIRED',
      'Selecione o canal de destino no editor.',
    );
    await this.discord.assertChannel(a, destination, 0);
    const delegated =
      destination === cfg.channelId || Object.values(cfg.categoryChannels).includes(destination);
    requireThat(
      a.admin || delegated || (await this.discord.canSend(a, destination)),
      'FORBIDDEN',
      'Você precisa poder enviar mensagens neste canal ou usar um destino autorizado pelo administrador.',
    );
    return this.library.kernel.run(a, async (ctx) => {
      const current = await ctx.must<Publication>('jailbreak_post', id);
      requireThat(
        current.status === 'PUBLISHED' && (current.userId === a.userId || post.canEdit),
        'FORBIDDEN',
        'Publicação indisponível para envio.',
      );
      const settings = librarySettingsSchema.parse(
        (await ctx.get('settings', 'jailbreak_library', false))?.data ?? {},
      );
      requireThat(
        settings.channelId === cfg.channelId &&
          JSON.stringify(settings.categoryChannels) === JSON.stringify(cfg.categoryChannels),
        'SETTINGS_CHANGED',
        'Os destinos mudaram. Atualize o editor e tente novamente.',
      );
      requireThat(
        current.userId === a.userId || a.admin || a.roles.some((r) => settings.moderatorRoleIds.includes(r)),
        'FORBIDDEN',
        'A permissão de moderar esta publicação foi removida.',
      );
      requireThat(
        a.admin ||
          !settings.publisherRoleIds.length ||
          a.roles.some((r) => settings.publisherRoleIds.includes(r) || settings.moderatorRoleIds.includes(r)),
        'FORBIDDEN',
        'Seu cargo não pode publicar.',
      );
      const old = await ctx.get<Delivery>('library_delivery', id, false);
      const differentChannel = Boolean(old && old.data.channelId !== destination);
      const busy =
        old?.data.status === 'SENDING' && old.data.leaseUntil && new Date(old.data.leaseUntil) > ctx.now;
      requireThat(
        !(differentChannel && busy),
        'DELIVERY_BUSY',
        'Aguarde o envio atual terminar antes de escolher outro canal.',
      );
      if (
        !differentChannel &&
        old &&
        old.data.revision === current.data.revision &&
        (old.data.status === 'SENT' || old.data.status === 'QUEUED' || busy)
      )
        return old.data;
      if (differentChannel && old?.data.messageId)
        await ctx.tx.domainRecord.upsert({
          where: {
            guildId_kind_key: {
              guildId: a.guildId,
              kind: 'library_destination',
              key: `${id}:${old.data.channelId}`,
            },
          },
          create: {
            guildId: a.guildId,
            kind: 'library_destination',
            key: `${id}:${old.data.channelId}`,
            data: toJson(libraryDeliveryView(old.data)),
          },
          update: { data: toJson(libraryDeliveryView(old.data)) },
        });
      const priorDestination = differentChannel
        ? await ctx.get<Delivery>('library_destination', `${id}:${destination}`, false)
        : null;
      const attempt = (old?.data.attempt ?? 0) + 1;
      const data: Delivery = {
        ...(busy ? old!.data : {}),
        status: busy ? 'SENDING' : 'QUEUED',
        revision: current.data.revision,
        channelId: destination,
        requestedBy: a.userId,
        messageId: differentChannel ? priorDestination?.data.messageId : old?.data.messageId,
        url: differentChannel ? priorDestination?.data.url : old?.data.url,
        attempt,
        updatedAt: ctx.now.toISOString(),
      };
      // Keep channel visibility for panel-created posts too.
      await ctx.tx.domainRecord.update({
        where: { id: current.id },
        data: { data: toJson({ ...current.data, channelId: destination }) },
      });
      await ctx.put('library_delivery', id, data);
      await ctx.emit(
        'library.publish_requested',
        { postId: id, revision: data.revision },
        `library:${a.guildId}:${id}:${data.revision}:${attempt}`,
      );
      return data;
    });
  }
  async deliver(guildId: string, id: string) {
    const kernel = this.library.kernel;
    const system: Actor = { guildId, userId: '00000000000000000', roles: [], manager: false };
    const token = randomUUID();
    const delivery = await kernel.run(system, async (ctx) => {
      const row = await ctx.get<Delivery>('library_delivery', id, false);
      if (!row || row.data.status === 'SENT') return null;
      requireThat(
        !row.data.leaseUntil || new Date(row.data.leaseUntil) <= ctx.now,
        'DELIVERY_BUSY',
        'O envio já está em andamento.',
      );
      const data = {
        ...row.data,
        status: 'SENDING' as const,
        token,
        leaseUntil: new Date(ctx.now.getTime() + 90000).toISOString(),
      };
      await ctx.put('library_delivery', id, data);
      return data;
    });
    if (!delivery) return;
    try {
      const row = await kernel.db.domainRecord.findUniqueOrThrow({
        where: { guildId_kind_key: { guildId, kind: 'jailbreak_post', key: id } },
      });
      requireThat(row.status === 'PUBLISHED', 'NOT_FOUND', 'A publicação foi arquivada antes do envio.');
      const post = row.data as unknown as Publication;
      const settings = librarySettingsSchema.parse(
        (
          await kernel.db.domainRecord.findUnique({
            where: { guildId_kind_key: { guildId, kind: 'settings', key: 'jailbreak_library' } },
          })
        )?.data ?? {},
      );
      requireThat(delivery.requestedBy, 'FORBIDDEN', 'Solicitante do envio indisponível.');
      let requester = await this.discord.actor(guildId, delivery.requestedBy);
      if (
        (process.env.BOT_OWNER_IDS ?? '')
          .split(',')
          .map((s) => s.trim())
          .includes(requester.userId)
      )
        requester = { ...requester, admin: true };
      const moderator = requester.admin || requester.roles.some((r) => settings.moderatorRoleIds.includes(r));
      requireThat(
        moderator || row.userId === requester.userId,
        'FORBIDDEN',
        'A permissão de autoria/moderação foi removida.',
      );
      requireThat(
        moderator ||
          !settings.publisherRoleIds.length ||
          requester.roles.some((r) => settings.publisherRoleIds.includes(r)),
        'FORBIDDEN',
        'O cargo de publicação foi removido.',
      );
      await this.discord.assertChannel(requester, delivery.channelId, 0);
      requireThat(
        requester.admin ||
          delivery.channelId === settings.channelId ||
          Object.values(settings.categoryChannels).includes(delivery.channelId) ||
          (await this.discord.canSend(requester, delivery.channelId)),
        'FORBIDDEN',
        'A permissão de envio ao canal foi removida.',
      );
      const photos = await kernel.db.domainRecord.findMany({
        where: { guildId, kind: 'library_image', key: { startsWith: `${id}:` } },
        orderBy: { key: 'asc' },
      });
      const compact = post.discordStyle !== 'full';
      const attachText = compact || post.attachFile !== false || post.body.length > 3000;
      const files = [
        ...(attachText
          ? [
              {
                name: `publicacao-${id}.${post.format ?? 'txt'}`,
                data: Buffer.from(post.body, 'utf8'),
                contentType: 'text/plain; charset=utf-8',
              },
            ]
          : []),
        ...photos.map((row) => {
          const photo = row.data as unknown as LibraryPhoto;
          return { name: photo.name, data: Buffer.from(photo.data, 'base64'), contentType: photo.mime };
        }),
      ];
      const preview = compact
        ? post.summary ||
          `${post.category === 'prompt' ? 'Material de jailbreak / prompt da comunidade.' : 'Material compartilhado com a comunidade.'} Baixe o arquivo ${post.format?.toUpperCase() ?? 'TXT'} para acessar o conteúdo completo.`
        : post.body.length > 3000
          ? `${post.body.slice(0, 2960)}\n\nConteúdo completo no arquivo anexado.`
          : post.body;
      const embeds = [
        {
          title: post.title,
          description: preview,
          color: 0x7edec7,
          footer: {
            text: `${post.category} · revisão ${post.revision}${attachText ? ' · conteúdo completo em anexo' : ''}`,
          },
          ...(post.url ? { url: post.url } : {}),
          fields: [
            ...(post.project ? [{ name: 'Projeto', value: post.project, inline: true }] : []),
            ...(post.version ? [{ name: 'Versão', value: post.version, inline: true }] : []),
            ...(post.platform ? [{ name: 'Plataforma', value: post.platform, inline: true }] : []),
          ],
          ...(photos.length ? { image: { url: 'attachment://foto-1.webp' } } : {}),
        },
        ...(photos.length > 1 ? [{ image: { url: 'attachment://foto-2.webp' }, color: 0x7edec7 }] : []),
      ];
      const body = {
        embeds,
        components: post.url
          ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Abrir recurso', url: post.url }] }]
          : [],
        allowed_mentions: { parse: [] as string[] },
        attachments: files.map((f, index) => ({ id: String(index), filename: f.name })),
        ...(delivery.messageId
          ? {}
          : {
              nonce: createHash('sha256')
                .update(`library:${guildId}:${id}:${delivery.channelId}`)
                .digest('hex')
                .slice(0, 24),
              enforce_nonce: true,
            }),
      };
      const response = (
        delivery.messageId
          ? await this.discord.rest.patch(Routes.channelMessage(delivery.channelId, delivery.messageId), {
              body,
              files,
            })
          : await this.discord.rest.post(Routes.channelMessages(delivery.channelId), { body, files })
      ) as APIMessage;
      await kernel.run(system, async (ctx) => {
        const latest = await ctx.must<Delivery>('library_delivery', id);
        requireThat(latest.data.token === token, 'DELIVERY_BUSY', 'Outro envio assumiu esta publicação.');
        const pending = latest.data.revision > post.revision;
        const sent: Delivery = {
          status: pending ? 'QUEUED' : 'SENT',
          revision: pending ? latest.data.revision : post.revision,
          channelId: delivery.channelId,
          requestedBy: latest.data.requestedBy,
          messageId: response.id,
          url: `https://discord.com/channels/${guildId}/${delivery.channelId}/${response.id}`,
          attempt: latest.data.attempt,
          updatedAt: ctx.now.toISOString(),
        };
        await ctx.put('library_delivery', id, sent);
        await ctx.audit('library.discord_sent', id, null, {
          channelId: delivery.channelId,
          requestedBy: latest.data.requestedBy,
          messageId: response.id,
          revision: post.revision,
          imageCount: photos.length,
        });
      });
    } catch (error) {
      const code = String((error as { code?: unknown }).code ?? 'DELIVERY_FAILED').slice(0, 80);
      await kernel.run(system, async (ctx) => {
        const latest = await ctx.must<Delivery>('library_delivery', id);
        if (latest.data.token === token)
          await ctx.put('library_delivery', id, {
            ...latest.data,
            status: 'FAILED',
            token: undefined,
            leaseUntil: undefined,
            error: code,
            updatedAt: ctx.now.toISOString(),
          });
      });
      throw error;
    }
  }
}

export function isLibraryQuestion(input: string) {
  if (input.length > 800 || /^\s*[!/]/.test(input) || /```/.test(input)) return false;
  const text = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (!/\bjail\s*(?:break|brek|brak|brake)s?\b/.test(text)) return false;
  if (/\b(?:nao quero|nao preciso|sem interesse)\b/.test(text)) return false;
  return /\b(?:onde|aonde|cade|kd|tem|encontro|encontrar|procuro|procurando|manda|passa|canal)\b|\?/.test(
    text,
  );
}

export async function libraryGuidance(library: TextLibrary, a: Actor, channelId: string) {
  const s = await library.settings(a);
  if (
    !s.helperEnabled ||
    !s.channelId ||
    s.channelId === channelId ||
    (s.helperChannelIds.length && !s.helperChannelIds.includes(channelId))
  )
    return null;
  if (!(await library.visibility?.canView(a, s.channelId))) return null;
  return library.kernel.run(a, async (ctx) => {
    const keys = [`channel:${channelId}`, `user:${a.userId}`];
    for (const key of keys) {
      const old = await ctx.get('library_guidance', key, false);
      if (old?.expiresAt && old.expiresAt > ctx.now) return null;
    }
    for (const key of keys)
      await ctx.put(
        'library_guidance',
        key,
        {},
        { expiresAt: new Date(ctx.now.getTime() + s.helperCooldownSeconds * 1000) },
      );
    return {
      channelId: s.channelId,
      text: `Os jailbreaks estão em <#${s.channelId}>. Use também \`/jailbreak buscar\` para encontrar publicações e \`/jailbreak ver\` para baixar o arquivo completo.`,
    };
  });
}
