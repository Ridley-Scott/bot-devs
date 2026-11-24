import {
  REST,
  Routes,
  PermissionFlagsBits as P,
  ChannelType,
  type APIChannel,
  type APIGuild,
  type APIGuildMember,
  type APIRole,
  type APIMessage,
  type APIUser,
} from 'discord.js';
import type { PrismaClient } from '@prisma/client';
import { requireThat, type Actor } from './schemas.js';
import type { ModerationAction, ModerationPort, Ticket, TicketPort } from './moderation.js';
import type { ChannelAccessPort } from './questions.js';
import type { EvidencePort } from './reputation.js';
const dangerous =
  P.Administrator |
  P.ManageGuild |
  P.ManageRoles |
  P.ManageChannels |
  P.BanMembers |
  P.KickMembers |
  P.ModerateMembers |
  P.ManageWebhooks |
  P.ManageMessages |
  P.MentionEveryone;
export function guildPermissions(guildId: string, roles: APIRole[], member: APIGuildMember, ownerId: string) {
  if (member.user?.id === ownerId) return ~0n;
  return roles
    .filter((r) => r.id === guildId || member.roles.includes(r.id))
    .reduce((n, r) => n | BigInt(r.permissions), 0n);
}
export function channelPermissions(
  base: bigint,
  guildId: string,
  roles: string[],
  userId: string,
  overwrites: { id: string; type: number; allow: string; deny: string }[],
) {
  if (base & P.Administrator) return ~0n;
  let result = base;
  const everyone = overwrites.find((o) => o.id === guildId);
  if (everyone) result = (result & ~BigInt(everyone.deny)) | BigInt(everyone.allow);
  let allow = 0n,
    deny = 0n;
  for (const o of overwrites)
    if (o.type === 0 && roles.includes(o.id)) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
  result = (result & ~deny) | allow;
  const own = overwrites.find((o) => o.type === 1 && o.id === userId);
  return own ? (result & ~BigInt(own.deny)) | BigInt(own.allow) : result;
}
export class DiscordGateway implements ChannelAccessPort, EvidencePort, ModerationPort, TicketPort {
  readonly rest: REST;
  private botId?: string;
  constructor(
    token: string,
    readonly db: PrismaClient,
  ) {
    this.rest = new REST({ version: '10', timeout: 15000 }).setToken(token);
  }
  async self() {
    return (this.botId ??= ((await this.rest.get(Routes.user('@me'))) as APIUser).id);
  }
  async dashboardGuilds() {
    const guilds: { id: string; name: string }[] = [];
    let after: string | undefined;
    for (;;) {
      const query = new URLSearchParams({ limit: '200', ...(after ? { after } : {}) });
      const batch = (await this.rest.get(Routes.userGuilds(), { query })) as { id: string; name: string }[];
      guilds.push(...batch.map(({ id, name }) => ({ id, name })));
      if (batch.length < 200) return guilds;
      after = batch[batch.length - 1]!.id;
    }
  }
  async dashboardGuild(guildId: string) {
    const guild = (await this.rest.get(Routes.guild(guildId), {
      query: new URLSearchParams({ with_counts: 'true' }),
    })) as APIGuild;
    return { name: guild.name, memberCount: guild.approximate_member_count ?? null };
  }
  async dashboardChannels(guildId: string) {
    const channels = (await this.rest.get(Routes.guildChannels(guildId))) as APIChannel[];
    return channels
      .filter((channel) => 'name' in channel)
      .map((channel) => ({ id: channel.id, name: channel.name, type: channel.type }));
  }
  async dashboardRoles(guildId: string) {
    const roles = (await this.rest.get(Routes.guildRoles(guildId))) as APIRole[];
    return roles.filter((role) => role.id !== guildId).map(({ id, name }) => ({ id, name }));
  }
  async publicationChannels(a: Actor, includeAnnouncement = false) {
    const [channels, c] = await Promise.all([
      this.rest.get(Routes.guildChannels(a.guildId)) as Promise<APIChannel[]>,
      this.context(a.guildId, a.userId),
    ]);
    return channels
      .filter(
        (channel) =>
          (channel.type === ChannelType.GuildText ||
            (includeAnnouncement && channel.type === ChannelType.GuildAnnouncement)) &&
          Boolean(
            channelPermissions(
              c.permissions,
              a.guildId,
              c.member.roles,
              a.userId,
              channel.permission_overwrites ?? [],
            ) & P.ViewChannel,
          ),
      )
      .map((channel) => ({
        id: channel.id,
        name: 'name' in channel ? channel.name : null,
        type: channel.type,
      }));
  }
  async memberIdentity(guildId: string, userId: string) {
    const member = (await this.rest.get(Routes.guildMember(guildId, userId))) as APIGuildMember;
    requireThat(member.user, 'NOT_FOUND', 'Membro não encontrado.');
    return {
      username: member.user.username,
      displayName: member.nick ?? member.user.global_name ?? member.user.username,
    };
  }
  async assertChannel(a: Actor, channelId: string, type?: number) {
    const channel = (await this.rest.get(Routes.channel(channelId))) as APIChannel;
    requireThat(
      'guild_id' in channel &&
        channel.guild_id === a.guildId &&
        (type === undefined || channel.type === type),
      'INVALID_CHANNEL',
      'Canal não existe neste servidor ou tem tipo incorreto.',
    );
    requireThat(await this.canView(a, channelId), 'FORBIDDEN', 'Canal inacessível.');
    return channel;
  }
  async canSend(a: Actor, channelId: string) {
    const [c, channel] = await Promise.all([
      this.context(a.guildId, a.userId),
      this.rest.get(Routes.channel(channelId)) as Promise<APIChannel>,
    ]);
    if (!('guild_id' in channel) || channel.guild_id !== a.guildId || channel.type !== ChannelType.GuildText)
      return false;
    const permissions = channelPermissions(
      c.permissions,
      a.guildId,
      c.member.roles,
      a.userId,
      'permission_overwrites' in channel ? (channel.permission_overwrites ?? []) : [],
    );
    return Boolean(permissions & P.ViewChannel && permissions & P.SendMessages);
  }
  async context(guildId: string, userId: string) {
    const [guild, roles, member] = await Promise.all([
      this.rest.get(Routes.guild(guildId)) as Promise<APIGuild>,
      this.rest.get(Routes.guildRoles(guildId)) as Promise<APIRole[]>,
      this.rest.get(Routes.guildMember(guildId, userId)) as Promise<APIGuildMember>,
    ]);
    return {
      guild,
      roles,
      member,
      permissions: guildPermissions(guildId, roles, member, guild.owner_id),
      highest: Math.max(0, ...roles.filter((r) => member.roles.includes(r.id)).map((r) => r.position)),
    };
  }
  async actor(guildId: string, userId: string): Promise<Actor> {
    const c = await this.context(guildId, userId),
      admin = Boolean(c.permissions & P.Administrator);
    const staff = await this.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId, kind: 'settings', key: 'staff' } },
    });
    const delegated = (staff?.data as { moderatorRoleIds?: string[] } | undefined)?.moderatorRoleIds ?? [];
    return {
      guildId,
      userId,
      owner: c.guild.owner_id === userId,
      roles: c.member.roles,
      admin,
      manager: admin || Boolean(c.permissions & P.ManageGuild),
      moderator:
        c.member.roles.some((r) => delegated.includes(r)) ||
        admin ||
        Boolean(c.permissions & (P.BanMembers | P.KickMembers | P.ModerateMembers | P.ManageMessages)),
    };
  }
  async canView(a: Actor, channelId: string) {
    try {
      const channel = (await this.rest.get(Routes.channel(channelId))) as APIChannel;
      requireThat(
        'guild_id' in channel && channel.guild_id === a.guildId,
        'FORBIDDEN',
        'Canal de outro servidor.',
      );
      const c = await this.context(a.guildId, a.userId);
      const parent =
        'parent_id' in channel &&
        channel.parent_id &&
        [ChannelType.PrivateThread, ChannelType.PublicThread, ChannelType.AnnouncementThread].includes(
          channel.type,
        )
          ? ((await this.rest.get(Routes.channel(channel.parent_id))) as APIChannel)
          : channel;
      const permissions = channelPermissions(
        c.permissions,
        a.guildId,
        c.member.roles,
        a.userId,
        'permission_overwrites' in parent ? (parent.permission_overwrites ?? []) : [],
      );
      if (channel.type === ChannelType.PrivateThread) {
        if (!(permissions & P.ManageThreads))
          await this.rest.get(`/channels/${channelId}/thread-members/${a.userId}`);
      }
      return Boolean(permissions & P.ViewChannel);
    } catch {
      return false;
    }
  }
  async verify(a: Actor, url: string, targetId: string) {
    const match = /^https:\/\/discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})$/.exec(url);
    requireThat(
      match && match[1] === a.guildId,
      'INVALID_EVIDENCE',
      'Use o link de uma mensagem deste servidor.',
    );
    requireThat(await this.canView(a, match[2]), 'FORBIDDEN', 'Você não pode acessar a evidência.');
    const message = (await this.rest.get(Routes.channelMessage(match[2], match[3]))) as APIMessage;
    requireThat(
      message.author.id === targetId && !message.author.bot && message.content.trim().length >= 15,
      'INVALID_EVIDENCE',
      'Evidência precisa ser uma contribuição do membro indicado.',
    );
  }
  async safeRole(guildId: string, roleId: string) {
    const me = await this.context(guildId, await this.self()),
      role = me.roles.find((r) => r.id === roleId);
    requireThat(
      role && !role.managed && role.id !== guildId && !(BigInt(role.permissions) & dangerous),
      'UNSAFE_ROLE',
      'Use apenas cargos cosméticos sem privilégios administrativos.',
    );
    requireThat(
      me.permissions & P.ManageRoles && me.highest > role.position,
      'ROLE_HIERARCHY',
      'O bot precisa gerenciar cargos e estar acima do cargo escolhido.',
    );
  }
  async role(guildId: string, userId: string, roleId: string, add: boolean) {
    if (add) await this.safeRole(guildId, roleId);
    const route = Routes.guildMemberRole(guildId, userId, roleId);
    if (add) await this.rest.put(route, { reason: 'Dev Community: cargo elegível' });
    else await this.rest.delete(route, { reason: 'Dev Community: elegibilidade encerrada' });
  }
  async prepare(a: Actor, action: ModerationAction) {
    const c = await this.context(a.guildId, a.userId),
      me = await this.context(a.guildId, await this.self());
    const required: Record<string, bigint> = {
      ban: P.BanMembers,
      unban: P.BanMembers,
      kick: P.KickMembers,
      timeout: P.ModerateMembers,
      warn: P.ModerateMembers,
      clear: P.ManageMessages,
      lock: P.ManageChannels,
      unlock: P.ManageChannels,
      slowmode: P.ManageChannels,
    };
    const permission = required[action.action];
    requireThat(permission, 'INVALID_ACTION', 'Ação de moderação inválida.');
    requireThat(
      c.permissions & P.Administrator || c.permissions & permission,
      'FORBIDDEN',
      'Você não possui a permissão Discord necessária.',
    );
    requireThat(
      me.permissions & P.Administrator || me.permissions & permission,
      'BOT_PERMISSION',
      'O bot não possui a permissão necessária.',
    );
    if (['ban', 'kick', 'timeout', 'warn'].includes(action.action)) {
      requireThat(
        action.userId &&
          action.userId !== a.userId &&
          action.userId !== (await this.self()) &&
          action.userId !== c.guild.owner_id,
        'INVALID_TARGET',
        'Alvo inválido.',
      );
      let target;
      try {
        target = await this.context(a.guildId, action.userId);
      } catch (error) {
        if (['ban', 'kick'].includes(action.action) && (error as { status?: number }).status === 404)
          return action;
        throw error;
      }
      requireThat(
        target.guild.owner_id !== action.userId &&
          me.highest > target.highest &&
          (c.guild.owner_id === a.userId || c.highest > target.highest),
        'HIERARCHY',
        'A hierarquia impede esta ação.',
      );
    }
    if (action.action === 'unban') requireThat(action.userId, 'INVALID_TARGET', 'Informe o membro.');
    if (['clear', 'lock', 'unlock', 'slowmode'].includes(action.action)) {
      requireThat(
        action.channelId && (await this.canView(a, action.channelId)),
        'FORBIDDEN',
        'Canal inválido ou inacessível.',
      );
      const channel = (await this.rest.get(Routes.channel(action.channelId))) as APIChannel;
      requireThat(
        'guild_id' in channel && channel.guild_id === a.guildId,
        'FORBIDDEN',
        'Canal de outro servidor.',
      );
      if (action.action === 'clear' && !action.messageIds) {
        requireThat(action.count, 'INVALID', 'Informe a quantidade.');
        const messages = (await this.rest.get(Routes.channelMessages(action.channelId), {
          query: new URLSearchParams({ limit: String(action.count) }),
        })) as APIMessage[];
        action.messageIds = messages
          .filter((m) => Date.now() - new Date(m.timestamp).getTime() < 14 * 86400000)
          .map((m) => m.id);
      }
      if (action.action === 'lock' && action.previousSend === undefined) {
        const o =
          'permission_overwrites' in channel
            ? channel.permission_overwrites?.find((o) => o.id === a.guildId)
            : undefined;
        action.previousSend = o
          ? BigInt(o.allow) & P.SendMessages
            ? true
            : BigInt(o.deny) & P.SendMessages
              ? false
              : null
          : null;
      }
      if (action.action === 'unlock') {
        const cases = await this.db.domainRecord.findMany({
          where: { guildId: a.guildId, kind: 'moderation_case', status: 'APPLIED' },
          orderBy: { createdAt: 'desc' },
          take: 1000,
        });
        const previous = cases
          .map((x) => x.data as unknown as ModerationAction)
          .find((x) => x.channelId === action.channelId && x.action === 'lock');
        requireThat(previous, 'NO_LOCK', 'Não há bloqueio registrado por este bot.');
        action.previousSend = previous.previousSend ?? null;
      }
    }
    if (action.action === 'timeout') requireThat(action.until, 'INVALID', 'Informe a duração.');
    if (action.action === 'slowmode')
      requireThat(action.seconds !== undefined, 'INVALID', 'Informe os segundos.');
    return action;
  }
  async perform(guildId: string, action: ModerationAction) {
    const actor = await this.actor(guildId, action.actorId);
    await this.prepare(actor, { ...action });
    const opts = { reason: action.reason };
    if (action.action === 'ban')
      await this.rest.put(Routes.guildBan(guildId, action.userId!), {
        ...opts,
        body: { delete_message_seconds: 0 },
      });
    if (action.action === 'unban')
      await this.rest.delete(Routes.guildBan(guildId, action.userId!), opts).catch((e) => {
        if (e.status !== 404) throw e;
      });
    if (action.action === 'kick')
      await this.rest.delete(Routes.guildMember(guildId, action.userId!), opts).catch((e) => {
        if (e.status !== 404) throw e;
      });
    if (action.action === 'timeout')
      await this.rest.patch(Routes.guildMember(guildId, action.userId!), {
        ...opts,
        body: { communication_disabled_until: action.until },
      });
    if (action.action === 'clear')
      for (const id of action.messageIds ?? [])
        await this.rest.delete(Routes.channelMessage(action.channelId!, id)).catch((e) => {
          if (e.status !== 404) throw e;
        });
    if (action.action === 'slowmode')
      await this.rest.patch(Routes.channel(action.channelId!), {
        ...opts,
        body: { rate_limit_per_user: action.seconds },
      });
    if (action.action === 'lock' || action.action === 'unlock') {
      const channel = (await this.rest.get(Routes.channel(action.channelId!))) as APIChannel;
      const o =
        'permission_overwrites' in channel
          ? channel.permission_overwrites?.find((x) => x.id === guildId)
          : undefined;
      let allow = BigInt(o?.allow ?? '0') & ~P.SendMessages,
        deny = BigInt(o?.deny ?? '0') & ~P.SendMessages;
      if (action.action === 'lock' || action.previousSend === false) deny |= P.SendMessages;
      else if (action.previousSend === true) allow |= P.SendMessages;
      await this.rest.put(Routes.channelPermission(action.channelId!, guildId), {
        ...opts,
        body: { type: 0, allow: allow.toString(), deny: deny.toString() },
      });
    }
  }
  private async ticketOverwrites(guildId: string, ticket: Ticket, closed = false) {
    return [
      { id: guildId, type: 0, deny: P.ViewChannel.toString(), allow: '0' },
      ...ticket.staffRoleIds.map((id) => ({
        id,
        type: 0,
        allow: (P.ViewChannel | P.SendMessages | P.ReadMessageHistory).toString(),
        deny: '0',
      })),
      ...(!closed
        ? [ticket.author, ...ticket.participants].map((id) => ({
            id,
            type: 1,
            allow: (P.ViewChannel | P.SendMessages | P.ReadMessageHistory).toString(),
            deny: '0',
          }))
        : []),
      {
        id: await this.self(),
        type: 1,
        allow: (P.ViewChannel | P.SendMessages | P.ReadMessageHistory | P.ManageChannels).toString(),
        deny: '0',
      },
    ];
  }
  async create(guildId: string, id: string, ticket: Ticket) {
    const channels = (await this.rest.get(Routes.guildChannels(guildId))) as APIChannel[];
    const existing = channels.find((c) => 'topic' in c && c.topic === `dev-ticket:${id}`);
    if (existing) {
      await this.rest.patch(Routes.channel(existing.id), {
        body: { permission_overwrites: await this.ticketOverwrites(guildId, ticket) },
      });
      return existing.id;
    }
    const channel = (await this.rest.post(Routes.guildChannels(guildId), {
      body: {
        name: `ticket-${id.slice(0, 8)}`,
        type: ChannelType.GuildText,
        parent_id: ticket.categoryId,
        topic: `dev-ticket:${id}`,
        permission_overwrites: await this.ticketOverwrites(guildId, ticket),
      },
    })) as APIChannel;
    return channel.id;
  }
  async sync(guildId: string, ticket: Ticket) {
    if (ticket.channelId)
      await this.rest.patch(Routes.channel(ticket.channelId), {
        body: { permission_overwrites: await this.ticketOverwrites(guildId, ticket) },
      });
  }
  async close(guildId: string, ticket: Ticket) {
    if (ticket.channelId)
      await this.rest.patch(Routes.channel(ticket.channelId), {
        body: { permission_overwrites: await this.ticketOverwrites(guildId, ticket, true) },
      });
  }
  async transcript(_guildId: string, channelId: string) {
    const messages: APIMessage[] = [];
    let before: string | undefined;
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({ limit: '100', ...(before ? { before } : {}) });
      const batch = (await this.rest.get(Routes.channelMessages(channelId), { query })) as APIMessage[];
      messages.push(...batch);
      if (batch.length < 100) break;
      before = batch.at(-1)!.id;
    }
    return JSON.stringify(
      {
        channelId,
        limit: 1000,
        possiblyTruncated: messages.length === 1000,
        messages: messages.reverse().map((m) => ({
          id: m.id,
          authorId: m.author.id,
          at: m.timestamp,
          content: m.content,
          attachments: m.attachments.map((a) => ({ name: a.filename, url: a.url })),
        })),
      },
      null,
      2,
    );
  }
}
