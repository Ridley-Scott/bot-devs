import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { spawn } from 'node:child_process';
const pg = await PGlite.create();
const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 55440 });
const url = 'postgresql://postgres:postgres@127.0.0.1:55440/template1?connection_limit=1';
async function deploy() {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (b) => (output += b.toString()));
    child.stderr.on('data', (b) => (output += b.toString()));
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        console.log(output);
        resolve();
      } else reject(Error(output));
    });
  });
}
try {
  await server.start();
  await deploy();
  await deploy();
  const result = await pg.query(
    'SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name',
  );
  console.log(JSON.stringify(result.rows, null, 2));
  if (result.rows.some((r) => !r.finished_at)) throw Error('Migration incomplete');
} finally {
  await server.stop();
  await pg.close();
}
