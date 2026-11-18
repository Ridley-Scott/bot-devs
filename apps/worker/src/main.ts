import { Queue, Worker } from 'bullmq';
import { REST } from 'discord.js';
import {
  ChallengeService,
  CommunityRouter,
  DiscordGateway,
  Kernel,
  database,
  redisConnection,
  requiredEnv,
  StickerImports,
} from '@dev/core';
import { reconcile } from './scheduler.js';
import { deliverEvent, DiscordNotifications } from './events.js';
import { communityEvent, maintenance, closeExhaustedLibraryEvent } from './community.js';

const db = database();
const service = new ChallengeService(db);
const router = new CommunityRouter(new Kernel(db), new DiscordGateway(requiredEnv('DISCORD_TOKEN'), db));
const connection = redisConnection();
const queue = new Queue('dev-community', { connection });
const port = new DiscordNotifications(new REST({ version: '10' }).setToken(requiredEnv('DISCORD_TOKEN')));
const worker = new Worker(
  'dev-community',
  async (job) => {
    if (job.name === 'stickers')
      await new StickerImports(router.kernel, router.discord).step(job.data.guildId, job.data.id);
    else if (job.name === 'tick') await service.tick(job.data.guildId, job.data.challengeId);
    else if (job.name === 'event') {
      await communityEvent(router, job.data.eventId);
      await deliverEvent(db, port, job.data.eventId);
    } else if (job.name === 'maintenance') await maintenance(router, job.data.guildId);
  },
  { connection, concurrency: 1 },
);
worker.on('failed', (job) => {
  console.error('job_failed', { id: job?.id, attempts: job?.attemptsMade });
  if (job?.name === 'event' && job.attemptsMade >= (job.opts.attempts ?? 1))
    void closeExhaustedLibraryEvent(router, job.data.eventId).catch(() =>
      console.error('library_dead_letter_failed'),
    );
});
worker.on('error', () => console.error('worker_connection_error'));
queue.on('error', () => console.error('queue_connection_error'));
let running = false;
async function sync() {
  if (running) return;
  running = true;
  try {
    await reconcile(db, queue);
  } catch {
    console.error('scheduler_reconcile_failed');
  } finally {
    running = false;
  }
}
await sync();
const timer = setInterval(() => void sync(), 15000);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    await db.$disconnect();
  });
