import { createHash, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import {
  ChallengeService,
  requireThat,
  configSchema,
  admin,
  type Actor,
  type CommunityRouter,
} from '@dev/core';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const equal = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export interface DashboardAuthority {
  actor(guildId: string, userId: string): Promise<Actor>;
  dashboardGuilds?(): Promise<{ id: string; name: string }[]>;
  dashboardGuild?(guildId: string): Promise<{ name: string; memberCount: number | null }>;
  dashboardChannels?(guildId: string): Promise<{ id: string; name: string | null }[]>;
}
export const moduleKinds: Record<string, string[]> = {
  battles: ['battle', 'tournament'],
  levels: ['custom_role', 'season_rating'],
  squads: ['squad'],
  economy: ['shop_item', 'purchase'],
  achievements: ['achievement'],
  reputation: ['reputation_vote'],
  events: ['event'],
  questions: ['question'],
  ai: ['ai_request'],
  moderation: ['moderation_case', 'automod_incident'],
  tickets: ['ticket'],
};
export async function registerDashboard(
  app: FastifyInstance,
  db: PrismaClient,
  authority: DashboardAuthority,
  router?: CommunityRouter,
) {
  await app.register(cookie);
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  const origin = new URL(process.env.PUBLIC_URL ?? 'http://localhost:3000').origin;
  const cookies = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://discord.com",
    );
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    return payload;
  });
  async function session(req: FastifyRequest) {
    const token = req.cookies.session;
    requireThat(token && token.length <= 100, 'UNAUTHENTICATED', 'Entre com sua conta Discord.');
    const row = await db.oAuthSession.findUnique({ where: { id: hash(token) } });
    requireThat(
      row && row.userId !== 'oauth-state' && row.expiresAt > new Date(),
      'UNAUTHENTICATED',
      'Sessão expirada. Entre novamente.',
    );
    return row;
  }
  async function actor(
    req: FastifyRequest,
    mutation = false,
    scope?: 'communicationsRoleIds' | 'roleManagerRoleIds',
  ) {
    const s = await session(req),
      guildId = z.object({ guildId: z.string().regex(/^\d{17,20}$/) }).parse(req.params).guildId;
    const a = await authority.actor(guildId, s.userId);
    if (scope && router) await router.administration.allowed(a, scope);
    else requireThat(a.manager || a.admin, 'FORBIDDEN', 'Você não administra este servidor.');
    if (mutation) {
      requireThat(req.headers.origin === origin, 'CSRF', 'Origem inválida.');
      const token = req.headers['x-csrf-token'];
      requireThat(
        typeof token === 'string' && equal(token, s.csrf),
        'CSRF',
        'Confirmação de sessão inválida.',
      );
    }
    return a;
  }
  for (const [route, file, type] of [
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/dashboard.js', 'dashboard.js', 'text/javascript; charset=utf-8'],
    ['/styles.css', 'styles.css', 'text/css; charset=utf-8'],
  ] as const)
    app.get(route, async (_req, reply) =>
      reply.type(type).send(await readFile(new URL(`../../dashboard/${file}`, import.meta.url), 'utf8')),
    );
  app.get('/api/bootstrap', async (req) => {
    if (!req.cookies.session)
      return {
        authenticated: false,
        oauthConfigured: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
        modules: 12,
      };
    const s = await session(req);
    return { authenticated: true, userId: s.userId, csrf: s.csrf, modules: 12 };
  });
  app.post('/auth/discord', async (req, reply) => {
    requireThat(req.headers.origin === origin, 'CSRF', 'Origem inválida.');
    const clientId = process.env.DISCORD_CLIENT_ID;
    requireThat(
      clientId && process.env.DISCORD_CLIENT_SECRET,
      'NOT_CONFIGURED',
      'Configure DISCORD_CLIENT_ID e DISCORD_CLIENT_SECRET no .env.',
    );
    const state = random();
    await db.oAuthSession.create({
      data: {
        id: hash(state),
        userId: 'oauth-state',
        csrf: random(),
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    reply.setCookie('oauth_state', state, { ...cookies, maxAge: 600 });
    return {
      url: `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: `${origin}/auth/callback`, response_type: 'code', scope: 'identify', state })}`,
    };
  });
  app.get('/auth/callback', async (req, reply) => {
    const query = z.object({ state: z.string().max(100), code: z.string().max(200) }).parse(req.query);
    requireThat(
      req.cookies.oauth_state && equal(req.cookies.oauth_state, query.state),
      'CSRF',
      'Estado OAuth inválido.',
    );
    const removed = await db.oAuthSession.deleteMany({
      where: { id: hash(query.state), userId: 'oauth-state', expiresAt: { gt: new Date() } },
    });
    requireThat(removed.count === 1, 'CSRF', 'Estado OAuth expirado ou já utilizado.');
    reply.clearCookie('oauth_state', cookies);
    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID!,
        client_secret: process.env.DISCORD_CLIENT_SECRET!,
        grant_type: 'authorization_code',
        code: query.code,
        redirect_uri: `${origin}/auth/callback`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    requireThat(tokenResponse.ok, 'AUTH_FAILED', 'Falha ao autenticar com Discord.');
    const token = z
      .object({ access_token: z.string() })
      .passthrough()
      .parse(await tokenResponse.json());
    const userResponse = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    requireThat(userResponse.ok, 'AUTH_FAILED', 'Não foi possível identificar o usuário.');
    const user = z
      .object({ id: z.string() })
      .passthrough()
      .parse(await userResponse.json());
    const secret = random();
    await db.oAuthSession.create({
      data: {
        id: hash(secret),
        userId: user.id,
        csrf: random(),
        expiresAt: new Date(Date.now() + 8 * 3600000),
      },
    });
    reply.setCookie('session', secret, { ...cookies, maxAge: 8 * 3600 });
    return reply.redirect('/');
  });
  app.post('/auth/logout', async (req, reply) => {
    const s = await session(req);
    requireThat(
      req.headers.origin === origin &&
        typeof req.headers['x-csrf-token'] === 'string' &&
        equal(req.headers['x-csrf-token'], s.csrf),
      'CSRF',
      'Sessão inválida.',
    );
    await db.oAuthSession.delete({ where: { id: s.id } });
    reply.clearCookie('session', cookies);
    return { ok: true };
  });
  app.get('/api/guilds', async (req) => {
    const s = await session(req);
    const stored = await db.guild.findMany({ select: { id: true } });
    const configured = new Set(stored.map((g) => g.id));
    const guilds = authority.dashboardGuilds
      ? await authority.dashboardGuilds()
      : stored.map((g) => ({ ...g, name: `Servidor ${g.id.slice(-6)}` }));
    const visible = [];
    for (const guild of guilds) {
      try {
        const a = await authority.actor(guild.id, s.userId);
        const staff = await db.domainRecord.findUnique({
          where: { guildId_kind_key: { guildId: guild.id, kind: 'settings', key: 'staff' } },
        });
        const scopes = Object.values(staff?.data ?? {}).flat() as string[];
        if (a.manager || a.admin || a.roles.some((r) => scopes.includes(r)))
          visible.push({
            id: guild.id,
            name: guild.name,
            admin: Boolean(a.admin),
            configured: configured.has(guild.id),
          });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 403 || status === 404) continue;
        throw error;
      }
    }
    return visible;
  });
  app.get('/api/guilds/:guildId/settings', async (req) => {
    const a = await actor(req);
    const guild = await db.guild.findUnique({ where: { id: a.guildId } });
    const modules = await db.domainRecord.findMany({
      where: { guildId: a.guildId, kind: 'settings' },
      select: { key: true, data: true },
    });
    return {
      base: guild?.config ?? { channelId: '', timezone: 'America/Sao_Paulo', dailyTime: '09:00' },
      modules,
      configured: Boolean(guild),
      channels: (await authority.dashboardChannels?.(a.guildId)) ?? [],
    };
  });
  app.patch('/api/guilds/:guildId/settings', async (req) => {
    const a = await actor(req, true);
    admin(a);
    const input = z
      .object({ module: z.string().default('base'), settings: z.unknown(), confirm: z.literal(true) })
      .strict()
      .parse(req.body);
    let result: unknown;
    if (input.module === 'base') {
      const config = configSchema.parse(input.settings);
      if (router) await router.discord.assertChannel(a, config.channelId, 0);
      result = await new ChallengeService(db).configure(a, config, true);
    } else {
      requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
      const groups: Record<string, string> = {
        levels: 'level',
        questions: 'duvida',
        ai: 'ia',
        moderation: 'mod',
        tickets: 'ticket',
        reputation: 'rep',
      };
      requireThat(groups[input.module], 'INVALID_MODULE', 'Módulo inválido.');
      const settings = z.record(z.string(), z.unknown()).parse(input.settings);
      result = await router.execute(
        a,
        groups[input.module],
        'configurar',
        input.module === 'reputation' ? { settings, confirm: true } : { ...settings, confirm: true },
        randomUUID(),
      );
    }
    return { ok: true, settings: result };
  });
  app.get('/api/guilds/:guildId/analytics', async (req) => {
    const a = await actor(req);
    const guildId = a.guildId;
    const now = new Date();
    const firstDay = new Date(now);
    firstDay.setUTCHours(0, 0, 0, 0);
    firstDay.setUTCDate(firstDay.getUTCDate() - 6);
    const [members, challenges, activeChallenges, balance, dayCounts, discord] = await Promise.all([
      db.account.count({ where: { guildId } }),
      db.challenge.count({ where: { guildId } }),
      db.challenge.count({ where: { guildId, status: 'OPEN' } }),
      db.account.aggregate({ where: { guildId }, _sum: { coins: true } }),
      db.$queryRaw<
        { day: string; count: number }[]
      >`SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day, count(*)::int AS count FROM challenge_submissions WHERE guild_id=${guildId} AND created_at>=${firstDay} GROUP BY day`,
      authority.dashboardGuild?.(guildId),
    ]);
    return {
      members,
      serverMembers: discord?.memberCount ?? null,
      challenges,
      activeChallenges,
      totalCoins: balance._sum.coins ?? 0,
      activity: Array.from({ length: 7 }, (_, i) => {
        const day = new Date(firstDay.getTime() + i * 86400000).toISOString().slice(0, 10);
        return { day, count: dayCounts.find((d) => d.day === day)?.count ?? 0 };
      }),
      updatedAt: now.toISOString(),
    };
  });
  app.get('/api/guilds/:guildId/audit-logs', async (req) => {
    const a = await actor(req);
    admin(a);
    return db.auditLog.findMany({
      where: { guildId: a.guildId },
      select: { id: true, actorId: true, action: true, targetId: true, result: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });
  app.get('/api/guilds/:guildId/challenges', async (req) => {
    const a = await actor(req);
    return db.challenge.findMany({
      where: { guildId: a.guildId },
      select: {
        id: true,
        title: true,
        language: true,
        difficulty: true,
        period: true,
        mode: true,
        status: true,
        reward: true,
        closesAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });
  app.post('/api/guilds/:guildId/challenges', async (req) => {
    const a = await actor(req, true);
    return new ChallengeService(db).create(a, req.body);
  });
  app.get('/api/guilds/:guildId/members', async (req) => {
    const a = await actor(req);
    return db.account.findMany({
      where: { guildId: a.guildId },
      select: { userId: true, xp: true, coins: true, mmr: true },
      orderBy: { xp: 'desc' },
      take: 100,
    });
  });
  app.get('/api/guilds/:guildId/modules/:module', async (req) => {
    const a = await actor(req);
    const module = z.object({ module: z.string() }).parse(req.params).module;
    const kinds = moduleKinds[module];
    requireThat(kinds, 'NOT_FOUND', 'Módulo inexistente.');
    if (['moderation', 'ai'].includes(module)) admin(a);
    const rows = await db.domainRecord.findMany({
      where: { guildId: a.guildId, kind: { in: kinds } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows
      .filter((row) => {
        if (row.kind === 'ticket') {
          const t = row.data as { staffRoleIds: string[] };
          return a.admin || a.roles.some((r) => t.staffRoleIds.includes(r));
        }
        return true;
      })
      .map((row) => {
        const data = row.data as Record<string, unknown>;
        return {
          id: row.key,
          type: row.kind,
          name:
            data.name ??
            data.title ??
            (row.kind === 'ticket' ? 'Ticket privado' : undefined) ??
            row.userId ??
            row.key,
          status: row.status,
          score: row.score,
          createdAt: row.createdAt,
        };
      });
  });
  app.post('/api/guilds/:guildId/actions', async (req) => {
    const a = await actor(req, true);
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    const d = z
      .object({ group: z.string(), action: z.string(), data: z.record(z.string(), z.unknown()) })
      .strict()
      .parse(req.body);
    const requestId = z.string().min(10).max(100).parse(req.headers['idempotency-key']);
    return router.execute(a, d.group, d.action, d.data, requestId);
  });
  app.post('/api/guilds/:guildId/messages', { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const a = await actor(req, true, 'communicationsRoleIds');
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    const key = z.string().min(10).max(100).parse(req.headers['idempotency-key']);
    return router.administration.send(a, req.body, key);
  });
  app.patch('/api/guilds/:guildId/bot-profile', { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const a = await actor(req, true);
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    return router.administration.profile(a, req.body);
  });
  app.get('/api/guilds/:guildId/staff', async (req) => {
    const a = await actor(req);
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    return router.administration.staff(a);
  });
  app.get('/api/guilds/:guildId/staff-members', async (req) => {
    const a = await actor(req);
    admin(a);
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    const query = z.object({ after: z.string().optional() }).parse(req.query);
    return router.administration.members(a, query.after);
  });
  app.put('/api/guilds/:guildId/staff', async (req) => {
    const a = await actor(req, true);
    admin(a);
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    const data = z
      .object({ settings: z.unknown(), confirm: z.literal(true) })
      .strict()
      .parse(req.body);
    return router.administration.staff(a, data.settings);
  });
  app.get('/api/guilds/:guildId/roles', async (req) => {
    const a = await actor(req, false, 'roleManagerRoleIds');
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    return router.administration.roles(a, 'listar', {});
  });
  app.post('/api/guilds/:guildId/roles', async (req) => {
    const a = await actor(req, true, 'roleManagerRoleIds');
    requireThat(router, 'UNAVAILABLE', 'Serviço indisponível.');
    const data = z
      .object({ action: z.enum(['criar', 'editar', 'excluir', 'adicionar', 'remover']), data: z.unknown() })
      .strict()
      .parse(req.body);
    return router.administration.roles(a, data.action, data.data);
  });
}
