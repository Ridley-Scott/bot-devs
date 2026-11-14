import { REST, Routes } from 'discord.js';
import { requiredEnv } from '@dev/core';
import { commands } from './commands.js';

const rest = new REST({ version: '10' }).setToken(requiredEnv('DISCORD_TOKEN'));
const appId = requiredEnv('DISCORD_CLIENT_ID');
const guildId = process.env.DISCORD_GUILD_ID;
try {
  await rest.put(
    guildId ? Routes.applicationGuildCommands(appId, guildId) : Routes.applicationCommands(appId),
    { body: commands },
  );
  console.log(`${commands.length} comando(s) registrado(s).`);
} catch {
  console.error('Falha ao registrar comandos. Verifique token, aplicação e servidor.');
  process.exitCode = 1;
}
