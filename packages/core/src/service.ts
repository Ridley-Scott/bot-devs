import { createHash } from 'node:crypto';
import { recordAudit } from './audit.js';
import { Prisma, PrismaClient, type Challenge } from '@prisma/client';
import {
  actorSchema,
  challengeSchema,
  configSchema,
  idSchema,
  reviewSchema,
  submitSchema,
  requireThat,
  type Actor,
  type GuildConfig,
} from './schemas.js';

type Tx = Prisma.TransactionClient;
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
const key = (a: Actor, id: string) => ({ guildId: a.guildId, challengeId: id, userId: a.userId });

/** Domain operations never execute member code. Caller must derive Actor from Discord, not user input. */
export class ChallengeService {
  constructor(
    readonly db: PrismaClient,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private async inGuild<T>(actor: Actor, fn: (tx: Tx, config: GuildConfig) => Promise<T>): Promise<T> {
    actorSchema.parse(actor);
    return this.db.$transaction(
      async (tx) => {
        await tx.guild.upsert({
          where: { id: actor.guildId },
          create: { id: actor.guildId, config: json(configSchema.parse({})) },
          update: {},
        });
        await tx.$queryRaw`SELECT id FROM guilds WHERE id=${actor.guildId} FOR UPDATE`;
        const guild = await tx.guild.findUniqueOrThrow({ where: { id: actor.guildId } });
        return fn(tx, configSchema.parse(guild.config));
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }

  private manager(a: Actor) {
    requireThat(a.manager, 'FORBIDDEN', 'Somente gestores com Gerenciar Servidor podem executar esta ação.');
  }
  private reviewer(a: Actor, c: GuildConfig) {
    requireThat(
      a.manager || a.roles.some((r) => c.mentorRoleIds.includes(r)),
      'FORBIDDEN',
      'Ação restrita a gestores e mentores delegados.',
    );
  }
  private available(a: Actor, c: GuildConfig) {
    requireThat(
      !c.allowedRoleIds.length || a.roles.some((r) => c.allowedRoleIds.includes(r)),
      'ROLE_REQUIRED',
      'Seu cargo não permite participar deste desafio.',
    );
  }
  private async audit(tx: Tx, a: Actor, action: string, targetId: string, before: unknown, after: unknown) {
    await recordAudit(tx, {
      guildId: a.guildId,
      actorId: a.userId,
      action,
      targetId,
      before: before == null ? Prisma.JsonNull : json(before),
      after: after == null ? Prisma.JsonNull : json(after),
      result: 'SUCCESS',
    });
  }
  private async event(
    tx: Tx,
    guildId: string,
    actorId: string,
    type: string,
    idempotencyKey: string,
    payload: unknown,
  ) {
    const value = payload as Record<string, unknown>;
    if (type === 'challenge.completed' && typeof value.userId === 'string') {
      const member = await tx.domainRecord.findUnique({
        where: { guildId_kind_key: { guildId, kind: 'squad_member', key: value.userId } },
      });
      payload = {
        ...value,
        squadId: member?.status === 'ACTIVE' ? (member.data as { squadId: string }).squadId : null,
      };
    }
    await tx.outboxEvent.create({
      data: {
        guildId,
        actorId,
        type,
        idempotencyKey,
        version: 1,
        payload: json(payload),
        createdAt: this.clock(),
      },
    });
  }
  private async challenge(tx: Tx, guildId: string, id: string) {
    idSchema.parse(id);
    const c = await tx.challenge.findUnique({ where: { guildId_id: { guildId, id } } });
    requireThat(c, 'NOT_FOUND', 'Desafio não encontrado neste servidor.');
    return c;
  }
  private open(c: Challenge) {
    requireThat(
      c.status === 'OPEN' && c.closesAt > this.clock(),
      'NOT_OPEN',
      'O desafio não está aberto ou o prazo terminou.',
    );
  }

  async configure(a: Actor, input: unknown, confirmed: boolean) {
    actorSchema.parse(a);
    this.manager(a);
    requireThat(confirmed, 'CONFIRM_REQUIRED', 'Confirme a alteração de configuração.');
    const config = configSchema.parse(input);
    // Upsert only establishes the lock row; the actual change and audit are atomic.
    return this.db.$transaction(async (tx) => {
      await tx.guild.upsert({
        where: { id: a.guildId },
        create: { id: a.guildId, config: json(config) },
        update: {},
      });
      await tx.$queryRaw`SELECT id FROM guilds WHERE id = ${a.guildId} FOR UPDATE`;
      const before = await tx.guild.findUniqueOrThrow({ where: { id: a.guildId } });
      await tx.guild.update({ where: { id: a.guildId }, data: { config: json(config) } });
      await this.audit(tx, a, 'guild.configured', a.guildId, before.config, config);
      return config;
    });
  }

  async create(a: Actor, input: unknown) {
    this.manager(a);
    const data = challengeSchema.parse(input);
    return this.inGuild(a, async (tx, config) => {
      requireThat(data.closesAt > this.clock(), 'INVALID_DEADLINE', 'O prazo precisa estar no futuro.');
      requireThat(
        config.difficulties.includes(data.difficulty),
        'DIFFICULTY_DISABLED',
        'Dificuldade indisponível neste servidor.',
      );
      const reward = data.reward ?? config.defaultReward;
      requireThat(reward <= config.maxReward, 'REWARD_LIMIT', 'A recompensa excede o limite do servidor.');
      const { tests, ...fields } = data;
      const c = await tx.challenge.create({
        data: { ...fields, reward, guildId: a.guildId, creatorId: a.userId, tests: { create: tests } },
      });
      await this.audit(tx, a, 'challenge.created', c.id, null, c);
      return { id: c.id, status: c.status };
    });
  }

  async edit(a: Actor, id: string, input: unknown) {
    this.manager(a);
    const data = challengeSchema.parse(input);
    return this.inGuild(a, async (tx, config) => {
      const before = await this.challenge(tx, a.guildId, id);
      requireThat(before.status === 'DRAFT', 'FROZEN', 'Somente rascunhos podem ser editados.');
      requireThat(data.closesAt > this.clock(), 'INVALID_DEADLINE', 'O prazo precisa estar no futuro.');
      requireThat(
        config.difficulties.includes(data.difficulty),
        'DIFFICULTY_DISABLED',
        'Dificuldade indisponível.',
      );
      const reward = data.reward ?? config.defaultReward;
      requireThat(reward <= config.maxReward, 'REWARD_LIMIT', 'A recompensa excede o limite do servidor.');
      const { tests, ...fields } = data;
      await tx.challengeTest.deleteMany({ where: { guildId: a.guildId, challengeId: id } });
      const after = await tx.challenge.update({
        where: { guildId_id: { guildId: a.guildId, id } },
        data: { ...fields, answer: fields.answer ?? null, reward, tests: { create: tests } },
      });
      await this.audit(tx, a, 'challenge.edited', id, before, after);
      return { id, status: after.status };
    });
  }

  async publish(a: Actor, id: string, publishAt?: Date) {
    this.manager(a);
    return this.inGuild(a, async (tx, config) => {
      requireThat(
        config.channelId,
        'CHANNEL_REQUIRED',
        'Escolha um canal para publicar desafios. Os outros módulos continuam disponíveis.',
      );
      const c = await this.challenge(tx, a.guildId, id);
      requireThat(
        c.status === 'DRAFT',
        'INVALID_STATE',
        'O desafio já foi publicado, agendado ou encerrado.',
      );
      const now = this.clock();
      const at = publishAt ?? now;
      requireThat(
        Number.isFinite(at.getTime()) && at >= now && at < c.closesAt,
        'INVALID_SCHEDULE',
        'Publicação deve ocorrer antes do prazo e não pode estar no passado.',
      );
      requireThat(
        c.reward <= config.maxReward && config.difficulties.includes(c.difficulty as 'FACIL'),
        'CONFIG_CHANGED',
        'Recompensa ou dificuldade não permitida pela configuração atual.',
      );
      const scheduled = at > now;
      const after = await tx.challenge.update({
        where: { guildId_id: { guildId: a.guildId, id } },
        data: {
          status: scheduled ? 'SCHEDULED' : 'OPEN',
          publishAt: at,
          openedAt: scheduled ? null : this.clock(),
          policy: json(config),
          channelId: config.channelId,
        },
      });
      if (!scheduled)
        await this.event(tx, a.guildId, a.userId, 'challenge.published', `published:${id}`, {
          challengeId: id,
        });
      await this.audit(tx, a, scheduled ? 'challenge.scheduled' : 'challenge.published', id, c, after);
      return { id, status: after.status, publishAt: at, closesAt: c.closesAt };
    });
  }

  async tick(guildId: string, id: string) {
    const system: Actor = { guildId, userId: '00000000000000000', roles: [], manager: false };
    return this.inGuild(system, async (tx) => {
      const c = await this.challenge(tx, guildId, id);
      if (!['OPEN', 'SCHEDULED'].includes(c.status)) return;
      const now = this.clock();
      if (c.closesAt <= now) {
        await tx.challenge.update({
          where: { guildId_id: { guildId, id } },
          data: { status: 'CLOSED', closedAt: now },
        });
        await this.event(tx, guildId, system.userId, 'challenge.closed', `closed:${id}`, { challengeId: id });
        await this.audit(tx, system, 'challenge.closed', id, { status: c.status }, { status: 'CLOSED' });
      } else if (c.status === 'SCHEDULED' && c.publishAt && c.publishAt <= now) {
        await tx.challenge.update({
          where: { guildId_id: { guildId, id } },
          data: { status: 'OPEN', openedAt: now },
        });
        await this.event(tx, guildId, system.userId, 'challenge.published', `published:${id}`, {
          challengeId: id,
        });
        await this.audit(tx, system, 'challenge.published', id, { status: c.status }, { status: 'OPEN' });
      }
    });
  }

  async cancel(a: Actor, id: string, confirmed: boolean) {
    requireThat(
      confirmed,
      'CONFIRM_REQUIRED',
      'Confirme o cancelamento. As recompensas já concedidas serão mantidas.',
    );
    return this.inGuild(a, async (tx, config) => {
      this.reviewer(a, config);
      const c = await this.challenge(tx, a.guildId, id);
      requireThat(
        !['CLOSED', 'CANCELLED'].includes(c.status),
        'INVALID_STATE',
        'O desafio já foi encerrado.',
      );
      await tx.challenge.update({
        where: { guildId_id: { guildId: a.guildId, id } },
        data: { status: 'CANCELLED', closedAt: this.clock() },
      });
      await tx.challengeSubmission.updateMany({
        where: { guildId: a.guildId, challengeId: id, status: 'PENDING_REVIEW' },
        data: { status: 'REJECTED', reviewerId: a.userId, reviewNote: 'Desafio cancelado.' },
      });
      await this.audit(tx, a, 'challenge.cancelled', id, c, { status: 'CANCELLED' });
      await this.event(tx, a.guildId, a.userId, 'challenge.closed', `closed:${id}`, {
        challengeId: id,
        cancelled: true,
      });
      return { id, status: 'CANCELLED' };
    });
  }

  async participate(a: Actor, id: string) {
    return this.inGuild(a, async (tx) => {
      const c = await this.challenge(tx, a.guildId, id);
      this.open(c);
      this.available(a, configSchema.parse(c.policy));
      await tx.member.upsert({
        where: { guildId_userId: { guildId: a.guildId, userId: a.userId } },
        create: { guildId: a.guildId, userId: a.userId },
        update: {},
      });
      return tx.challengeAttempt.upsert({
        where: { guildId_challengeId_userId: key(a, id) },
        create: key(a, id),
        update: {},
      });
    });
  }

  async hint(a: Actor, id: string, requestId?: string) {
    return this.inGuild(a, async (tx) => {
      const receiptKey = `${a.userId}:${requestId}`;
      if (requestId) {
        const receipt = await tx.domainRecord.findUnique({
          where: { guildId_kind_key: { guildId: a.guildId, kind: 'hint_receipt', key: receiptKey } },
        });
        if (receipt) {
          const data = receipt.data as { challengeId: string; hint: string; pointsRemaining: number };
          requireThat(data.challengeId === id, 'REQUEST_CONFLICT', 'Identificador já utilizado.');
          return { hint: data.hint, pointsRemaining: data.pointsRemaining };
        }
      }
      const c = await this.challenge(tx, a.guildId, id);
      this.open(c);
      const policy = configSchema.parse(c.policy);
      this.available(a, policy);
      const attempt = await tx.challengeAttempt.findUnique({
        where: { guildId_challengeId_userId: key(a, id) },
      });
      requireThat(attempt, 'NOT_JOINED', 'Use /desafio participar primeiro.');
      requireThat(!attempt.completedAt, 'COMPLETED', 'Você já concluiu este desafio.');
      const hints = c.hints as string[];
      requireThat(attempt.hintsUsed < hints.length, 'NO_HINTS', 'Não há mais dicas disponíveis.');
      await tx.challengeAttempt.update({
        where: { guildId_challengeId_userId: key(a, id) },
        data: { hintsUsed: { increment: 1 } },
      });
      await this.audit(
        tx,
        a,
        'challenge.hint',
        id,
        { hintsUsed: attempt.hintsUsed },
        { hintsUsed: attempt.hintsUsed + 1 },
      );
      const result = {
        hint: hints[attempt.hintsUsed],
        pointsRemaining: Math.max(0, c.reward - (attempt.hintsUsed + 1) * policy.hintPenalty),
      };
      if (requestId)
        await tx.domainRecord.create({
          data: {
            guildId: a.guildId,
            kind: 'hint_receipt',
            key: receiptKey,
            userId: a.userId,
            data: { challengeId: id, ...result },
          },
        });
      return result;
    });
  }

  private async grant(tx: Tx, a: Actor, c: Challenge, userId: string, points: number) {
    const grantKey = { guildId: a.guildId, challengeId: c.id, userId };
    const exists = await tx.rewardGrant.findUnique({ where: { guildId_challengeId_userId: grantKey } });
    if (exists) return exists;
    const grant = await tx.rewardGrant.create({ data: { ...grantKey, points } });
    await tx.challengeAttempt.update({
      where: { guildId_challengeId_userId: grantKey },
      data: { completedAt: this.clock() },
    });
    await this.event(
      tx,
      a.guildId,
      a.userId,
      'challenge.completed',
      `reward:${a.guildId}:${c.id}:${userId}`,
      { challengeId: c.id, userId, points, rewardGrantId: grant.id },
    );
    await this.audit(tx, a, 'reward.granted', grant.id, null, grant);
    return grant;
  }

  async submit(a: Actor, input: unknown) {
    const data = submitSchema.parse(input);
    return this.inGuild(a, async (tx) => {
      const previous = await tx.challengeSubmission.findUnique({
        where: { guildId_requestId: { guildId: a.guildId, requestId: data.requestId } },
      });
      if (previous) {
        requireThat(
          previous.userId === a.userId &&
            previous.challengeId === data.challengeId &&
            previous.content === data.content,
          'REQUEST_CONFLICT',
          'Identificador de envio já utilizado.',
        );
        return { id: previous.id, status: previous.status, points: previous.points };
      }
      const c = await this.challenge(tx, a.guildId, data.challengeId);
      this.open(c);
      const policy = configSchema.parse(c.policy);
      this.available(a, policy);
      const attempt = await tx.challengeAttempt.findUnique({
        where: { guildId_challengeId_userId: key(a, c.id) },
      });
      requireThat(attempt, 'NOT_JOINED', 'Use /desafio participar antes de enviar.');
      requireThat(!attempt.completedAt, 'COMPLETED', 'Você já concluiu este desafio.');
      requireThat(attempt.count < policy.maxAttempts, 'ATTEMPT_LIMIT', 'Limite de tentativas atingido.');
      requireThat(
        !attempt.lastSentAt ||
          this.clock().getTime() - attempt.lastSentAt.getTime() >= policy.cooldownSeconds * 1000,
        'COOLDOWN',
        `Aguarde ${policy.cooldownSeconds} segundos entre envios.`,
      );
      const pending = await tx.challengeSubmission.count({
        where: { ...key(a, c.id), status: 'PENDING_REVIEW' },
      });
      requireThat(!pending, 'PENDING_REVIEW', 'Você já possui uma solução aguardando revisão.');
      if (c.mode === 'QUIZ')
        requireThat(
          /^[1-9]\d?$/.test(data.content) && Number(data.content) <= (c.options as string[]).length,
          'INVALID_ANSWER',
          'Envie o número de uma das alternativas.',
        );
      const normalized = c.mode === 'CODE' ? data.content.replace(/\s+/g, '') : data.content;
      const contentHash = createHash('sha256').update(normalized).digest('hex');
      const flags: string[] = [];
      const points = Math.max(0, c.reward - attempt.hintsUsed * policy.hintPenalty);
      if (c.mode === 'CODE') {
        flags.push('MANUAL_CODE_REVIEW');
        if (
          await tx.challengeSubmission.count({
            where: { guildId: a.guildId, challengeId: c.id, contentHash, userId: { not: a.userId } },
          })
        )
          flags.push('MATCHING_CODE');
      }
      const correct = c.mode === 'QUIZ' && data.content === c.answer;
      if ((correct || c.mode === 'CODE') && c.reward >= policy.largeRewardThreshold)
        flags.push('LARGE_REWARD');
      if (
        correct &&
        attempt.count === 0 &&
        this.clock().getTime() - attempt.createdAt.getTime() < 2000 &&
        c.reward >= policy.largeRewardThreshold
      )
        flags.push('FAST_FIRST_ANSWER');
      const status =
        c.mode === 'CODE' || (correct && flags.length)
          ? 'PENDING_REVIEW'
          : correct
            ? 'ACCEPTED'
            : 'INCORRECT';
      const submission = await tx.challengeSubmission.create({
        data: {
          ...key(a, c.id),
          requestId: data.requestId,
          content: data.content,
          contentHash,
          flags,
          status,
          points: status === 'INCORRECT' ? 0 : points,
        },
      });
      await tx.challengeAttempt.update({
        where: { guildId_challengeId_userId: key(a, c.id) },
        data: { count: { increment: 1 }, lastSentAt: this.clock() },
      });
      await this.event(tx, a.guildId, a.userId, 'challenge.submitted', `submitted:${submission.id}`, {
        challengeId: c.id,
        submissionId: submission.id,
        userId: a.userId,
        status,
      });
      if (status === 'ACCEPTED') await this.grant(tx, a, c, a.userId, points);
      return { id: submission.id, status, points: submission.points };
    });
  }

  async review(a: Actor, input: unknown) {
    const data = reviewSchema.parse(input);
    return this.inGuild(a, async (tx, config) => {
      this.reviewer(a, config);
      const s = await tx.challengeSubmission.findFirst({
        where: { guildId: a.guildId, id: data.submissionId },
      });
      requireThat(s, 'NOT_FOUND', 'Submissão não encontrada neste servidor.');
      requireThat(s.userId !== a.userId, 'SELF_REVIEW', 'Não é permitido revisar a própria submissão.');
      if (s.status !== 'PENDING_REVIEW') {
        requireThat(
          s.reviewerId === a.userId &&
            s.status === (data.approve ? 'ACCEPTED' : 'REJECTED') &&
            s.reviewNote === data.note,
          'ALREADY_REVIEWED',
          'Submissão já revisada.',
        );
        return { id: s.id, status: s.status };
      }
      const c = await this.challenge(tx, a.guildId, s.challengeId);
      requireThat(c.status !== 'CANCELLED', 'CANCELLED', 'O desafio foi cancelado.');
      requireThat(
        !data.approve || data.safetyChecked,
        'SAFETY_REVIEW',
        'Confirme a análise de plágio e dos padrões suspeitos antes de aprovar.',
      );
      const status = data.approve ? 'ACCEPTED' : 'REJECTED';
      await tx.challengeSubmission.update({
        where: { id: s.id },
        data: { status, reviewerId: a.userId, reviewNote: data.note },
      });
      if (data.approve) await this.grant(tx, a, c, s.userId, s.points);
      await this.audit(
        tx,
        a,
        'challenge.reviewed',
        s.id,
        { status: s.status, flags: s.flags },
        { status, note: data.note, safetyChecked: data.safetyChecked },
      );
      return { id: s.id, status };
    });
  }

  async pending(a: Actor, submissionId?: string) {
    return this.inGuild(a, async (tx, config) => {
      this.reviewer(a, config);
      if (submissionId) idSchema.parse(submissionId);
      return tx.challengeSubmission.findMany({
        where: {
          guildId: a.guildId,
          ...(submissionId ? { id: submissionId } : { status: 'PENDING_REVIEW' }),
        },
        select: {
          id: true,
          challengeId: true,
          userId: true,
          content: true,
          flags: true,
          points: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
        take: 10,
      });
    });
  }

  async view(a: Actor, filter: { id?: string; period?: 'DAILY' | 'WEEKLY'; language?: string }) {
    return this.inGuild(a, async (tx) => {
      if (filter.id) idSchema.parse(filter.id);
      const c = filter.id
        ? await this.challenge(tx, a.guildId, filter.id)
        : await tx.challenge.findFirst({
            where: {
              guildId: a.guildId,
              status: 'OPEN',
              closesAt: { gt: this.clock() },
              period: filter.period,
              ...(filter.language ? { language: filter.language.toLowerCase().slice(0, 40) } : {}),
            },
            orderBy: { openedAt: 'desc' },
          });
      requireThat(
        c && !['DRAFT', 'SCHEDULED'].includes(c.status),
        'NOT_FOUND',
        'Nenhum desafio disponível para esse filtro.',
      );
      const tests = await tx.challengeTest.findMany({
        where: {
          guildId: a.guildId,
          challengeId: c.id,
          ...(c.status === 'CLOSED' ? {} : { isPrivate: false }),
        },
        select: { input: true, expected: true },
      });
      // Explicit allowlist: answers, private tests and configuration cannot leak via object spreading.
      return {
        id: c.id,
        title: c.title,
        statement: c.statement,
        category: c.category,
        language: c.language,
        difficulty: c.difficulty,
        period: c.period,
        mode: c.mode,
        status: c.status,
        options: c.options,
        examples: c.examples,
        reward: c.reward,
        closesAt: c.closesAt,
        tests,
        ...(c.status === 'CLOSED' ? { solution: c.solution, answer: c.answer } : {}),
      };
    });
  }

  async history(a: Actor, page = 1) {
    requireThat(Number.isInteger(page) && page >= 1 && page <= 10000, 'INVALID_PAGE', 'Página inválida.');
    return this.inGuild(a, (tx) =>
      tx.challengeSubmission.findMany({
        where: { guildId: a.guildId, userId: a.userId },
        select: {
          id: true,
          challengeId: true,
          status: true,
          points: true,
          reviewNote: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 10,
        take: 10,
      }),
    );
  }
  async ranking(a: Actor, period?: 'DAILY' | 'WEEKLY') {
    return this.inGuild(a, (tx) =>
      tx.rewardGrant.groupBy({
        by: ['userId'],
        where: { guildId: a.guildId, ...(period ? { challenge: { period } } : {}) },
        _sum: { points: true },
        _count: true,
        orderBy: [{ _sum: { points: 'desc' } }, { userId: 'asc' }],
        take: 10,
      }),
    );
  }
  async progress(a: Actor) {
    return this.inGuild(a, async (tx) => ({
      joined: await tx.challengeAttempt.count({ where: { guildId: a.guildId, userId: a.userId } }),
      completed: await tx.rewardGrant.count({ where: { guildId: a.guildId, userId: a.userId } }),
      points:
        (
          await tx.rewardGrant.aggregate({
            where: { guildId: a.guildId, userId: a.userId },
            _sum: { points: true },
          })
        )._sum.points ?? 0,
      submissions: await tx.challengeSubmission.count({ where: { guildId: a.guildId, userId: a.userId } }),
    }));
  }
}
