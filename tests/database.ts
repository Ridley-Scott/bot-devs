import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { PrismaClient } from '@prisma/client';
import { readFile, readdir } from 'node:fs/promises';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';

export async function testDatabase() {
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL);
    if (!url.pathname.toLowerCase().includes('test'))
      throw Error('TEST_DATABASE_URL deve apontar para um banco dedicado com test no nome.');
    const schema = `test_${randomUUID().replaceAll('-', '')}`;
    const client = new Client({ connectionString: url.href });
    await client.connect();
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    for (const dir of (await readdir('prisma/migrations', { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name)))
      await client.query(await readFile(`prisma/migrations/${dir.name}/migration.sql`, 'utf8'));
    url.searchParams.set('schema', schema);
    url.searchParams.set('connection_limit', '10');
    const db = new PrismaClient({ datasources: { db: { url: url.href } } });
    await db.$connect();
    return {
      db,
      close: async () => {
        await db.$disconnect();
        await client.query(`DROP SCHEMA "${schema}" CASCADE`);
        await client.end();
      },
    };
  }
  const pg = await PGlite.create();
  for (const dir of (await readdir('prisma/migrations', { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    await pg.exec(await readFile(`prisma/migrations/${dir.name}/migration.sql`, 'utf8'));
  }
  const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 55439 });
  await server.start();
  const db = new PrismaClient({
    datasources: {
      db: { url: 'postgresql://postgres:postgres@127.0.0.1:55439/template1?connection_limit=1' },
    },
  });
  await db.$connect();
  return {
    db,
    pg,
    close: async () => {
      await db.$disconnect();
      await server.stop();
      await pg.close();
    },
  };
}
export const manager = {
  guildId: '11111111111111111',
  userId: '22222222222222222',
  roles: [],
  manager: true,
  admin: true,
};
export const member = { ...manager, userId: '33333333333333333', manager: false, admin: false };
export const other = { ...member, userId: '44444444444444444' };
export const config = { channelId: '55555555555555555', cooldownSeconds: 0 };
export function draft(now: Date, overrides: Record<string, unknown> = {}) {
  return {
    title: 'Soma simples',
    statement: 'Quanto é dois mais dois?',
    category: 'Lógica',
    language: 'typescript',
    difficulty: 'FACIL',
    period: 'DAILY',
    mode: 'QUIZ',
    options: ['3', '4'],
    answer: '2',
    solution: '2 + 2 = 4',
    hints: ['Some duas unidades a dois.'],
    reward: 100,
    tests: [{ input: 'privado', expected: 'segredo', isPrivate: true }],
    closesAt: new Date(now.getTime() + 3600000).toISOString(),
    ...overrides,
  };
}
