import Fastify from 'fastify';
import { DomainError, friendlyError } from '@dev/core';
import { z } from 'zod';

export function buildApi(checkDependencies: () => Promise<void>) {
  const app = Fastify({
    logger: false,
    bodyLimit: 32768,
    trustProxy: process.env.NODE_ENV === 'production' ? ['loopback', 'linklocal', 'uniquelocal'] : false,
  });
  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/ready', async (_req, reply) => {
    try {
      await checkDependencies();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
  app.setErrorHandler((error, _req, reply) => {
    const httpStatus = (error as { statusCode?: number }).statusCode;
    const status =
      error instanceof DomainError
        ? error.code === 'UNAUTHENTICATED'
          ? 401
          : ['FORBIDDEN', 'PANEL_FORBIDDEN', 'CSRF'].includes(error.code)
            ? 403
            : 400
        : error instanceof z.ZodError
          ? 400
          : httpStatus && httpStatus >= 400 && httpStatus < 500
            ? httpStatus
            : 500;
    return reply.code(status).send({
      code: error instanceof DomainError ? error.code : undefined,
      error: status === 429 ? 'Muitas requisições. Aguarde antes de tentar novamente.' : friendlyError(error),
    });
  });
  return app;
}
