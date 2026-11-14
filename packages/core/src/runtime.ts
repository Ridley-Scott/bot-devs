import 'dotenv/config';
import { z } from 'zod';
import { PrismaClient } from '@prisma/client';

export function database() {
  return new PrismaClient({ log: [] });
}
export function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Configure ${name} no arquivo .env.`);
  return value;
}
export function redisConnection() {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('REDIS_URL inválida.');
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}
export function apiConfig() {
  return z
    .object({ host: z.string(), port: z.coerce.number().int().min(1).max(65535) })
    .parse({ host: process.env.API_HOST ?? '127.0.0.1', port: process.env.API_PORT ?? 3000 });
}
