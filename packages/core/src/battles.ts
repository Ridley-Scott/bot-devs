import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, Context, managerOnly, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';

export const battleSchema = z
  .object({
    challengeId: z.uuid(),
    teams: z.tuple([z.array(snowflake).min(1).max(5), z.array(snowflake).min(1).max(5)]),
    minutes: z.number().int().min(1).max(180).default(30),
    season: z.string().min(1).max(50).default('geral'),
  })
  .strict()
  .refine(
    (x) => x.teams[0].length === x.teams[1].length && new Set(x.teams.flat()).size === x.teams.flat().length,
    'Equipes devem ter o mesmo tamanho, sem jogadores repetidos.',
  );
export type Battle = {
  challengeId: string;
  teams: [string[], string[]];
  accepted: string[];
  minutes: number;
  season: string;
  startsAt?: string;
  endsAt?: string;
  winner?: number | null;
  reason?: string;
  scores?: number[];
  tournamentId?: string;
};
type Tournament = {
  name: string;
  challengeId: string;
  challengeIds: string[];
  players: string[];
  capacity: number;
  round: number;
  matches: { battleId: string; round: number }[];
  season: string;
  champion?: string;
};
export class BattleService {
  constructor(readonly kernel: Kernel) {}
  async create(a: Actor, input: unknown) {
    const data = battleSchema.parse(input);
    requireThat(data.teams.flat().includes(a.userId), 'NOT_PARTICIPANT', 'Você precisa participar do duelo.');
    return this.kernel.run(a, async (ctx) => this.createIn(ctx, data));
  }
  private async createIn(ctx: Context, data: z.infer<typeof battleSchema>, tournamentId?: string) {
    const c = await ctx.tx.challenge.findUnique({
      where: { guildId_id: { guildId: ctx.actor.guildId, id: data.challengeId } },
    });
    requireThat(
      c?.status === 'OPEN' && c.closesAt.getTime() >= ctx.now.getTime() + data.minutes * 60000,
      'INVALID_CHALLENGE',
      'Use um desafio aberto com prazo suficiente.',
    );
    const completed = await ctx.tx.challengeSubmission.count({
      where: {
        guildId: ctx.actor.guildId,
        challengeId: data.challengeId,
        userId: { in: data.teams.flat() },
        status: { in: ['ACCEPTED', 'PENDING_REVIEW'] },
      },
    });
    requireThat(
      !completed,
      'CHALLENGE_USED',
      'Um participante já enviou uma solução válida ou pendente neste desafio. Escolha outro desafio.',
    );
    const active = await ctx.list<Battle>('battle', { status: { in: ['INVITED', 'ACTIVE'] } }, 10000);
    requireThat(
      !active.some((b) => b.data.teams.flat().some((u) => data.teams.flat().includes(u))),
      'BUSY',
      'Um participante já está em outra partida.',
    );
    const id = randomUUID();
    const battle: Battle = {
      ...data,
      accepted: tournamentId ? data.teams.flat() : [ctx.actor.userId],
      tournamentId,
    };
    await ctx.put('battle', id, battle, {
      status: 'INVITED',
      expiresAt: new Date(ctx.now.getTime() + 300000),
    });
    await ctx.emit('battle.created', { battleId: id }, `battle-created:${id}`);
    if (tournamentId) await this.start(ctx, id, battle);
    return { id, status: tournamentId ? 'ACTIVE' : 'INVITED' };
  }
  private async start(ctx: Context, id: string, b: Battle) {
    requireThat(
      b.teams.flat().every((u) => b.accepted.includes(u)),
      'MISSING_PLAYERS',
      'Todos os jogadores devem aceitar.',
    );
    const challenge = await ctx.tx.challenge.findUniqueOrThrow({
      where: { guildId_id: { guildId: ctx.actor.guildId, id: b.challengeId } },
    });
    requireThat(
      challenge.status === 'OPEN' && challenge.closesAt.getTime() >= ctx.now.getTime() + b.minutes * 60000,
      'INVALID_CHALLENGE',
      'O desafio não tem prazo suficiente para iniciar.',
    );
    b.startsAt = ctx.now.toISOString();
    b.endsAt = new Date(ctx.now.getTime() + b.minutes * 60000).toISOString();
    await ctx.put('battle', id, b, { status: 'ACTIVE', expiresAt: new Date(b.endsAt) });
    await ctx.emit('battle.started', { battleId: id, challengeId: b.challengeId }, `battle-started:${id}`);
  }
  async respond(a: Actor, id: string, action: 'aceitar' | 'recusar' | 'entrar' | 'sair') {
    return this.kernel.run(a, async (ctx) => {
      const row = await ctx.must<Battle>('battle', id),
        b = row.data;
      requireThat(
        b.teams.flat().includes(a.userId),
        'FORBIDDEN',
        'Você não está convidado para esta partida.',
      );
      requireThat(['INVITED', 'ACTIVE'].includes(row.status), 'FINISHED', 'Esta partida já terminou.');
      if (action === 'sair' && row.status === 'ACTIVE') {
        return this.finish(ctx, id, b, b.teams[0].includes(a.userId) ? 1 : 0, 'Abandono registrado.');
      }
      requireThat(
        row.status === 'INVITED' && row.expiresAt! > ctx.now,
        'INVITE_EXPIRED',
        'Convite expirado ou partida iniciada.',
      );
      if (action === 'recusar' || action === 'sair') {
        await ctx.put('battle', id, b, { status: 'DECLINED', expiresAt: null });
        return { status: 'DECLINED' };
      }
      b.accepted = [...new Set([...b.accepted, a.userId])];
      if (b.accepted.length === b.teams.flat().length) await this.start(ctx, id, b);
      else await ctx.put('battle', id, b);
      return { id, accepted: b.accepted };
    });
  }
  private async finish(ctx: Context, id: string, b: Battle, winner: number | null, reason: string) {
    b.winner = winner;
    b.reason = reason;
    await ctx.put('battle', id, b, { status: 'FINISHED', expiresAt: null });
    for (let team = 0; team < 2; team++)
      for (const userId of b.teams[team]) {
        const account = await ctx.account(userId);
        const delta = winner === null ? 0 : team === winner ? 16 : -Math.min(16, account.mmr);
        await ctx.credit(userId, 'mmr', delta, `battle:${id}:${userId}`, 'Resultado de duelo');
        const season = await ctx.get<{ wins: number; losses: number; draws: number }>(
          'season_rating',
          `${b.season}:${userId}`,
          false,
        );
        const record = season?.data ?? { wins: 0, losses: 0, draws: 0 };
        if (winner === null) record.draws++;
        else if (team === winner) record.wins++;
        else record.losses++;
        await ctx.put('season_rating', `${b.season}:${userId}`, record, {
          userId,
          score: record.wins * 3 + record.draws,
        });
        if (winner === team)
          await ctx.emit(
            'battle.finished',
            { battleId: id, userId, points: 50, season: b.season },
            `battle-winner:${id}:${userId}`,
          );
      }
    return { id, winner, reason };
  }
  async tick(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      for (const row of await ctx.list<Battle>(
        'battle',
        { status: { in: ['INVITED', 'ACTIVE'] }, expiresAt: { lte: ctx.now } },
        1000,
      )) {
        if (row.status === 'INVITED') {
          await ctx.put('battle', row.key, row.data, { status: 'EXPIRED', expiresAt: null });
          continue;
        }
        const b = row.data;
        const pending = await ctx.tx.challengeSubmission.count({
          where: {
            guildId: a.guildId,
            challengeId: b.challengeId,
            status: 'PENDING_REVIEW',
            userId: { in: b.teams.flat() },
            createdAt: { gte: new Date(b.startsAt!), lte: new Date(b.endsAt!) },
          },
        });
        if (pending) continue;
        const submissions = await ctx.tx.challengeSubmission.findMany({
          where: {
            guildId: a.guildId,
            challengeId: b.challengeId,
            status: 'ACCEPTED',
            userId: { in: b.teams.flat() },
            createdAt: { gte: new Date(b.startsAt!), lte: new Date(b.endsAt!) },
          },
          orderBy: { createdAt: 'asc' },
        });
        const scores = b.teams.map((team) =>
          submissions.filter((s) => team.includes(s.userId)).reduce((sum, s) => sum + s.points, 0),
        );
        b.scores = scores;
        let winner: number | null = scores[0] === scores[1] ? null : scores[0] > scores[1] ? 0 : 1;
        if (winner === null && submissions.length)
          winner = b.teams[0].includes(submissions[0].userId) ? 0 : 1;
        if (winner === null && b.tournamentId) winner = 0;
        await this.finish(
          ctx,
          row.key,
          b,
          winner,
          'Pontos; empate por primeira solução válida; sem solução: empate no duelo ou cabeça de chave no torneio.',
        );
      }
      for (const t of await ctx.list<Tournament>('tournament', { status: 'ACTIVE' }))
        await this.advance(ctx, t.key, t.data);
    });
  }
  async history(a: Actor) {
    return this.kernel.run(a, async (ctx) =>
      (await ctx.list<Battle>('battle', {}, 1000))
        .filter((b) => b.data.teams.flat().includes(a.userId))
        .slice(0, 25),
    );
  }
  async ranking(a: Actor, season?: string) {
    return this.kernel.run(a, async (ctx) =>
      season
        ? ctx.list('season_rating', { key: { startsWith: `${season}:` } }, 20)
        : ctx.tx.account.findMany({
            where: { guildId: a.guildId },
            select: { userId: true, mmr: true },
            orderBy: { mmr: 'desc' },
            take: 20,
          }),
    );
  }
  async tournament(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        id: z.string().optional(),
        name: z.string().min(3).max(80).optional(),
        challengeId: z.uuid().optional(),
        challengeIds: z.array(z.uuid()).min(1).max(5).optional(),
        capacity: z.number().int().min(2).max(32).optional(),
        battleId: z.string().optional(),
        winner: snowflake.optional(),
        reason: z.string().min(10).max(500).optional(),
        confirm: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'listar') return ctx.list<Tournament>('tournament', {}, 25);
      if (action === 'criar') {
        managerOnly(a);
        const challengeIds = d.challengeIds ?? (d.challengeId ? [d.challengeId] : []);
        requireThat(d.name && challengeIds.length, 'INVALID', 'Informe nome e desafios, um por rodada.');
        requireThat(
          new Set(challengeIds).size === challengeIds.length,
          'INVALID',
          'Use desafios distintos por rodada.',
        );
        const id = randomUUID();
        await ctx.put(
          'tournament',
          id,
          {
            name: d.name,
            challengeId: challengeIds[0],
            challengeIds,
            players: [],
            capacity: d.capacity ?? 16,
            round: 0,
            matches: [],
            season: 'geral',
          } satisfies Tournament,
          { status: 'REGISTRATION' },
        );
        return { id };
      }
      const row = await ctx.must<Tournament>('tournament', d.id ?? ''),
        t = row.data;
      if (action === 'chaveamento') return row;
      if (action === 'inscrever') {
        requireThat(
          row.status === 'REGISTRATION' && t.players.length < t.capacity,
          'CLOSED',
          'Inscrições encerradas.',
        );
        t.players = [...new Set([...t.players, a.userId])];
        await ctx.put('tournament', row.key, t);
        return t;
      }
      managerOnly(a);
      confirm(d.confirm);
      if (action === 'cancelar') {
        for (const m of t.matches) {
          const b = await ctx.must<Battle>('battle', m.battleId);
          if (['INVITED', 'ACTIVE'].includes(b.status))
            await ctx.put('battle', b.key, b.data, { status: 'CANCELLED', expiresAt: null });
        }
        return ctx.put('tournament', row.key, t, { status: 'CANCELLED' });
      }
      if (action === 'iniciar') {
        requireThat(
          row.status === 'REGISTRATION' && t.players.length >= 2,
          'INVALID_STATE',
          'São necessários pelo menos dois inscritos.',
        );
        requireThat(
          t.challengeIds.length >= Math.ceil(Math.log2(t.players.length)),
          'ROUND_CHALLENGES',
          'Configure um desafio distinto para cada rodada.',
        );
        return this.nextRound(ctx, row.key, t, t.players);
      }
      if (action === 'resultado') {
        requireThat(
          row.status === 'ACTIVE' && d.battleId && d.winner && d.reason,
          'INVALID',
          'Informe partida, vencedor e justificativa.',
        );
        requireThat(
          t.matches.some((m) => m.battleId === d.battleId),
          'NOT_FOUND',
          'Partida não pertence ao torneio.',
        );
        const b = await ctx.must<Battle>('battle', d.battleId);
        requireThat(b.status === 'ACTIVE', 'IMMUTABLE', 'Resultado final é imutável.');
        const winner = b.data.teams.findIndex((team) => team.includes(d.winner!));
        requireThat(winner >= 0, 'INVALID', 'Vencedor não participou.');
        await this.finish(ctx, b.key, b.data, winner, d.reason);
        await this.advance(ctx, row.key, t);
        return { status: 'RECORDED' };
      }
      throw Error('unknown_tournament_action');
    });
  }
  private async nextRound(ctx: Context, id: string, t: Tournament, players: string[]) {
    if (players.length === 1) {
      t.champion = players[0];
      await ctx.put('tournament', id, t, { status: 'CLOSED' });
      await ctx.emit(
        'tournament.closed',
        { tournamentId: id, userId: players[0], points: 100 },
        `tournament:${id}`,
      );
      return { champion: players[0] };
    }
    t.round++;
    t.challengeId = t.challengeIds[t.round - 1];
    const pending = [...players];
    if (pending.length % 2) {
      const bye = pending.pop()!;
      const bid = randomUUID();
      await ctx.put(
        'battle',
        bid,
        {
          challengeId: t.challengeId,
          teams: [[bye], []],
          accepted: [bye],
          minutes: 1,
          season: t.season,
          winner: 0,
          tournamentId: id,
        } satisfies Battle,
        { status: 'FINISHED' },
      );
      t.matches.push({ battleId: bid, round: t.round });
    }
    while (pending.length) {
      const p = pending.splice(0, 2);
      const b = await this.createIn(
        ctx,
        { challengeId: t.challengeId, teams: [[p[0]], [p[1]]], minutes: 10, season: t.season },
        id,
      );
      t.matches.push({ battleId: b.id, round: t.round });
    }
    await ctx.put('tournament', id, t, { status: 'ACTIVE' });
    return t;
  }
  private async advance(ctx: Context, id: string, t: Tournament) {
    const matches = await Promise.all(
      t.matches.filter((m) => m.round === t.round).map((m) => ctx.must<Battle>('battle', m.battleId)),
    );
    if (matches.some((m) => m.status !== 'FINISHED')) return;
    const winners = matches.map((m) => m.data.teams[m.data.winner ?? 0][0]);
    return this.nextRound(ctx, id, t, winners);
  }
}
