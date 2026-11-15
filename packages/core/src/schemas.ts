import { z } from 'zod';

export const snowflake = z.string().regex(/^\d{17,20}$/, 'ID Discord inválido.');
export const actorSchema = z.object({
  guildId: snowflake,
  userId: snowflake,
  roles: z.array(snowflake),
  manager: z.boolean(),
  admin: z.boolean().optional(),
  moderator: z.boolean().optional(),
  owner: z.boolean().optional(),
});
export type Actor = z.infer<typeof actorSchema>;

export const configSchema = z
  .object({
    channelId: snowflake.or(z.literal('')).default(''),
    timezone: z
      .string()
      .max(80)
      .default('America/Sao_Paulo')
      .refine((value) => {
        try {
          new Intl.DateTimeFormat('pt-BR', { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, 'Fuso horário inválido.'),
    dailyTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default('09:00'),
    weeklyTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default('09:00'),
    weeklyDay: z.number().int().min(0).max(6).default(1),
    mentorRoleIds: z.array(snowflake).max(20).default([]),
    allowedRoleIds: z.array(snowflake).max(20).default([]),
    difficulties: z
      .array(z.enum(['FACIL', 'MEDIO', 'DIFICIL']))
      .min(1)
      .default(['FACIL', 'MEDIO', 'DIFICIL']),
    maxAttempts: z.number().int().min(1).max(20).default(3),
    cooldownSeconds: z.number().int().min(0).max(86400).default(60),
    hintPenalty: z.number().int().min(0).max(10000).default(10),
    defaultReward: z.number().int().min(0).max(10000).default(100),
    maxReward: z.number().int().min(1).max(10000).default(1000),
    largeRewardThreshold: z.number().int().min(1).max(10000).default(500),
  })
  .strict()
  .refine((c) => c.defaultReward <= c.maxReward, 'Recompensa padrão excede o limite.');
export type GuildConfig = z.infer<typeof configSchema>;

const testSchema = z
  .object({
    input: z.string().max(2000),
    expected: z.string().max(2000),
    isPrivate: z.boolean().default(true),
  })
  .strict();
export const challengeSchema = z
  .object({
    title: z.string().trim().min(3).max(100),
    statement: z.string().trim().min(10).max(3000),
    category: z.string().trim().min(1).max(50),
    language: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .transform((v) => v.toLowerCase()),
    difficulty: z.enum(['FACIL', 'MEDIO', 'DIFICIL']),
    period: z.enum(['DAILY', 'WEEKLY']),
    mode: z.enum(['QUIZ', 'CODE']),
    options: z.array(z.string().trim().min(1).max(250)).max(10).default([]),
    answer: z.string().max(2).optional(),
    solution: z.string().trim().min(1).max(3000),
    examples: z.array(z.string().max(1000)).max(5).default([]),
    hints: z.array(z.string().min(1).max(1000)).max(5).default([]),
    tests: z.array(testSchema).max(30).default([]),
    reward: z.number().int().min(0).max(10000).optional(),
    closesAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (
      c.mode === 'QUIZ' &&
      (c.options.length < 2 ||
        !c.answer ||
        !/^[1-9]\d?$/.test(c.answer) ||
        Number(c.answer) > c.options.length)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Quiz exige 2 a 10 opções e gabarito numérico correspondente.',
      });
    }
    if (c.mode === 'CODE' && c.answer)
      ctx.addIssue({ code: 'custom', message: 'Código usa revisão manual, sem gabarito de quiz.' });
  });

export const submitSchema = z
  .object({
    challengeId: z.uuid(),
    requestId: z.string().min(1).max(100),
    content: z.string().trim().min(1).max(12000),
  })
  .strict();
export const reviewSchema = z
  .object({
    submissionId: z.uuid(),
    approve: z.boolean(),
    note: z.string().trim().min(10).max(1000),
    safetyChecked: z.boolean(),
  })
  .strict();
export const idSchema = z.uuid();

export class DomainError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
export function requireThat(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new DomainError(code, message);
}
export function friendlyError(error: unknown): string {
  if (error instanceof DomainError) return error.message;
  if (error instanceof z.ZodError)
    return `Dados inválidos: ${error.issues
      .map((i) => `${i.path.join('.') || 'dados'}: ${i.message}`)
      .slice(0, 3)
      .join('; ')}`;
  const external = error as { code?: string | number; status?: number } | null;
  if (external?.code === 50013 || external?.code === 50001)
    return 'O bot não tem acesso ou permissão para esta ação. Confira os canais, permissões e a posição do cargo do bot.';
  if (external?.code === 50035) return 'O Discord recusou os dados. Confira os campos e limites desta ação.';
  if (external?.code === 'P1001' || external?.code === 'P1000')
    return 'Não foi possível conectar ao banco de dados. Avise o administrador; os dados foram preservados.';
  return 'Não foi possível concluir agora. Tente novamente em instantes.';
}
