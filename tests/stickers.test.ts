import { test, expect } from 'vitest';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { unpackStickers, StickerImports, Kernel, DiscordGateway } from '@dev/core';
import { testDatabase, manager } from './database.js';
function png(size = 320) {
  function chunk(name: string, data: Buffer) {
    const type = Buffer.from(name);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([head, type, data, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((size * 4 + 1) * size))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function zip(files: { name: string; data: Buffer }[]) {
  const parts: Buffer[] = [],
    records: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name),
      header = Buffer.alloc(30),
      record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(file.data), 14);
    header.writeUInt32LE(file.data.length, 18);
    header.writeUInt32LE(file.data.length, 22);
    header.writeUInt16LE(name.length, 26);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    header.copy(record, 8, 6, 26);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);
    parts.push(header, name, file.data);
    records.push(record, name);
    offset += header.length + name.length + file.data.length;
  }
  const central = Buffer.concat(records),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}
test('ZIP valida dimensões e conteúdo sem extrair para o disco', async () => {
  expect((await unpackStickers(zip([{ name: 'onda.png', data: png() }])))[0]?.name).toBe('onda');
  expect((await unpackStickers(zip([{ name: 'pequena.png', data: png(16) }]))).length).toBe(1);
  await expect(unpackStickers(Buffer.from('not zip'))).rejects.toMatchObject({ code: 'ZIP_INVALID' });
  expect(await unpackStickers(zip([{ name: 'texto.txt', data: Buffer.from('não importar') }]))).toEqual([]);
});
test('Fila persistente envia um por vez, respeita intervalo e retoma sem duplicar', async () => {
  const fixture = await testDatabase();
  try {
    const gateway = new DiscordGateway('fake', fixture.db);
    gateway.self = async () => manager.userId;
    gateway.context = async () => ({ permissions: ~0n }) as never;
    gateway.actor = async () => manager;
    const remote: { name: string; id: string }[] = [];
    let calls = 0;
    gateway.rest.get = async () => remote as never;
    gateway.rest.post = async (_route, options) => {
      calls++;
      const name = (options?.body as { name: string }).name;
      const sticker = { name, id: '123' };
      remote.push(sticker);
      if (calls === 1) throw { status: 503 };
      return sticker as never;
    };
    const imports = new StickerImports(new Kernel(fixture.db), gateway);
    const batch = await imports.create(
      manager,
      zip([
        { name: 'ola.png', data: png() },
        { name: 'tchau.png', data: png() },
      ]),
    );
    await imports.step(manager.guildId, batch.id);
    await imports.step(manager.guildId, batch.id);
    expect(calls).toBe(1);
    await imports.step(manager.guildId, batch.id, new Date(Date.now() + 600000));
    expect(calls).toBe(1);
    await imports.step(manager.guildId, batch.id, new Date(Date.now() + 700000));
    expect(calls).toBe(2);
    const row = await fixture.db.domainRecord.findUniqueOrThrow({
      where: { guildId_kind_key: { guildId: manager.guildId, kind: 'sticker_import', key: batch.id } },
    });
    expect(row.status).toBe('DONE');
    expect(JSON.stringify(row.data)).not.toContain('iVBOR');
    const audits = await fixture.db.auditLog.findMany();
    expect(JSON.stringify(audits)).not.toContain('iVBOR');
  } finally {
    await fixture.close();
  }
});
test('Pacote de emojis pequenos é convertido para 128px e enviado pela API de emojis', async () => {
  const fixture = await testDatabase();
  try {
    const gateway = new DiscordGateway('fake', fixture.db);
    gateway.self = async () => manager.userId;
    gateway.context = async () => ({ permissions: ~0n }) as never;
    gateway.actor = async () => manager;
    gateway.rest.get = async () => [] as never;
    let uploaded = false;
    gateway.rest.post = async (route, options) => {
      expect(route).toContain('/emojis');
      const image = (options?.body as { image: string }).image;
      const meta = await sharp(Buffer.from(image.split(',')[1]!, 'base64')).metadata();
      expect(meta.width).toBe(128);
      expect(meta.height).toBe(128);
      uploaded = true;
      return { id: '123' } as never;
    };
    const imports = new StickerImports(new Kernel(fixture.db), gateway);
    const batch = await imports.create(manager, zip([{ name: 'emoji.png', data: png(16) }]), 'emoji');
    await imports.step(manager.guildId, batch.id);
    expect(uploaded).toBe(true);
  } finally {
    await fixture.close();
  }
});
