import { Queue } from 'bullmq';
import { CommunityRouter, DiscordGateway, Kernel, apiConfig, database, redisConnection } from '@dev/core';
import { buildApi } from './app.js';
import { registerDashboard } from './dashboard.js';
const db = database();
const queue = new Queue('dev-community', {
  connection: {
    ...redisConnection(),
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    enableOfflineQueue: false,
  },
});
queue.on('error', () => console.error('api_queue_unavailable'));
const app = buildApi(async () => {
  await db.$queryRaw`SELECT 1`;
  await queue.getJobCounts();
});
const gateway = new DiscordGateway(process.env.DISCORD_TOKEN ?? 'not-configured', db);
await registerDashboard(app, db, gateway, new CommunityRouter(new Kernel(db), gateway));
await app.listen(apiConfig());
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    await app.close();
    await queue.close();
    await db.$disconnect();
  });
