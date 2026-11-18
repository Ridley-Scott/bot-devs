import sharp from 'sharp';
import { z } from 'zod';
import { requireThat } from './schemas.js';

export const libraryUploadSchema = z
  .object({ name: z.string().min(1).max(180), data: z.string().max(11_200_000) })
  .strict();
export type LibraryUpload = z.infer<typeof libraryUploadSchema>;
export type LibraryPhoto = { name: string; mime: string; data: string; bytes: number };

export async function prepareLibraryPhotos(input: unknown): Promise<LibraryPhoto[]> {
  const uploads = z.array(libraryUploadSchema).max(2).parse(input);
  const buffers = uploads.map((upload) => {
    requireThat(
      /\.(png|jpe?g|webp|gif)$/i.test(upload.name),
      'INVALID_IMAGE',
      'Use fotos PNG, JPG, WebP ou GIF.',
    );
    const raw = upload.data.replace(/^data:image\/[a-z+]+;base64,/i, '');
    requireThat(/^[A-Za-z0-9+/]*={0,2}$/.test(raw), 'INVALID_IMAGE', 'Dados da foto inválidos.');
    return Buffer.from(raw, 'base64');
  });
  requireThat(
    buffers.every((b) => b.length > 0) && buffers.reduce((n, b) => n + b.length, 0) <= 8 * 1024 * 1024,
    'IMAGE_LIMIT',
    'Envie até 2 fotos, com no máximo 8 MB no total.',
  );
  const result: LibraryPhoto[] = [];
  for (const [index, buffer] of buffers.entries()) {
    const options = { limitInputPixels: 16_000_000, failOn: 'error' as const };
    const meta = await sharp(buffer, options)
      .metadata()
      .catch(() => null);
    requireThat(
      meta &&
        ['png', 'jpeg', 'webp', 'gif'].includes(meta.format ?? '') &&
        meta.width &&
        meta.height &&
        meta.width * meta.height <= 16_000_000,
      'INVALID_IMAGE',
      'Foto inválida ou maior que 16 megapixels.',
    );
    // Re-encode the first frame, discard metadata and never store SVG/HTML or remote URLs.
    const data = await sharp(buffer, options)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    result.push({
      name: `foto-${index + 1}.webp`,
      mime: 'image/webp',
      data: data.toString('base64'),
      bytes: data.length,
    });
  }
  requireThat(
    result.reduce((n, p) => n + p.bytes, 0) <= 7 * 1024 * 1024,
    'IMAGE_LIMIT',
    'As fotos otimizadas excedem o limite de envio. Reduza a resolução.',
  );
  return result;
}

export async function downloadLibraryPhoto(
  url: string,
  fetcher: typeof fetch = fetch,
): Promise<LibraryUpload> {
  const u = new URL(url);
  requireThat(
    u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      ['cdn.discordapp.com', 'media.discordapp.net'].includes(u.hostname) &&
      u.pathname.startsWith('/attachments/') &&
      /\.(png|jpe?g|webp|gif)$/i.test(decodeURIComponent(u.pathname)),
    'FILE_SOURCE',
    'Use uma foto anexada ao Discord.',
  );
  const response = await fetcher(u.href, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  requireThat(response.ok && response.body, 'FILE_UNAVAILABLE', 'Não foi possível baixar a foto.');
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      requireThat(size <= 8 * 1024 * 1024, 'IMAGE_LIMIT', 'A foto excede 8 MB.');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return {
    name: decodeURIComponent(u.pathname.split('/').at(-1)!),
    data: Buffer.concat(chunks).toString('base64'),
  };
}
