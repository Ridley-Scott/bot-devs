import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
export type Squad = {
  name: string;
  tag: string;
  captain: string;
  vice?: string;
  members: string[];
  capacity: number;
};
type Invite = { squadId: string; userId: string };
export class SquadService {
  constructor(readonly kernel: Kernel) {}
  async execute(a: Actor, action: string, input: unknown) {
    const d = z
      .object({
        id: z.string().optional(),
        name: z.string().min(3).max(60).optional(),
        tag: z
          .string()
          .regex(/^[A-Z0-9]{2,6}$/)
          .optional(),
        userId: snowflake.optional(),
        capacity: z.number().int().min(2).max(30).optional(),
        confirm: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'buscar' || action === 'ranking')
        return ctx.list<Squad>('squad', { status: 'ACTIVE' }, 30);
      const membership = await ctx.get<{ squadId: string; leftAt?: string }>('squad_member', a.userId, false);
      if (action === 'criar') {
        requireThat(
          !membership?.data.leftAt ||
            ctx.now.getTime() - new Date(membership.data.leftAt).getTime() >= 86400000,
          'TRANSFER_COOLDOWN',
          'Aguarde 24 horas após sair de uma squad.',
        );
        requireThat(
          !membership || membership.status !== 'ACTIVE',
          'ALREADY_MEMBER',
          'Você já participa de uma squad.',
        );
        requireThat(d.name && d.tag, 'INVALID', 'Informe nome e tag.');
        requireThat(
          !(await ctx.list<Squad>('squad')).some((s) => s.data.tag === d.tag),
          'TAG_TAKEN',
          'Tag já utilizada.',
        );
        const id = randomUUID(),
          squad: Squad = { name: d.name, tag: d.tag, captain: a.userId, members: [a.userId], capacity: 10 };
        await ctx.put('squad', id, squad);
        await ctx.put('squad_member', a.userId, { squadId: id }, { userId: a.userId, status: 'ACTIVE' });
        await ctx.emit('squad.created', { squadId: id }, `squad-created:${id}`);
        return { id, ...squad };
      }
      if (action === 'aceitar') {
        const invite = await ctx.must<Invite>('squad_invite', d.id ?? '');
        requireThat(invite.data.userId === a.userId, 'FORBIDDEN', 'Convite destinado a outro membro.');
        requireThat(
          invite.status === 'PENDING' && invite.expiresAt! > ctx.now,
          'INVITE_EXPIRED',
          'Convite expirado ou já utilizado.',
        );
        requireThat(
          !membership || membership.status !== 'ACTIVE',
          'ALREADY_MEMBER',
          'Você já participa de uma squad.',
        );
        requireThat(
          !membership?.data.leftAt ||
            ctx.now.getTime() - new Date(membership.data.leftAt).getTime() >= 86400000,
          'TRANSFER_COOLDOWN',
          'Aguarde 24 horas após sair de uma squad.',
        );
        const squad = await ctx.must<Squad>('squad', invite.data.squadId);
        requireThat(
          squad.status === 'ACTIVE' && squad.data.members.length < squad.data.capacity,
          'FULL',
          'Squad indisponível ou lotada.',
        );
        squad.data.members.push(a.userId);
        await ctx.put('squad', squad.key, squad.data);
        await ctx.put(
          'squad_member',
          a.userId,
          { squadId: squad.key },
          { userId: a.userId, status: 'ACTIVE' },
        );
        await ctx.put('squad_invite', invite.key, invite.data, { status: 'ACCEPTED', expiresAt: null });
        await ctx.emit(
          'squad.member_joined',
          { squadId: squad.key, userId: a.userId },
          `squad-joined:${invite.key}`,
        );
        return squad.data;
      }
      const id = d.id ?? (membership?.status === 'ACTIVE' ? membership.data.squadId : undefined);
      requireThat(id, 'NOT_MEMBER', 'Informe a squad ou entre em uma.');
      const squad = await ctx.must<Squad>('squad', id),
        s = squad.data;
      requireThat(squad.status === 'ACTIVE', 'CLOSED', 'Squad encerrada.');
      if (action === 'perfil') return squad;
      if (action === 'entrar') {
        requireThat(
          !membership || membership.status !== 'ACTIVE',
          'ALREADY_MEMBER',
          'Você já participa de uma squad.',
        );
        return ctx.put(
          'squad_request',
          `${id}:${a.userId}`,
          { squadId: id, userId: a.userId },
          { userId: a.userId, status: 'PENDING', expiresAt: new Date(ctx.now.getTime() + 86400000) },
        );
      }
      if (action === 'sair') {
        requireThat(s.members.includes(a.userId), 'NOT_MEMBER', 'Você não participa desta squad.');
        requireThat(s.captain !== a.userId, 'CAPTAIN', 'Transfira a liderança antes de sair.');
        s.members = s.members.filter((u) => u !== a.userId);
        if (s.vice === a.userId) delete s.vice;
        await ctx.put(
          'squad_member',
          a.userId,
          { squadId: id, leftAt: ctx.now.toISOString() },
          { status: 'LEFT' },
        );
        return ctx.put('squad', id, s);
      }
      if (action === 'administrar') {
        admin(a);
        confirm(d.confirm);
        if (d.capacity) {
          requireThat(d.capacity >= s.members.length, 'CAPACITY', 'Capacidade menor que a quantidade atual.');
          s.capacity = d.capacity;
        }
        return ctx.put('squad', id, s);
      }
      requireThat(
        s.captain === a.userId || s.vice === a.userId,
        'FORBIDDEN',
        'Somente capitão ou vice podem executar esta ação.',
      );
      requireThat(d.userId, 'INVALID', 'Informe o membro.');
      if (action === 'convidar') {
        requireThat(!s.members.includes(d.userId), 'ALREADY_MEMBER', 'Membro já participa.');
        const inviteId = randomUUID();
        await ctx.put(
          'squad_invite',
          inviteId,
          { squadId: id, userId: d.userId },
          { userId: d.userId, status: 'PENDING', expiresAt: new Date(ctx.now.getTime() + 86400000) },
        );
        return { inviteId };
      }
      requireThat(s.members.includes(d.userId), 'NOT_MEMBER', 'Membro não participa desta squad.');
      if (action === 'expulsar') {
        requireThat(
          d.userId !== s.captain && (d.userId !== s.vice || a.userId === s.captain),
          'FORBIDDEN',
          'Não é possível expulsar esse cargo.',
        );
        s.members = s.members.filter((u) => u !== d.userId);
        if (s.vice === d.userId) delete s.vice;
        await ctx.put(
          'squad_member',
          d.userId,
          { squadId: id, leftAt: ctx.now.toISOString() },
          { status: 'LEFT' },
        );
      } else {
        requireThat(s.captain === a.userId, 'FORBIDDEN', 'Somente o capitão pode executar esta ação.');
        if (action === 'promover') s.vice = d.userId;
        else if (action === 'transferir') {
          confirm(d.confirm);
          requireThat(d.userId !== s.captain, 'INVALID', 'Escolha outro membro.');
          s.captain = d.userId;
          delete s.vice;
        } else throw Error('unknown_squad_action');
      }
      return ctx.put('squad', id, s);
    });
  }
}
