import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { requireThat } from '@dev/core';
import { z } from 'zod';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const cookies = { secure: true, httpOnly: true, sameSite: 'lax' as const, path: '/' };
const legal = {
  termos: [
    'Termos de serviço',
    [
      'Quem oferece o serviço',
      'Scott apresenta projetos de bots e painéis personalizados. Contato de atendimento e privacidade: scott.d3v no Discord. Este site não é afiliado ao Discord ou à Loritta.',
    ],
    [
      'Como os projetos funcionam',
      'O site apresenta possibilidades para comunidades, jogos, atendimento, eventos e equipes. O escopo, preço, prazo, suporte, hospedagem e condições de cancelamento de cada projeto são definidos por escrito antes da contratação. As demonstrações não representam uma contratação automática nem promessa de funcionalidades não acordadas.',
    ],
    [
      'Contas e acesso',
      'O login usa o Discord. Entrar no site público não libera um painel. O responsável pelo projeto define os cargos autorizados na instância do cliente; as permissões são verificadas novamente no servidor. Cada cliente deve proteger sua conta e avisar sobre acessos indevidos.',
    ],
    [
      'Uso permitido',
      'Utilize apenas arquivos que você tem direito de usar. É proibido usar o serviço para spam, assédio, fraude, invasão, distribuição de malware ou conteúdo ilícito, ou para violar os termos do Discord. Limites de arquivos, vagas e permissões do Discord se aplicam.',
    ],
    [
      'Disponibilidade e segurança',
      'Podem ocorrer manutenção, falhas e alterações de serviços de terceiros. Não há garantia de disponibilidade contínua ou de proteção absoluta. Backups e medidas de acesso reduzem riscos; credenciais de clientes não devem ser enviadas pelo site público.',
    ],
    [
      'Suspensão, cancelamento e direitos',
      'Abusos podem resultar em restrição de acesso, com informação ao responsável quando viável. Pagamentos, entregas, rescisão, reembolso e eventual direito de arrependimento seguem o acordo do projeto e a legislação aplicável; estes termos não afastam direitos legais do consumidor.',
    ],
    [
      'Alterações e contato',
      'As condições podem ser atualizadas com indicação da nova versão. Mudanças materiais de um contrato dependem das condições nele acordadas. Dúvidas, reclamações e pedidos relacionados a dados: scott.d3v no Discord. Versão de 14/11/2026.',
    ],
  ],
  privacidade: [
    'Política de privacidade',
    [
      'Responsável e contato',
      'Scott é o responsável pela operação apresentada neste site. Para perguntas sobre dados pessoais ou para exercer seus direitos, entre em contato com scott.d3v no Discord. Nos projetos de clientes, o papel de cada responsável pelo tratamento e as instruções de operação devem constar no acordo do projeto.',
    ],
    [
      'Quais dados são tratados',
      'O login trata seu identificador Discord e os dados necessários à verificação da identidade. Os painéis consultam associação ao servidor, cargos e permissões. Conforme os módulos utilizados, o banco pode guardar configurações, atividades, XP, moedas virtuais, ações de moderação, registros de auditoria, tickets e solicitações de IA. Arquivos enviados para importação ficam na fila até processamento ou cancelamento. Não solicitamos sua senha do Discord.',
    ],
    [
      'Finalidades e bases legais',
      'Os dados são utilizados para autenticar, controlar acesso, executar funcionalidades solicitadas, prestar suporte e investigar falhas ou abusos. Conforme a operação e a relação com o usuário, podem se aplicar execução de contrato ou procedimentos preliminares, cumprimento de obrigação legal e legítimo interesse devidamente avaliado. Consentimento é solicitado quando necessário, como no envio expressamente confirmado de texto à IA.',
    ],
    [
      'Cookies e registros técnicos',
      'Cookies essenciais mantêm a autenticação e a verificação do login. Não usamos cookies de publicidade nem ferramentas de rastreamento comercial neste site. Sessões têm expiração e vínculo ao navegador. A infraestrutura de hospedagem e proteção pode tratar IP, horários e informações técnicas para entregar e proteger o serviço.',
    ],
    [
      'Terceiros e transferências',
      'Discord participa da autenticação e recebe mensagens, emojis ou figurinhas publicados por módulos solicitados. A hospedagem e o banco processam os dados necessários à operação. Ao enviar uma pergunta ao auxiliar configurado, o TokenBypass API recebe o texto e o contexto recente da conversa. Contagens de diagnóstico só são incluídas quando selecionadas por um administrador. As conversas são armazenadas vinculadas ao usuário e ao servidor, com acesso separado por conta; a chave cadastrada pelo dono é criptografada no servidor e não é exibida aos visitantes. Esses fornecedores podem operar no exterior, conforme seus termos e mecanismos de proteção aplicáveis. Não comercializamos dados pessoais.',
    ],
    [
      'Retenção e exclusão',
      'Sessões do painel expiram em até duas horas, com limite de 15 minutos de inatividade. O login público expira em até duas horas. Arquivos processados com sucesso são retirados da fila; arquivos pendentes ou pausados podem permanecer até conclusão ou cancelamento. Os demais registros são mantidos enquanto necessários às finalidades e às condições do projeto, inclusive obrigações legais ou defesa de direitos. O prazo de rotação dos backups deve ser definido na operação de cada projeto; um pedido de exclusão considera também os ciclos de backup e deveres legais.',
    ],
    [
      'Seus direitos',
      'Conforme a LGPD e observadas as condições legais, você pode solicitar confirmação de tratamento, acesso, correção, informações sobre compartilhamento, anonimização, bloqueio ou eliminação de dados desnecessários ou tratados irregularmente, portabilidade quando aplicável, revogação de consentimento e revisão de decisões automatizadas. Pode apresentar reclamação à ANPD. Podemos verificar sua identidade antes de atender um pedido, sem solicitar sua senha.',
    ],
    [
      'Segurança e atualizações',
      'Utilizamos HTTPS, controle de acesso, verificação de cargos e medidas de proteção de sessão. Nenhuma medida elimina todos os riscos. Informe suspeitas pelo contato acima. Esta política será atualizada quando o tratamento mudar. Versão de 14/11/2026.',
    ],
  ],
};
export async function registerPublic(app: FastifyInstance, db: PrismaClient) {
  for (const [url, file, type] of [
    ['/site', 'public.html', 'text/html'],
    ['/public.css', 'public.css', 'text/css'],
    ['/public.js', 'public.js', 'text/javascript'],
  ] as const)
    app.get(url, async (_req, reply) =>
      reply.type(type).send(await readFile(new URL(`../../dashboard/${file}`, import.meta.url), 'utf8')),
    );
  for (const [slug, [title, ...sections]] of Object.entries(legal))
    app.get(`/${slug}`, async (_req, reply) =>
      reply
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Scott Studio</title><link rel="stylesheet" href="/public.css"></head><body><header><a class="logo" href="/">S<span>·</span> Scott Studio</a><a href="/">Voltar ao site ↗</a></header><main class="legal"><p class="eyebrow">TRANSPARÊNCIA</p><h1>${title}</h1>${sections.map(([heading, text]) => `<section><h2>${heading}</h2><p>${text}</p></section>`).join('')}<footer><a href="/termos">Termos de serviço</a><a href="/privacidade">Privacidade</a><a href="/#contato">Contato: scott.d3v</a></footer></main></body></html>`,
        ),
    );
  app.get('/site/info', async () => ({ panelUrl: process.env.PUBLIC_URL ?? '/', contact: 'scott.d3v' }));
  const origin = process.env.PUBLIC_SITE_URL;
  const sessionName = '__Host-scott_site';
  app.get('/site/session', async (req) => {
    const token = req.cookies[sessionName];
    if (!token) return { authenticated: false };
    const row = await db.oAuthSession.findUnique({ where: { id: hash(token) } });
    return row &&
      row.userId.startsWith('site:') &&
      row.expiresAt > new Date() &&
      row.csrf.endsWith(`.${hash(req.headers['user-agent'] ?? '')}`)
      ? { authenticated: true, csrf: row.csrf }
      : { authenticated: false };
  });
  app.post('/site/login', async (req, reply) => {
    requireThat(origin && req.headers.origin === origin, 'CSRF', 'Origem inválida.');
    requireThat(
      process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET,
      'NOT_CONFIGURED',
      'Login temporariamente indisponível.',
    );
    const state = secret();
    await db.oAuthSession.create({
      data: {
        id: hash(state),
        userId: 'site-state',
        csrf: hash(req.headers['user-agent'] ?? ''),
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    reply.setCookie('__Host-site_state', state, { ...cookies, maxAge: 600 });
    return {
      url: `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: process.env.DISCORD_CLIENT_ID!, redirect_uri: `${origin}/site/callback`, scope: 'identify', response_type: 'code', state })}`,
    };
  });
  app.get('/site/callback', async (req, reply) => {
    const query = z.object({ code: z.string().max(300), state: z.string().max(100) }).parse(req.query);
    const cookie = req.cookies['__Host-site_state'] ?? '';
    requireThat(
      Boolean(cookie) && timingSafeEqual(Buffer.from(hash(cookie)), Buffer.from(hash(query.state))),
      'CSRF',
      'Login inválido.',
    );
    const used = await db.oAuthSession.deleteMany({
      where: {
        id: hash(query.state),
        userId: 'site-state',
        csrf: hash(req.headers['user-agent'] ?? ''),
        expiresAt: { gt: new Date() },
      },
    });
    requireThat(used.count === 1, 'CSRF', 'Login expirado.');
    const response = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID!,
        client_secret: process.env.DISCORD_CLIENT_SECRET!,
        grant_type: 'authorization_code',
        code: query.code,
        redirect_uri: `${origin}/site/callback`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    requireThat(response.ok, 'AUTH_FAILED', 'Não foi possível entrar com Discord.');
    const token = z.object({ access_token: z.string() }).parse(await response.json());
    const identity = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: `Bearer ${token.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    requireThat(identity.ok, 'AUTH_FAILED', 'Não foi possível confirmar sua conta.');
    const user = z.object({ id: z.string().regex(/^\d{17,20}$/) }).parse(await identity.json());
    const value = secret();
    await db.oAuthSession.create({
      data: {
        id: hash(value),
        userId: `site:${user.id}`,
        csrf: `${secret()}.${hash(req.headers['user-agent'] ?? '')}`,
        expiresAt: new Date(Date.now() + 7200000),
      },
    });
    reply
      .clearCookie('__Host-site_state', cookies)
      .setCookie(sessionName, value, { ...cookies, maxAge: 7200 });
    return reply.redirect('/');
  });
  app.post('/site/logout', async (req, reply) => {
    requireThat(origin && req.headers.origin === origin, 'CSRF', 'Origem inválida.');
    const token = req.cookies[sessionName];
    if (token)
      await db.oAuthSession.deleteMany({
        where: {
          id: hash(token),
          userId: { startsWith: 'site:' },
          csrf: String(req.headers['x-csrf-token'] ?? ''),
        },
      });
    reply.clearCookie(sessionName, cookies);
    return { ok: true };
  });
}
