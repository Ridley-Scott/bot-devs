import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
const app = Fastify();
for (const [path, file, type] of [
  ['/', 'index.html', 'text/html'],
  ['/dashboard.js', 'dashboard.js', 'text/javascript'],
  ['/settings.js', 'settings.js', 'text/javascript'],
  ['/login.js', 'login.js', 'text/javascript'],
  ['/login', 'login.html', 'text/html'],
  ['/styles.css', 'styles.css', 'text/css'],
])
  app.get(path, async (_req, reply) =>
    reply.type(type).send(await readFile(new URL(`../apps/dashboard/${file}`, import.meta.url), 'utf8')),
  );
app.get('/api/bootstrap', async () => ({ authenticated: false, oauthConfigured: false, modules: 12 }));
app.post('/auth/discord', async (_req, reply) =>
  reply.code(400).send({
    error: 'Esta prévia é visual. Para conectar o Discord, execute a API e configure as credenciais.',
  }),
);
await app.listen({ host: '127.0.0.1', port: 4173 });
console.log('Prévia local: http://127.0.0.1:4173');
