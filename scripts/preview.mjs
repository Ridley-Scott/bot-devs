import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import cookie from '@fastify/cookie';
import { registerPublic } from '../apps/api/dist/public.js';
const app = Fastify();
app.get('/workspace-font.ttf', async (_req, reply) =>
  reply
    .type('font/ttf')
    .send(await readFile(new URL('../apps/dashboard/workspace-font.ttf', import.meta.url))),
);
await app.register(cookie);
await registerPublic(app, {});
for (const [path, file, type] of [
  ['/', process.argv.includes('--public') ? 'public.html' : 'index.html', 'text/html'],
  ['/assistant.js', 'assistant.js', 'text/javascript'],
  ['/dashboard.js', 'dashboard.js', 'text/javascript'],
  ['/community-desk.js', 'community-desk.js', 'text/javascript'],
  ['/community-desk.css', 'community-desk.css', 'text/css'],
  ['/settings.js', 'settings.js', 'text/javascript'],
  ['/login.js', 'login.js', 'text/javascript'],
  ['/login', 'login.html', 'text/html'],
  ['/workspace.js', 'workspace.js', 'text/javascript'],
  ['/workspace.css', 'workspace.css', 'text/css'],
  ['/library-editor.js', 'library-editor.js', 'text/javascript'],
  ['/server-logs.js', 'server-logs.js', 'text/javascript'],
  ['/library.js', 'library.js', 'text/javascript'],
  ['/styles.css', 'styles.css', 'text/css'],
])
  app.get(path, async (_req, reply) =>
    reply
      .type(type)
      .send(
        await readFile(
          new URL(
            `../apps/dashboard/${path === '/' && _req.url.includes('demo=1') ? 'index.html' : file}`,
            import.meta.url,
          ),
          'utf8',
        ),
      ),
  );
app.get('/api/bootstrap', async () => ({ authenticated: false, oauthConfigured: false, modules: 12 }));
app.post('/auth/discord', async (_req, reply) =>
  reply.code(400).send({
    error: 'Esta prévia é visual. Para conectar o Discord, execute a API e configure as credenciais.',
  }),
);
await app.listen({ host: '127.0.0.1', port: 4173 });
console.log('Prévia local: http://127.0.0.1:4173');
