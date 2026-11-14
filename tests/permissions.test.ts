import { test, expect } from 'vitest';
import { PermissionFlagsBits as P, type APIRole } from 'discord.js';
import { channelPermissions, guildPermissions, DiscordGateway } from '../packages/core/src/discord.js';
import { commands } from '../apps/bot/src/commands.js';
test('permissões de canal aplicam everyone, cargos e exceção individual', () => {
  const base = P.ViewChannel | P.SendMessages;
  expect(
    channelPermissions(base, 'g', ['r'], 'u', [
      { id: 'g', type: 0, allow: '0', deny: P.ViewChannel.toString() },
    ]) & P.ViewChannel,
  ).toBe(0n);
  expect(
    channelPermissions(base, 'g', ['r'], 'u', [
      { id: 'g', type: 0, allow: '0', deny: P.ViewChannel.toString() },
      { id: 'r', type: 0, allow: P.ViewChannel.toString(), deny: '0' },
    ]) & P.ViewChannel,
  ).toBe(P.ViewChannel);
  expect(
    channelPermissions(base, 'g', ['r'], 'u', [
      { id: 'u', type: 1, allow: '0', deny: P.ViewChannel.toString() },
    ]) & P.ViewChannel,
  ).toBe(0n);
});
test('cargos cosméticos rejeitam privilégios e hierarquia insuficiente', async () => {
  const gateway = new DiscordGateway('test-token', {} as never);
  gateway.self = async () => 'bot';
  gateway.context = async () => ({
    guild: {} as never,
    member: {} as never,
    permissions: P.ManageRoles,
    highest: 10,
    roles: [{ id: 'role', permissions: P.Administrator.toString(), position: 1, managed: false } as APIRole],
  });
  await expect(gateway.safeRole('guild', 'role')).rejects.toMatchObject({ code: 'UNSAFE_ROLE' });
  gateway.context = async () => ({
    guild: {} as never,
    member: {} as never,
    permissions: P.ManageRoles,
    highest: 1,
    roles: [{ id: 'role', permissions: '0', position: 10, managed: false } as APIRole],
  });
  await expect(gateway.safeRole('guild', 'role')).rejects.toMatchObject({ code: 'ROLE_HIERARCHY' });
});
test('todos os comandos das 12 partes serializam para registro', () => {
  const names = commands.map((c) => c.name);
  expect(new Set(names).size).toBe(names.length);
  for (const name of [
    'desafio',
    'battle',
    'torneio',
    'xp',
    'squad',
    'loja',
    'conquista',
    'rep',
    'evento',
    'duvida',
    'ia',
    'mod',
    'ticket',
  ])
    expect(names).toContain(name);
  for (const command of commands) {
    expect(command.description.length).toBeLessThanOrEqual(100);
    expect(command.options?.length ?? 0).toBeLessThanOrEqual(25);
  }
});
