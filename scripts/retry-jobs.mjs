import 'dotenv/config';
import { Queue } from 'bullmq';
const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
const queue = new Queue('dev-community', {
  connection: {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password ? decodeURIComponent(url.password) : undefined,
    maxRetriesPerRequest: 1,
  },
});
try {
  const jobs = await queue.getFailed(0, 99);
  for (const job of jobs) await job.retry();
  console.log(`${jobs.length} tarefa(s) recolocada(s) na fila.`);
} finally {
  await queue.close();
}
