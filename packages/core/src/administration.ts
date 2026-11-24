import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  Routes,
  PermissionFlagsBits as P,
  type APIRole,
  type APIMessage,
  type APIGuildMember,
} from 'discord.js';
import { Kernel, admin, confirm, managerOnly } from './kernel.js';
import { snowflake, requireThat, type Actor } from './schemas.js';
import { DiscordGateway, guildPermissions } from './discord.js';
export const staffSchema = z
  .object({
    communicationsRoleIds: z.array(snowflake).max(20).default([]),
    roleManagerRoleIds: z.array(snowflake).max(20).default([]),
    moderatorRoleIds: z.array(snowflake).max(20).default([]),
  })
  .strict();
type Staff = z.infer<typeof staffSchema>;
const imageUrl = z
  .url()
  .max(1500)
  .refine((u) => new URL(u).protocol === 'https:', 'Use uma URL HTTPS.');
const upload = z
  .object({
    name: z.string().regex(/^[\w .-]{1,80}\.(png|jpe?g|gif|webp)$/i),
    data: z.string().max(11200000),
  })
  .strict();
export function decodeImage(value: z.infer<typeof upload>) {
  const data = Buffer.from(value.data.replace(/^data:image\/[a-z+]+;base64,/, ''), 'base64');
  requireThat(data.length > 12 && data.length <= 8 * 1024 * 1024, 'IMAGE_LIMIT', 'Imagem deve ter até 8 MB.');
  const mime = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? 'image/png'
    : data[0] === 255 && data[1] === 216
      ? 'image/jpeg'
      : data.subarray(0, 3).toString() === 'GIF'
        ? 'image/gif'
        : data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP'
          ? 'image/webp'
          : null;
  requireThat(mime, 'INVALID_IMAGE', 'Use PNG, JPEG, GIF ou WebP válido.');
  return { data, mime, name: value.name };
}
export const messageSchema = z
  .object({
    channelId: snowflake,
    content: z.string().max(2000).default(''),
    embed: z
      .object({
        title: z.string().max(256).optional(),
        description: z.string().max(4096).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .default('#c2f970'),
        image: imageUrl.optional(),
        thumbnail: imageUrl.optional(),
        footer: z.string().max(1000).optional(),
      })
      .strict()
      .optional(),
    images: z.array(upload).max(5).default([]),
    inlineImage: z.boolean().default(false),
    button: z
      .object({ label: z.string().trim().min(1).max(80), url: imageUrl })
      .strict()
      .optional(),
    confirm: z.literal(true),
  })
  .strict()
  .refine(
    (v) =>
      Boolean(
        v.content?.trim() ||
        v.embed?.title?.trim() ||
        v.embed?.description?.trim() ||
        v.embed?.image ||
        v.images.length,
      ),
    'Informe texto, embed ou imagem.',
  );
export class AdministrationService {
  async members(a: Actor, after?: string) {
    admin(a);
    if (after) snowflake.parse(after);
    const cfg = (await this.staff(a)) as Staff;
    const c = await this.discord.context(a.guildId, a.userId);
    const members = (await this.discord.rest.get(Routes.guildMembers(a.guildId), {
      query: new URLSearchParams({ limit: '100', ...(after ? { after } : {}) }),
    })) as APIGuildMember[];
    return {
      next: members.length === 100 ? members.at(-1)?.user?.id : null,
      members: members.map((m) => {
        const permissions = guildPermissions(a.guildId, c.roles, m, c.guild.owner_id),
          functions: string[] = [];
        if (permissions & P.Administrator) functions.push('Administrador');
        else if (permissions & P.ManageGuild) functions.push('Gestor');
        if (m.roles.some((r) => cfg.communicationsRoleIds.includes(r))) functions.push('Comunicação');
        if (m.roles.some((r) => cfg.roleManagerRoleIds.includes(r))) functions.push('Cargos');
        if (
          m.roles.some((r) => cfg.moderatorRoleIds.includes(r)) ||
          permissions & (P.BanMembers | P.KickMembers | P.ModerateMembers | P.ManageMessages)
        )
          functions.push('Moderação');
        return { id: m.user?.id, name: m.user?.username, staff: functions.length > 0, functions };
      }),
    };
  }
  constructor(
    readonly kernel: Kernel,
    readonly discord: DiscordGateway,
  ) {}
  async allowed(a: Actor, scope: 'communicationsRoleIds' | 'roleManagerRoleIds') {
    if (a.admin || a.manager) return;
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: a.guildId, kind: 'settings', key: 'staff' } },
    });
    const cfg = staffSchema.parse(row?.data ?? {});
    requireThat(
      a.roles.some((r) => cfg[scope].includes(r)),
      'FORBIDDEN',
      'Sua função de staff não permite esta ação.',
    );
  }
  async staff(a: Actor, input?: unknown) {
    admin(a);
    if (input === undefined)
      return this.kernel.run(
        a,
        async (ctx) => (await ctx.get('settings', 'staff', false))?.data ?? staffSchema.parse({}),
      );
    const data = staffSchema.parse(input);
    const c = await this.discord.context(a.guildId, a.userId);
    requireThat(
      Object.values(data)
        .flat()
        .every((id) => id !== a.guildId && c.roles.some((r) => r.id === id)),
      'INVALID_ROLE',
      'Escolha cargos existentes; @everyone não pode ser staff.',
    );
    return this.kernel.run(a, (ctx) => ctx.put('settings', 'staff', data));
  }
  async send(a: Actor, input: unknown, requestId: string) {
    await this.allowed(a, 'communicationsRoleIds');
    const d = messageSchema.parse(input);
    await this.discord.assertChannel(a, d.channelId);
    const files = d.images.map(decodeImage);
    requireThat(
      files.reduce((n, f) => n + f.data.length, 0) <= 8 * 1024 * 1024,
      'IMAGE_LIMIT',
      'O total de imagens deve ter até 8 MB.',
    );
    return this.kernel.run(a, async (ctx) => {
      const key = `${a.userId}:${requestId}`,
        prior = await ctx.get<{ messageId: string; channelId: string }>('sent_message', key, false);
      if (prior) return prior.data;
      const e = d.embed;
      const image = e?.image ?? (d.inlineImage && files.length ? `attachment://${files[0].name}` : undefined);
      const message = (await this.discord.rest.post(Routes.channelMessages(d.channelId), {
        body: {
          content: d.content,
          allowed_mentions: { parse: [] },
          nonce: createHash('sha256').update(`${a.guildId}:${key}`).digest('hex').slice(0, 24),
          enforce_nonce: true,
          embeds:
            e || image
              ? [
                  {
                    title: e?.title,
                    description: e?.description,
                    color: parseInt((e?.color ?? '#7edec7').slice(1), 16),
                    image: image ? { url: image } : undefined,
                    thumbnail: e?.thumbnail ? { url: e.thumbnail } : undefined,
                    footer: e?.footer ? { text: e.footer } : undefined,
                  },
                ]
              : [],
          components: d.button
            ? [{ type: 1, components: [{ type: 2, style: 5, label: d.button.label, url: d.button.url }] }]
            : [],
        },
        files: files.map((f) => ({ name: f.name, data: f.data, contentType: f.mime })),
      })) as APIMessage;
      const result = {
        messageId: message.id,
        channelId: d.channelId,
        url: `https://discord.com/channels/${a.guildId}/${d.channelId}/${message.id}`,
        title: (e?.title || d.content).slice(0, 100),
      };
      await ctx.put('sent_message', key, result, { userId: a.userId });
      await ctx.audit('communication.sent', message.id, null, {
        channelId: d.channelId,
        imageCount: files.length,
        embed: Boolean(e),
      });
      return result;
    });
  }
  async profile(a: Actor, input: unknown) {
    await this.kernel.run(a, async () => {});
    const d = z
      .object({
        nickname: z.string().min(1).max(32).nullable().optional(),
        username: z.string().min(2).max(32).optional(),
        avatar: upload.nullable().optional(),
        confirm: z.literal(true),
      })
      .strict()
      .parse(input);
    managerOnly(a);
    if (d.username !== undefined || d.avatar !== undefined) {
      const owners = (process.env.BOT_OWNER_IDS ?? '').split(',').map((x) => x.trim());
      requireThat(
        owners.includes(a.userId),
        'BOT_OWNER_REQUIRED',
        'Nome e foto globais só podem ser alterados pelos IDs em BOT_OWNER_IDS.',
      );
    }
    if (d.nickname !== undefined)
      await this.discord.rest.patch(Routes.guildMember(a.guildId, await this.discord.self()), {
        body: { nick: d.nickname },
      });
    if (d.username !== undefined || d.avatar !== undefined) {
      const image = d.avatar ? decodeImage(d.avatar) : null;
      await this.discord.rest.patch(Routes.user('@me'), {
        body: {
          ...(d.username !== undefined ? { username: d.username } : {}),
          ...(d.avatar !== undefined
            ? { avatar: image ? `data:${image.mime};base64,${image.data.toString('base64')}` : null }
            : {}),
        },
      });
    }
    return this.kernel.run(a, async (ctx) => {
      await ctx.audit('bot.profile_updated', await this.discord.self(), null, {
        nickname: d.nickname,
        username: d.username,
        avatar: d.avatar === null ? 'REMOVED' : d.avatar ? 'UPDATED' : 'UNCHANGED',
      });
      return { ok: true };
    });
  }
  async roles(a: Actor, action: string, input: unknown) {
    await this.allowed(a, 'roleManagerRoleIds');
    const d = z
      .object({
        roleId: snowflake.optional(),
        userId: snowflake.optional(),
        name: z.string().min(1).max(100).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .optional(),
        confirm: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    if (action === 'listar') return this.discord.rest.get(Routes.guildRoles(a.guildId));
    confirm(d.confirm);
    if (action === 'criar') {
      requireThat(d.name, 'INVALID', 'Informe o nome do cargo.');
      const role = (await this.discord.rest.post(Routes.guildRoles(a.guildId), {
        body: { name: d.name, color: parseInt((d.color ?? '#000000').slice(1), 16), permissions: '0' },
      })) as APIRole;
      await this.kernel.run(a, (ctx) =>
        ctx.audit('role.created', role.id, null, { name: d.name, color: d.color }),
      );
      return { id: role.id };
    }
    requireThat(d.roleId, 'INVALID', 'Informe o cargo.');
    await this.discord.safeRole(a.guildId, d.roleId);
    const actor = await this.discord.context(a.guildId, a.userId),
      role = actor.roles.find((r) => r.id === d.roleId)!;
    requireThat(
      actor.guild.owner_id === a.userId || actor.highest > role.position,
      'HIERARCHY',
      'Seu cargo deve estar acima do cargo alterado.',
    );
    if (action === 'adicionar' || action === 'remover') {
      requireThat(d.userId, 'INVALID', 'Informe o membro.');
      await this.discord.context(a.guildId, d.userId);
      await this.discord.role(a.guildId, d.userId, d.roleId, action === 'adicionar');
    } else if (action === 'editar')
      await this.discord.rest.patch(Routes.guildRole(a.guildId, d.roleId), {
        body: { name: d.name, ...(d.color ? { color: parseInt(d.color.slice(1), 16) } : {}) },
      });
    else if (action === 'excluir') {
      admin(a);
      await this.discord.rest.delete(Routes.guildRole(a.guildId, d.roleId));
    } else throw Error('unknown_role_action');
    await this.kernel.run(a, (ctx) => ctx.audit(`role.${action}`, d.roleId!, { name: role.name }, d));
    return { ok: true };
  }
}
