import { Events, AuditLogEvent, PermissionFlagsBits, type Client, type Guild } from 'discord.js';
import { ServerLogs, type CommunityRouter, type ServerLogEvent } from '@dev/core';

export function bindServerLogs(client: Client, router: CommunityRouter) {
  const logs = new ServerLogs(router.kernel);
  // Cache only settings for a few seconds; revocation is always checked again before web reads.
  const cache = new Map<string, { expires: number; value: Awaited<ReturnType<ServerLogs['settings']>> }>();
  async function settings(guildId: string) {
    const old = cache.get(guildId);
    if (old && old.expires > Date.now()) return old.value;
    const value = await logs.settings(guildId);
    cache.set(guildId, { expires: Date.now() + 5000, value });
    return value;
  }
  const native = async (guild: Guild) =>
    (await settings(guild.id)).discordAudit &&
    Boolean(guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog));
  async function record(guildId: string, event: ServerLogEvent, bot = false, key?: string) {
    const cfg = await settings(guildId);
    if (!cfg.enabled || (bot && !cfg.logBots)) return;
    await logs.capture(guildId, event, key);
  }
  const guard = (run: () => Promise<unknown>) =>
    void run().catch(() => console.warn('server_log_capture_failed'));
  const change = (field: string, before: unknown, after: unknown) => ({
    field,
    before: String(before ?? '—').slice(0, 350),
    after: String(after ?? '—').slice(0, 350),
  });
  client.on(Events.GuildMemberAdd, (m) =>
    guard(() =>
      record(
        m.guild.id,
        {
          category: 'members',
          event: 'member.join',
          title: 'Membro entrou',
          targetId: m.id,
          targetName: m.user.tag,
          source: 'discord',
          level: 'info',
          changes: [
            change('Conta criada', null, m.user.createdAt.toISOString()),
            change('Entrou em', null, m.joinedAt?.toISOString()),
          ],
        },
        m.user.bot,
      ),
    ),
  );
  client.on(Events.GuildMemberRemove, (m) =>
    guard(() =>
      record(
        m.guild.id,
        {
          category: 'members',
          event: 'member.leave',
          title: 'Membro saiu',
          targetId: m.id,
          targetName: m.user.tag,
          source: 'discord',
          level: 'info',
          changes: [],
          note: 'Saída observada. Expulsão ou banimento só são atribuídos quando a auditoria do Discord fornece o responsável.',
        },
        m.user.bot,
      ),
    ),
  );
  client.on(Events.GuildMemberUpdate, (a, b) =>
    guard(async () => {
      if (await native(b.guild)) return;
      const changes = [];
      if (a.nickname !== b.nickname) changes.push(change('Apelido', a.nickname, b.nickname));
      if (!(await native(b.guild))) {
        const old = [...a.roles.cache.keys()].sort().join(', '),
          next = [...b.roles.cache.keys()].sort().join(', ');
        if (old !== next) changes.push(change('Cargos', old, next));
        if (a.communicationDisabledUntilTimestamp !== b.communicationDisabledUntilTimestamp)
          changes.push(
            change(
              'Timeout',
              a.communicationDisabledUntil?.toISOString(),
              b.communicationDisabledUntil?.toISOString(),
            ),
          );
      }
      if (changes.length)
        await record(
          b.guild.id,
          {
            category: 'members',
            event: 'member.update',
            title: 'Membro atualizado',
            targetId: b.id,
            targetName: b.user.tag,
            source: 'discord',
            level: 'info',
            changes,
          },
          b.user.bot,
        );
    }),
  );
  client.on(Events.VoiceStateUpdate, (a, b) =>
    guard(async () => {
      const changes = [];
      if (a.channelId !== b.channelId) changes.push(change('Canal de voz', a.channelId, b.channelId));
      for (const prop of [
        'selfMute',
        'selfDeaf',
        'serverMute',
        'serverDeaf',
        'streaming',
        'selfVideo',
      ] as const)
        if (a[prop] !== b[prop]) changes.push(change(prop, a[prop], b[prop]));
      if (changes.length)
        await record(
          b.guild.id,
          {
            category: 'voice',
            event: 'voice.update',
            title: !a.channelId
              ? 'Entrou na call'
              : !b.channelId
                ? 'Saiu da call'
                : 'Estado da call atualizado',
            targetId: b.id,
            targetName: b.member?.user.tag,
            channelId: b.channelId ?? a.channelId ?? undefined,
            source: 'discord',
            level: 'info',
            changes,
          },
          b.member?.user.bot,
        );
    }),
  );
  client.on(Events.MessageUpdate, (a, b) =>
    guard(async () => {
      if (!b.guildId || b.author?.id === client.user?.id) return;
      if (!a.partial && !b.partial && a.content === b.content && a.attachments.size === b.attachments.size)
        return;
      await record(
        b.guildId,
        {
          category: 'messages',
          event: 'message.edit',
          title: 'Mensagem editada',
          actorId: b.author?.id,
          targetId: b.id,
          channelId: b.channelId,
          source: 'discord',
          level: 'info',
          changes: [
            change(
              'Caracteres',
              a.partial ? 'Não disponível no cache' : a.content.length,
              b.partial ? 'Não disponível' : b.content.length,
            ),
            change('Anexos', a.attachments.size, b.attachments.size),
          ],
          note: 'O conteúdo da mensagem não é armazenado nos logs.',
        },
        b.author?.bot,
      );
    }),
  );
  client.on(Events.MessageDelete, (m) =>
    guard(async () => {
      if (!m.guildId || m.author?.id === client.user?.id) return;
      await record(
        m.guildId,
        {
          category: 'messages',
          event: 'message.delete',
          title: 'Mensagem excluída',
          targetId: m.id,
          targetName: m.author?.tag,
          channelId: m.channelId,
          source: 'discord',
          level: 'warning',
          changes: [change('Anexos', m.attachments.size, 0)],
          note: `Autor da mensagem: ${m.author?.id ?? 'não disponível no cache'}. Quem excluiu não é informado neste evento. Conteúdo não armazenado.`,
        },
        m.author?.bot,
      );
    }),
  );
  client.on(Events.MessageBulkDelete, (messages, channel) =>
    guard(() =>
      record(channel.guild.id, {
        category: 'messages',
        event: 'message.bulk_delete',
        title: 'Mensagens excluídas em lote',
        channelId: channel.id,
        source: 'discord',
        level: 'warning',
        changes: [change('Mensagens', messages.size, 0)],
      }),
    ),
  );
  client.on(Events.InteractionCreate, (i) => {
    if (i.isChatInputCommand() && i.guildId)
      guard(() =>
        record(i.guildId!, {
          category: 'commands',
          event: 'command.invoked',
          title: `Comando /${i.commandName} acionado`,
          actorId: i.user.id,
          actorName: i.user.tag,
          channelId: i.channelId ?? undefined,
          source: 'bot',
          level: 'info',
          changes: [],
          note: 'Acionamento registrado; não representa confirmação de conclusão. Os argumentos não são registrados.',
        }),
      );
  });
  for (const [create, update, remove, category, label] of [
    [Events.GuildRoleCreate, Events.GuildRoleUpdate, Events.GuildRoleDelete, 'roles', 'Cargo'],
    [Events.ChannelCreate, Events.ChannelUpdate, Events.ChannelDelete, 'channels', 'Canal'],
  ] as const) {
    // Event tuples have different Discord.js overloads; each callback is deliberately narrowed to its shared metadata shape.
    type Item = {
      id: string;
      name?: string | null;
      guild?: Guild;
      permissions?: { bitfield: bigint };
      position?: number;
      type?: number;
    };
    const emit = async (a: Item | undefined, b: Item | undefined, verb: string) => {
      const item = b ?? a;
      if (!item?.guild || (await native(item.guild))) return;
      const changes = [
        change('Nome', a?.name, b?.name),
        change('Tipo / posição', a?.type ?? a?.position, b?.type ?? b?.position),
        change('Permissões', a?.permissions?.bitfield, b?.permissions?.bitfield),
      ];
      await record(item.guild.id, {
        category,
        event: `${category}.${verb}`,
        title: `${label} ${verb === 'create' ? 'criado' : verb === 'delete' ? 'excluído' : 'atualizado'}`,
        targetId: item.id,
        targetName: item.name ?? undefined,
        source: 'discord',
        level: verb === 'delete' ? 'warning' : 'info',
        changes,
      });
    };
    client.on(create, (item) => guard(() => emit(undefined, item as Item, 'create')));
    client.on(update, (a, b) => guard(() => emit(a as Item, b as Item, 'update')));
    client.on(remove, (item) => guard(() => emit(item as Item, undefined, 'delete')));
  }
  client.on(Events.GuildUpdate, (a, b) =>
    guard(async () => {
      if (await native(b)) return;
      const changes = [
        change('Nome', a.name, b.name),
        change('Nível de verificação', a.verificationLevel, b.verificationLevel),
      ].filter((c) => c.before !== c.after);
      if (changes.length)
        await record(b.id, {
          category: 'server',
          event: 'guild.update',
          title: 'Servidor atualizado',
          targetId: b.id,
          targetName: b.name,
          source: 'discord',
          level: 'info',
          changes,
        });
    }),
  );
  for (const [event, verb] of [
    [Events.GuildBanAdd, 'ban'],
    [Events.GuildBanRemove, 'unban'],
  ] as const)
    client.on(event, (b) =>
      guard(async () => {
        if (await native(b.guild)) return;
        await record(b.guild.id, {
          category: 'moderation',
          event: `member.${verb}`,
          title: verb === 'ban' ? 'Membro banido' : 'Banimento removido',
          targetId: b.user.id,
          targetName: b.user.tag,
          source: 'discord',
          level: 'danger',
          changes: [],
        });
      }),
    );
  const roleSummary = (items: unknown[]) =>
    items
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        const role = item as { id?: string; name?: string };
        return `${role.name ?? 'Cargo'} (${role.id ?? '—'})`;
      })
      .filter(Boolean)
      .join(', ');
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) =>
    guard(async () => {
      if (!(await native(guild)) || entry.executorId === client.user?.id) return;
      const action = entry.action;
      const category =
        action === AuditLogEvent.GuildUpdate
          ? 'server'
          : action >= 10 && action <= 15
            ? 'channels'
            : (action >= 30 && action <= 32) || action === AuditLogEvent.MemberRoleUpdate
              ? 'roles'
              : action === AuditLogEvent.MemberUpdate
                ? 'members'
                : action >= 20 && action <= 28
                  ? 'moderation'
                  : null;
      if (!category) return;
      const safe = new Set([
        'name',
        'nick',
        'color',
        'hoist',
        'mentionable',
        'permissions',
        'type',
        'position',
        'bitrate',
        'user_limit',
        'verification_level',
        'communication_disabled_until',
        '$add',
        '$remove',
        'allow',
        'deny',
      ]);
      const changes = entry.changes
        .filter((c) => safe.has(c.key))
        .slice(0, 15)
        .map((c) =>
          change(
            c.key,
            ['$add', '$remove'].includes(c.key) && Array.isArray(c.old)
              ? roleSummary(c.old)
              : typeof c.old === 'object'
                ? 'Lista / permissões alteradas'
                : c.old,
            ['$add', '$remove'].includes(c.key) && Array.isArray(c.new)
              ? roleSummary(c.new)
              : typeof c.new === 'object'
                ? 'Lista / permissões alteradas'
                : c.new,
          ),
        );
      await record(
        guild.id,
        {
          category,
          event: `audit.${AuditLogEvent[action] ?? action}`,
          title:
            (
              {
                [AuditLogEvent.GuildUpdate]: 'Servidor atualizado',
                [AuditLogEvent.ChannelCreate]: 'Canal criado',
                [AuditLogEvent.ChannelUpdate]: 'Canal atualizado',
                [AuditLogEvent.ChannelDelete]: 'Canal excluído',
                [AuditLogEvent.RoleCreate]: 'Cargo criado',
                [AuditLogEvent.RoleUpdate]: 'Cargo atualizado',
                [AuditLogEvent.RoleDelete]: 'Cargo excluído',
                [AuditLogEvent.MemberRoleUpdate]: 'Cargos de membro atualizados',
                [AuditLogEvent.MemberKick]: 'Membro expulso',
                [AuditLogEvent.MemberBanAdd]: 'Membro banido',
                [AuditLogEvent.MemberBanRemove]: 'Banimento removido',
                [AuditLogEvent.MemberUpdate]: 'Membro atualizado',
              } as Record<number, string>
            )[action] ?? `Auditoria Discord · ${AuditLogEvent[action] ?? action}`,
          actorId: entry.executorId ?? undefined,
          actorName: entry.executor?.tag ?? undefined,
          targetId: entry.targetId ?? undefined,
          targetName: entry.targetId
            ? (guild.roles.cache.get(entry.targetId)?.name ??
              guild.channels.cache.get(entry.targetId)?.name ??
              guild.members.cache.get(entry.targetId)?.user.tag)
            : undefined,
          ...(category === 'channels' && entry.targetId ? { channelId: entry.targetId } : {}),
          source: 'discord-audit',
          level: category === 'moderation' ? 'warning' : 'info',
          changes,
          note: 'Responsável informado pela auditoria nativa do Discord. Motivos e conteúdo sensível não são copiados.',
        },
        entry.executor?.bot,
        `discord:${entry.id}`,
      );
    }),
  );
}
