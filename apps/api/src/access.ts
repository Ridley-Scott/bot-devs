import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requireThat, type Actor } from '@dev/core';

export interface DashboardAuthority {
  actor(guildId: string, userId: string): Promise<Actor>;
  dashboardGuilds?(): Promise<{ id: string; name: string }[]>;
  dashboardGuild?(guildId: string): Promise<{ name: string; memberCount: number | null }>;
  dashboardChannels?(guildId: string): Promise<{ id: string; name: string | null; type?: number }[]>;
  dashboardRoles?(guildId: string): Promise<{ id: string; name: string }[]>;
}
export const panelAccessSchema = z
  .object({ roleIds: z.array(z.string().regex(/^\d{17,20}$/)).max(20) })
  .strict();

export class PanelAccess {
  constructor(
    readonly db: PrismaClient,
    readonly authority: DashboardAuthority,
  ) {}
  owner(a: Actor) {
    const owners = (process.env.BOT_OWNER_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    return owners.length ? owners.includes(a.userId) : Boolean(a.owner);
  }
  async settings(guildId: string) {
    const row = await this.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId, kind: 'settings', key: 'dashboard_access' } },
    });
    return panelAccessSchema.parse(row?.data ?? { roleIds: [] });
  }
  async allowed(a: Actor) {
    if (this.owner(a)) return true;
    const settings = await this.settings(a.guildId);
    return a.roles.some((role) => settings.roleIds.includes(role));
  }
  async actor(guildId: string, userId: string) {
    // Always query the Discord member and current roles; never trust browser-supplied roles.
    const a = await this.authority.actor(guildId, userId).catch((error: { status?: number }) => {
      requireThat(
        error.status !== 403 && error.status !== 404,
        'PANEL_FORBIDDEN',
        'Seu acesso a este servidor foi removido.',
      );
      throw error;
    });
    requireThat(
      await this.allowed(a),
      'PANEL_FORBIDDEN',
      'Acesso negado. Você não possui um cargo autorizado para este painel.',
    );
    return this.owner(a) ? { ...a, admin: true, manager: true } : a;
  }
  async guilds(userId: string) {
    const stored = await this.db.guild.findMany({ select: { id: true } });
    const configured = new Set(stored.map((guild) => guild.id));
    const guilds = this.authority.dashboardGuilds
      ? await this.authority.dashboardGuilds()
      : stored.map((guild) => ({ ...guild, name: `Servidor ${guild.id.slice(-6)}` }));
    const visible = [];
    for (const guild of guilds) {
      try {
        const a = await this.authority.actor(guild.id, userId);
        if (await this.allowed(a))
          visible.push({
            ...guild,
            admin: Boolean(a.admin || this.owner(a)),
            owner: this.owner(a),
            configured: configured.has(guild.id),
          });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status !== 403 && status !== 404) throw error;
      }
    }
    return visible;
  }
}
