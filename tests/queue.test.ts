import { test, expect } from 'vitest';
import { Queue, Worker, QueueEvents } from 'bullmq';
import { randomUUID } from 'node:crypto';
test.runIf(Boolean(process.env.TEST_REDIS_URL))(
  'Redis real: job persiste sem worker, retry não duplica efeito',
  async () => {
    const url = new URL(process.env.TEST_REDIS_URL!);
    const connection = {
      host: url.hostname,
      port: Number(url.port || 6379),
      password: url.password || undefined,
      maxRetriesPerRequest: null,
    };
    const name = `test-${randomUUID()}`;
    let queue = new Queue(name, { connection });
    let worker: Worker | undefined;
    const events = new QueueEvents(name, { connection });
    const effects = new Set<string>();
    let attempts = 0;
    try {
      await events.waitUntilReady();
      await queue.add(
        'reward',
        { key: 'same' },
        { jobId: 'reward', attempts: 2, backoff: { type: 'fixed', delay: 20 } },
      );
      await queue.close();
      queue = new Queue(name, { connection });
      const persisted = await queue.getJob('reward');
      expect(persisted).not.toBeNull();
      worker = new Worker(
        name,
        async (job) => {
          attempts++;
          effects.add(job.data.key);
          if (attempts === 1) throw Error('temporary_test_failure');
          return 'ok';
        },
        { connection },
      );
      await persisted!.waitUntilFinished(events, 10000);
      expect(attempts).toBe(2);
      expect(effects.size).toBe(1);
    } finally {
      await worker?.close();
      await events.close();
      await queue.obliterate({ force: true });
      await queue.close();
    }
  },
);
