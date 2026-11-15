import yauzl from 'yauzl';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { PermissionFlagsBits as P, Routes } from 'discord.js';
import { Kernel, toJson, admin } from './kernel.js';
import { requireThat, friendlyError, DomainError, type Actor } from './schemas.js';
import type { DiscordGateway } from './discord.js';
export type StickerFile = { name: string; data?: string; status: string; error?: string; stickerId?: string };
type ImportData = { actorId: string; items: StickerFile[]; attempts: number; target?: 'emoji' | 'sticker' };
export function unpackStickers(buffer: Buffer): Promise<StickerFile[]> {
  requireThat(buffer.length <= 10 * 1024 * 1024, 'ZIP_LIMIT', 'ZIP acima de 10 MB.');
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip)
        return reject(new DomainError('ZIP_INVALID', 'O arquivo ZIP está inválido ou incompleto.'));
      const items: StickerFile[] = [];
      let total = 0,
        entries = 0;
      const fail = (error: unknown) => {
        zip.close();
        reject(error);
      };
      zip.on('error', fail);
      zip.on('end', () => resolve(items));
      zip.on('entry', (entry: yauzl.Entry) => {
        try {
          requireThat(++entries <= 200, 'ZIP_LIMIT', 'O ZIP contém arquivos demais.');
          requireThat(
            !entry.fileName.includes('..') &&
              !entry.fileName.startsWith('/') &&
              !(entry.generalPurposeBitFlag & 1),
            'ZIP_INVALID',
            'ZIP contém caminho inválido ou arquivo protegido por senha.',
          );
          if (/\/$/.test(entry.fileName) || !/\.(png|apng|gif|jpg|jpeg|webp)$/i.test(entry.fileName))
            return zip.readEntry();
          requireThat(
            items.length < 50 &&
              entry.uncompressedSize <= 1024 * 1024 &&
              (total += entry.uncompressedSize) <= 20 * 1024 * 1024,
            'ZIP_LIMIT',
            'Use até 50 imagens de no máximo 1 MB cada, total de 20 MB.',
          );
          zip.openReadStream(entry, (error, stream) => {
            if (error || !stream) return fail(error);
            let size = 0;
            const chunks: Buffer[] = [];
            stream.on('error', fail);
            stream.on('data', (chunk: Buffer) => {
              size += chunk.length;
              if (size > 1024 * 1024) {
                stream.destroy();
                fail(new Error('ZIP_LIMIT'));
              } else chunks.push(chunk);
            });
            stream.on('end', () => {
              try {
                const data = Buffer.concat(chunks);
                const name = entry.fileName
                  .split('/')
                  .at(-1)!
                  .replace(/\.[^.]+$/, '')
                  .replace(/[^\p{L}\p{N}_ -]/gu, '')
                  .slice(0, 18)
                  .padEnd(2, '_');
                items.push({ name, data: data.toString('base64'), status: 'PENDING' });
                zip.readEntry();
              } catch (error) {
                fail(error);
              }
            });
          });
        } catch (error) {
          fail(error);
        }
      });
      zip.readEntry();
    });
  });
}
export class StickerImports {
  constructor(
    readonly kernel: Kernel,
    readonly discord: DiscordGateway,
  ) {}
  async permission(a: Actor) {
    admin(a);
    const me = await this.discord.context(a.guildId, await this.discord.self());
    requireThat(
      me.permissions & (P.CreateGuildExpressions | P.Administrator),
      'FORBIDDEN',
      'O bot precisa da permissão Criar expressões.',
    );
  }
  async create(a: Actor, zip: Buffer, target: 'emoji' | 'sticker' = 'sticker') {
    await this.permission(a);
    const items = await unpackStickers(zip);
    requireThat(items.length, 'ZIP_EMPTY', 'Inclua imagens PNG, APNG ou GIF de 320 × 320 no ZIP.');
    return this.kernel.run(a, async (ctx) => {
      requireThat(
        (await ctx.list('sticker_import', { status: { in: ['ACTIVE', 'PAUSED'] } })).length === 0,
        'IMPORT_ACTIVE',
        'Aguarde ou cancele a importação atual.',
      );
      const id = randomUUID();
      await ctx.tx.domainRecord.create({
        data: {
          guildId: a.guildId,
          kind: 'sticker_import',
          key: id,
          data: toJson({ actorId: a.userId, items, attempts: 0, target }),
          status: 'ACTIVE',
          expiresAt: new Date(0),
        },
      });
      await ctx.audit('stickers.import.created', id, null, { total: items.length });
      return { id, total: items.length };
    });
  }
  async step(guildId: string, id: string, now = new Date()) {
    const db = this.kernel.db;
    const lease = await db.domainRecord.updateMany({
      where: { guildId, kind: 'sticker_import', key: id, status: 'ACTIVE', expiresAt: { lte: now } },
      data: { expiresAt: new Date(now.getTime() + 120000) },
    });
    if (!lease.count) return;
    const row = await db.domainRecord.findUniqueOrThrow({
      where: { guildId_kind_key: { guildId, kind: 'sticker_import', key: id } },
    });
    const data = row.data as unknown as ImportData;
    const index = data.items.findIndex((item) => item.status === 'PENDING');
    if (index < 0) return;
    const item = data.items[index]!;
    let status = 'ACTIVE',
      delay = 5000;
    try {
      const actor = await this.discord.actor(guildId, data.actorId);
      await this.permission(actor);
      const rawName = `${item.name}_${id.slice(0, 8)}${index}`.slice(0, 30);
      const name = data.target === 'emoji' ? rawName.replace(/[^a-zA-Z0-9_]/g, '_') : rawName;
      const route = data.target === 'emoji' ? Routes.guildEmojis(guildId) : Routes.guildStickers(guildId);
      const existing = (await this.discord.rest.get(route)) as {
        id: string;
        name: string;
      }[];
      const prior = existing.find((sticker) => sticker.name === name);
      let sticker = prior;
      if (!sticker) {
        const raw = Buffer.from(item.data!, 'base64');
        const metadata = await sharp(raw, { animated: true, limitInputPixels: 16000000 })
          .metadata()
          .catch(() => {
            throw new DomainError(
              'IMAGE_INVALID',
              'Não foi possível ler esta imagem. Use PNG, JPG, WebP ou GIF válido.',
            );
          });
        requireThat((metadata.pages ?? 1) <= 150, 'IMAGE_LIMIT', 'Animação com quadros demais.');
        const size = data.target === 'emoji' ? 128 : 320;
        const animated = (metadata.pages ?? 1) > 1;
        const apng = metadata.format === 'png' && raw.includes(Buffer.from('acTL'));
        requireThat(
          !apng || (data.target !== 'emoji' && metadata.width === 320 && metadata.height === 320),
          'APNG_SIZE',
          'Para preservar a animação APNG, use figurinha de 320 × 320; para emoji animado, use GIF.',
        );
        if (data.target !== 'emoji' && animated)
          requireThat(
            (metadata.delay ?? []).reduce((a, b) => a + b, 0) <= 5000,
            'ANIMATION_LIMIT',
            'Figurinhas animadas devem ter até cinco segundos.',
          );
        const image = sharp(raw, { animated: true, limitInputPixels: 16000000 }).resize(size, size, {
          fit: 'contain',
          background: '#00000000',
        });
        const encoded = apng
          ? raw
          : await (animated ? image.gif({ effort: 7 }) : image.png({ palette: true, effort: 7 })).toBuffer();
        requireThat(
          encoded.length <= (data.target === 'emoji' ? 256 : 512) * 1024,
          'IMAGE_LIMIT',
          'A imagem convertida excede o limite do Discord; reduza a animação.',
        );
        sticker = (await this.discord.rest.post(
          route,
          data.target === 'emoji'
            ? {
                body: {
                  name: name.replace(/[^a-zA-Z0-9_]/g, '_'),
                  image: `data:image/${animated ? 'gif' : 'png'};base64,${encoded.toString('base64')}`,
                },
              }
            : {
                appendToFormData: true,
                body: { name, description: '', tags: '🙂' },
                files: [{ key: 'file', name: `${name}.${animated ? 'gif' : 'png'}`, data: encoded }],
                reason: 'Importação pelo painel',
              },
        )) as { id: string; name: string };
      }
      item.stickerId = sticker.id;
      item.status = 'DONE';
      delete item.data;
      data.attempts = 0;
    } catch (error) {
      const external = error as { code?: number | string; status?: number };
      if ((external.status === 429 || (external.status ?? 0) >= 500) && ++data.attempts <= 5)
        delay = Math.min(300000, 15000 * 2 ** data.attempts);
      else if (
        external.code === 30008 ||
        external.code === 30039 ||
        external.code === 'FORBIDDEN' ||
        external.status === 403
      ) {
        status = 'PAUSED';
        item.error = 'Sem vagas ou permissão. Cancele e importe o restante após corrigir.';
      } else {
        item.status = 'FAILED';
        item.error = friendlyError(error);
        delete item.data;
        data.attempts = 0;
      }
    }
    if (!data.items.some((item) => item.status === 'PENDING')) status = 'DONE';
    await db.domainRecord.updateMany({
      where: { id: row.id, status: 'ACTIVE' },
      data: { data: toJson(data), status, expiresAt: new Date(Date.now() + delay) },
    });
  }
}
