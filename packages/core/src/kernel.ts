import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient, type DomainRecord } from '@prisma/client';
import { actorSchema, configSchema, requireThat, type Actor, type GuildConfig } from './schemas.js';
import { recordAudit } from './audit.js';
export const toJson = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
export type Stored<T> = Omit<DomainRecord, 'data'> & { data: T };
export function admin(a: Actor) {
  requireThat(a.admin, 'FORBIDDEN', 'Somente administradores podem executar esta ação.');
}
export function managerOnly(a: Actor) {
  requireThat(a.manager || a.admin, 'FORBIDDEN', 'Ação restrita a gestores.');
}
export function confirm(value: unknown) {
  requireThat(value === true, 'CONFIRM_REQUIRED', 'Confirme esta ação.');
}
export class Context {
  constructor(
    readonly tx: Prisma.TransactionClient,
    readonly actor: Actor,
    readonly config: GuildConfig,
    readonly now: Date,
  ) {}
  staff() {
    requireThat(
      this.actor.manager ||
        this.actor.admin ||
        this.actor.roles.some((r) => this.config.mentorRoleIds.includes(r)),
      'FORBIDDEN',
      'Ação restrita à equipe autorizada.',
    );
  }
  async get<T>(kind: string, key: string, required = true): Promise<Stored<T> | null> {
    const row = await this.tx.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: this.actor.guildId, kind, key } },
    });
    if (required) requireThat(row, 'NOT_FOUND', 'Registro não encontrado neste servidor.');
    return row as Stored<T> | null;
  }
  async must<T>(kind: string, key: string) {
    return (await this.get<T>(kind, key))!;
  }
  async list<T>(
    kind: string,
    where: Omit<Prisma.DomainRecordWhereInput, 'guildId' | 'kind'> = {},
    take = 100,
  ) {
    return this.tx.domainRecord.findMany({
      where: { ...where, guildId: this.actor.guildId, kind },
      orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
      take,
    }) as Promise<Stored<T>[]>;
  }
  async put<T>(
    kind: string,
    key: string,
    data: T,
    meta: { userId?: string; status?: string; score?: number; expiresAt?: Date | null } = {},
  ) {
    const before = await this.get<T>(kind, key, false);
    const row = await this.tx.domainRecord.upsert({
      where: { guildId_kind_key: { guildId: this.actor.guildId, kind, key } },
      create: { guildId: this.actor.guildId, kind, key, data: toJson(data), createdAt: this.now, ...meta },
      update: { data: toJson(data), ...meta },
    });
    await this.audit(`${kind}.updated`, key, before?.data, data);
    return row as Stored<T>;
  }
  async audit(action: string, targetId: string, before: unknown, after: unknown) {
    await recordAudit(this.tx, {
      guildId: this.actor.guildId,
      actorId: this.actor.userId,
      action,
      targetId,
      before: before == null ? Prisma.JsonNull : toJson(before),
      after: after == null ? Prisma.JsonNull : toJson(after),
      result: 'SUCCESS',
    });
  }
  async emit(type: string, payload: unknown, idempotencyKey: string = randomUUID()) {
    const value = payload as Record<string, unknown>;
    if (
      [
        'challenge.completed',
        'battle.finished',
        'tournament.closed',
        'question.resolved',
        'quiz.completed',
      ].includes(type) &&
      typeof value.userId === 'string'
    ) {
      const member = await this.get<{ squadId: string }>('squad_member', value.userId, false);
      payload = { ...value, squadId: member?.status === 'ACTIVE' ? member.data.squadId : null };
    }
    await this.tx.outboxEvent.upsert({
      where: { idempotencyKey },
      create: {
        guildId: this.actor.guildId,
        actorId: this.actor.userId,
        type,
        payload: toJson(payload),
        version: 1,
        idempotencyKey,
        createdAt: this.now,
      },
      update: {},
    });
  }
  async account(userId = this.actor.userId) {
    return this.tx.account.upsert({
      where: { guildId_userId: { guildId: this.actor.guildId, userId } },
      create: { guildId: this.actor.guildId, userId },
      update: {},
    });
  }
  async credit(userId: string, metric: 'coins' | 'xp' | 'mmr', amount: number, key: string, reason: string) {
    requireThat(
      Number.isSafeInteger(amount) && Math.abs(amount) <= 1000000,
      'INVALID_AMOUNT',
      'Valor fora do limite.',
    );
    const prior = await this.tx.ledgerEntry.findUnique({
      where: { guildId_key: { guildId: this.actor.guildId, key } },
    });
    if (prior) {
      requireThat(
        prior.userId === userId && prior.metric === metric && prior.amount === amount,
        'IDEMPOTENCY_CONFLICT',
        'Operação já utilizada com outros valores.',
      );
      return prior;
    }
    const account = await this.account(userId);
    requireThat(
      account[metric] + amount >= 0 && account[metric] + amount <= 2000000000,
      'INSUFFICIENT_FUNDS',
      'Saldo insuficiente ou limite atingido.',
    );
    await this.tx.account.update({
      where: { guildId_userId: { guildId: this.actor.guildId, userId } },
      data: { [metric]: { increment: amount } },
    });
    const entry = await this.tx.ledgerEntry.create({
      data: { guildId: this.actor.guildId, userId, key, metric, amount, reason, createdAt: this.now },
    });
    await this.audit(
      `${metric}.adjusted`,
      entry.id,
      { balance: account[metric] },
      { balance: account[metric] + amount, reason },
    );
    if (metric === 'xp') {
      await this.emit('xp.granted', { userId, amount }, `xp:${entry.id}`);
      const config = await this.get<{ base: number }>('settings', 'levels', false),
        base = config?.data.base ?? 100;
      const before = Math.floor(Math.sqrt(account.xp / base)),
        after = Math.floor(Math.sqrt((account.xp + amount) / base));
      if (before !== after) await this.emit('level.changed', { userId, before, after }, `level:${entry.id}`);
    }
    if (metric === 'coins')
      await this.emit(
        amount >= 0 ? 'wallet.credited' : 'wallet.debited',
        { userId, amount },
        `wallet:${entry.id}`,
      );
    return entry;
  }
}
export class Kernel {
  constructor(
    readonly db: PrismaClient,
    readonly clock: () => Date = () => new Date(),
  ) {}
  async run<T>(a: Actor, action: (ctx: Context) => Promise<T>): Promise<T> {
    actorSchema.parse(a);
    return this.db.$transaction(
      async (tx) => {
        await tx.guild.upsert({
          where: { id: a.guildId },
          create: { id: a.guildId, config: configSchema.parse({}) },
          update: {},
        });
        await tx.$queryRaw`SELECT id FROM guilds WHERE id=${a.guildId} FOR UPDATE`;
        const guild = await tx.guild.findUniqueOrThrow({ where: { id: a.guildId } });
        return action(new Context(tx, a, configSchema.parse(guild.config), this.clock()));
      },
      { maxWait: 15000, timeout: 30000 },
    );
  }
}
