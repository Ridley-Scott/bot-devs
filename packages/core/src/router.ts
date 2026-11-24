import { z } from 'zod';
import { Kernel, admin, managerOnly } from './kernel.js';
import { requireThat, type Actor } from './schemas.js';
import { BattleService } from './battles.js';
import { LevelService, levelConfigSchema } from './levels.js';
import { SquadService, type Squad } from './squads.js';
import { EconomyService, shopSchema } from './economy.js';
import { AchievementService } from './achievements.js';
import { ReputationService } from './reputation.js';
import { EventService, eventSchema } from './events.js';
import { QuestionService } from './questions.js';
import { AIService, OpenAIProvider } from './ai.js';
import { ModerationService, TicketService, ticketSettingsSchema } from './moderation.js';
import { DiscordGateway } from './discord.js';
import { AdministrationService } from './administration.js';
const str = (d: Record<string, unknown>, key: string) => z.string().min(1).parse(d[key]);
const num = (d: Record<string, unknown>, key: string) => z.number().int().min(0).max(1000000).parse(d[key]);
export class CommunityRouter {
  readonly administration: AdministrationService;
  readonly battles;
  readonly levels;
  readonly squads;
  readonly economy;
  readonly achievements;
  readonly rep;
  readonly events;
  readonly questions;
  readonly ai;
  readonly moderation;
  readonly tickets;
  constructor(
    readonly kernel: Kernel,
    readonly discord: DiscordGateway,
  ) {
    this.battles = new BattleService(kernel);
    this.administration = new AdministrationService(kernel, discord);
    this.levels = new LevelService(kernel);
    this.squads = new SquadService(kernel);
    this.economy = new EconomyService(kernel);
    this.achievements = new AchievementService(kernel);
    this.rep = new ReputationService(kernel, discord);
    this.events = new EventService(kernel);
    this.questions = new QuestionService(kernel, discord);
    this.ai = new AIService(kernel, new OpenAIProvider());
    this.moderation = new ModerationService(kernel, discord);
    this.tickets = new TicketService(kernel, discord);
  }
  async assertEventChannel(a: Actor, id: string) {
    const row = await this.kernel.db.domainRecord.findUnique({
      where: { guildId_kind_key: { guildId: a.guildId, kind: 'event', key: id } },
      select: { data: true },
    });
    const channelId = (row?.data as { channelId?: string } | undefined)?.channelId;
    if (channelId) await this.discord.assertChannel(a, channelId);
  }
  async manageEvent(a: Actor, action: string, input: unknown, id?: string, confirmed = false) {
    managerOnly(a);
    if (action !== 'criar' && id) await this.assertEventChannel(a, id);
    if (action === 'criar' || action === 'editar') {
      const data = eventSchema.parse(input);
      if (data.channelId) {
        const channel = await this.discord.assertChannel(a, data.channelId);
        requireThat(
          channel.type === 0 || channel.type === 5,
          'INVALID_CHANNEL',
          'Escolha um canal de texto ou de anúncios.',
        );
      }
      if (data.roleId)
        requireThat(
          (await this.discord.dashboardRoles(a.guildId)).some((role) => role.id === data.roleId),
          'INVALID_ROLE',
          'O cargo necessário deve existir neste servidor.',
        );
      input = data;
    }
    return this.events.manage(a, action, input, id, confirmed);
  }
  async execute(a: Actor, group: string, action: string, input: unknown, requestId: string) {
    const d = z.record(z.string(), z.unknown()).parse(input),
      id = typeof d.id === 'string' ? d.id : undefined,
      user = typeof d.userId === 'string' ? d.userId : undefined,
      confirmed = d.confirm === true;
    const { id: _id, confirm: _confirm, ...body } = d;
    if (user && !(group === 'mod' && ['unban', 'warnings'].includes(action)))
      await this.discord.context(a.guildId, user);
    switch (group) {
      case 'mensagem':
        return this.administration.send(a, d, requestId);
      case 'bot':
        return this.administration.profile(a, d);
      case 'staff':
        if (action === 'configurar') {
          admin(a);
          requireThat(confirmed, 'CONFIRM_REQUIRED', 'Confirme a alteração.');
          return this.administration.staff(a, body);
        }
        return this.administration.staff(a);
      case 'cargos':
        return this.administration.roles(a, action, d);
      case 'battle':
        if (action === 'desafiar') {
          const teams = d.teams ?? [[a.userId], [str(d, 'userId')]];
          for (const uid of z.array(z.array(z.string())).parse(teams).flat())
            await this.discord.context(a.guildId, uid);
          return this.battles.create(a, {
            challengeId: d.challengeId ?? id,
            teams,
            minutes: d.minutes,
            season: d.season,
          });
        }
        if (action === 'ranking')
          return this.battles.ranking(a, typeof d.season === 'string' ? d.season : undefined);
        if (action === 'perfil') return this.kernel.run(a, (ctx) => ctx.account());
        if (action === 'historico') return this.battles.history(a);
        return this.battles.respond(
          a,
          str(d, 'id'),
          z.enum(['aceitar', 'recusar', 'entrar', 'sair']).parse(action),
        );
      case 'torneio':
        return this.battles.tournament(a, action, d);
      case 'perfil':
      case 'rank':
        return this.levels.profile(a, user);
      case 'ranking':
        return this.levels.ranking(a, typeof d.period === 'string' ? d.period : undefined);
      case 'level':
        if (action === 'configurar') {
          admin(a);
          const config = levelConfigSchema.parse(body);
          for (const r of config.roles) await this.discord.safeRole(a.guildId, r.roleId);
          return this.levels.configure(a, config, confirmed);
        }
        return this.levels.profile(a, user);
      case 'xp':
        if (action === 'historico') return this.levels.history(a);
        requireThat(confirmed, 'CONFIRM_REQUIRED', 'Confirme o ajuste de XP.');
        return this.levels.adjust(a, str(d, 'userId'), action, num(d, 'value'), str(d, 'reason'), requestId);
      case 'cargo':
        if (action === 'configurar') await this.discord.safeRole(a.guildId, str(d, 'roleId'));
        return this.levels.roles(a, action, d);
      case 'titulo':
        return this.levels.title(a, str(d, 'title'));
      case 'squad':
        if (action === 'batalha') {
          const teams = await this.kernel.run(a, async (ctx) => {
            const mine = await ctx.must<{ squadId: string }>('squad_member', a.userId);
            const s = await ctx.must<Squad>('squad', mine.data.squadId),
              other = await ctx.must<Squad>('squad', str(d, 'id'));
            requireThat(
              s.data.captain === a.userId || s.data.vice === a.userId,
              'FORBIDDEN',
              'Somente capitão ou vice.',
            );
            return [s.data.members, other.data.members];
          });
          return this.battles.create(a, { challengeId: d.challengeId, teams, minutes: d.minutes });
        }
        return this.squads.execute(a, action, d);
      case 'coins':
        return this.economy.balance(a);
      case 'daily':
        return this.economy.daily(a);
      case 'inventario':
        return this.economy.inventory(a);
      case 'item':
        return this.economy.use(a, str(d, 'id'));
      case 'economia':
        if (action === 'extrato') return this.economy.statement(a);
        requireThat(confirmed, 'CONFIRM_REQUIRED', 'Confirme o ajuste de saldo.');
        return this.economy.adjust(
          a,
          str(d, 'userId'),
          num(d, 'value') * (action === 'remover' ? -1 : 1),
          str(d, 'reason'),
          requestId,
        );
      case 'loja':
        if (action === 'abrir') return this.economy.catalog(a);
        if (action === 'comprar' || action === 'presentear')
          return this.economy.buy(
            a,
            str(d, 'id'),
            requestId,
            action === 'presentear' ? str(d, 'userId') : a.userId,
          );
        if (action !== 'item-remover') {
          const item = shopSchema.parse(body);
          if (item.type === 'ROLE') await this.discord.safeRole(a.guildId, item.value);
          return this.economy.item(a, action, item, id, confirmed);
        }
        return this.economy.item(a, action, {}, id, confirmed);
      case 'conquistas':
        if (action === 'ranking') return this.achievements.ranking(a);
        return this.achievements.catalog(a);
      case 'medalhas':
        return this.achievements.catalog(a);
      case 'medalha':
        return this.achievements.equip(a, z.array(z.string()).parse(d.ids));
      case 'conquista': {
        const { userId: _user, ...data } = body;
        return this.achievements.manage(a, action, data, id, user, confirmed);
      }
      case 'rep':
        if (action === 'dar') return this.rep.give(a, d);
        return this.rep.execute(a, action, d);
      case 'evento': {
        if (action === 'listar') {
          const events = await this.events.list(a);
          if (!events.some((event) => event.channelId)) return events;
          const visible = new Set(
            (await this.discord.publicationChannels(a, true)).map((channel) => channel.id),
          );
          return events.filter((event) => !event.channelId || visible.has(event.channelId));
        }
        if (action === 'participar' || action === 'sair') {
          const eventId = str(d, 'id');
          await this.assertEventChannel(a, eventId);
          return this.events.participate(a, eventId, action === 'sair');
        }
        return this.manageEvent(a, action, body, id, confirmed);
      }
      case 'quiz':
        if (action === 'ranking' || action === 'historico')
          return this.events.results(a, action === 'historico');
        return this.events.quiz(
          a,
          id,
          typeof d.category === 'string' ? d.category : undefined,
          typeof d.answer === 'number' ? d.answer : undefined,
          typeof d.index === 'number' ? d.index : undefined,
        );
      case 'duvida':
        if (action === 'configurar') {
          admin(a);
          await this.discord.assertChannel(a, str(body, 'channelId'), 15);
          return this.questions.configure(a, body, confirmed);
        }
        if (action === 'criar') return this.questions.create(a, body);
        return this.questions.execute(a, action, d);
      case 'ia':
        if (action === 'ativar' || action === 'desativar')
          return this.ai.toggle(a, action === 'ativar', confirmed);
        if (action === 'estatisticas') return this.ai.stats(a);
        if (['configurar', 'limite', 'canais'].includes(action)) return this.ai.configure(a, body, confirmed);
        return this.ai.ask(a, { ...d, prompt: `Tarefa: ${action}. ${str(d, 'prompt')}` }, requestId);
      case 'mod':
        if (action === 'configurar') return this.moderation.configure(a, body, confirmed);
        if (action === 'warnings' || action === 'unwarn')
          return this.moderation.warnings(a, user, action === 'unwarn' ? str(d, 'id') : undefined, confirmed);
        return this.moderation.request(a, action, d, requestId);
      case 'ticket':
        if (action === 'configurar') {
          admin(a);
          const data = ticketSettingsSchema.parse(body);
          await this.discord.assertChannel(a, data.categoryId, 4);
          const context = await this.discord.context(a.guildId, a.userId);
          requireThat(
            data.staffRoleIds.every((id) => context.roles.some((r) => r.id === id)),
            'NOT_FOUND',
            'Cargo de atendente inexistente.',
          );
          return this.tickets.configure(a, data, confirmed);
        }
        if (action === 'transferir') {
          const row = await this.kernel.db.domainRecord.findUnique({
            where: { guildId_kind_key: { guildId: a.guildId, kind: 'ticket', key: str(d, 'id') } },
          });
          requireThat(row, 'NOT_FOUND', 'Ticket não encontrado.');
          const target = await this.discord.actor(a.guildId, str(d, 'userId')),
            roles = (row.data as { staffRoleIds: string[] }).staffRoleIds;
          requireThat(
            target.admin || target.roles.some((r) => roles.includes(r)),
            'FORBIDDEN',
            'Destino não é atendente autorizado.',
          );
        }
        return this.tickets.execute(a, action, d);
    }
    requireThat(
      false,
      'UNKNOWN_COMMAND',
      'Comando desconhecido. Use /ajuda para consultar os comandos disponíveis.',
    );
  }
}
