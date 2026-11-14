import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Kernel, admin, confirm } from './kernel.js';
import { requireThat, snowflake, type Actor } from './schemas.js';
export const shopSchema = z
  .object({
    name: z.string().min(2).max(80),
    type: z.enum(['TITLE', 'COLOR', 'FRAME', 'ROLE']),
    value: z.string().min(1).max(80),
    price: z.number().int().min(0).max(1000000),
    stock: z.number().int().min(0).max(1000000).default(100),
    perUserLimit: z.number().int().min(1).max(100).default(1),
    durationHours: z.number().int().min(1).max(8760).optional(),
  })
  .strict()
  .refine((d) => d.type !== 'ROLE' || snowflake.safeParse(d.value).success, 'Cargo inválido.');
export type ShopItem = z.infer<typeof shopSchema>;
export type InventoryItem = {
  itemId: string;
  name: string;
  type: ShopItem['type'];
  value: string;
  buyer: string;
  used: boolean;
};
export class EconomyService {
  constructor(readonly kernel: Kernel) {}
  async balance(a: Actor) {
    return this.kernel.run(a, async (ctx) => ({
      coins: (await ctx.account()).coins,
      currency: 'DevCoins',
      realMoney: false,
    }));
  }
  async statement(a: Actor) {
    return this.kernel.run(a, (ctx) =>
      ctx.tx.ledgerEntry.findMany({
        where: { guildId: a.guildId, userId: a.userId, metric: 'coins' },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    );
  }
  async daily(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      const day = new Intl.DateTimeFormat('en-CA', {
        timeZone: ctx.config.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(ctx.now);
      return ctx.credit(a.userId, 'coins', 50, `daily:${a.userId}:${day}`, 'Recompensa diária');
    });
  }
  async adjust(a: Actor, userId: string, amount: number, reason: string, requestId: string) {
    admin(a);
    snowflake.parse(userId);
    z.string().min(10).max(500).parse(reason);
    return this.kernel.run(a, (ctx) =>
      ctx.credit(userId, 'coins', amount, `coins-admin:${requestId}`, reason),
    );
  }
  async catalog(a: Actor) {
    return this.kernel.run(a, (ctx) => ctx.list<ShopItem>('shop_item', { status: 'ACTIVE' }));
  }
  async item(a: Actor, action: string, input: unknown, id?: string, confirmed = false) {
    admin(a);
    confirm(confirmed);
    return this.kernel.run(a, async (ctx) => {
      if (action === 'item-remover') {
        const row = await ctx.must<ShopItem>('shop_item', id ?? '');
        return ctx.put('shop_item', row.key, row.data, { status: 'DISABLED' });
      }
      const data = shopSchema.parse(input);
      if (action === 'item-editar') {
        requireThat(id, 'INVALID', 'Informe o item.');
        await ctx.must('shop_item', id);
      }
      const key = id ?? randomUUID();
      return ctx.put('shop_item', key, data, { status: 'ACTIVE' });
    });
  }
  async buy(a: Actor, itemId: string, requestId: string, recipient = a.userId) {
    snowflake.parse(recipient);
    return this.kernel.run(a, async (ctx) => {
      const purchaseKey = `${a.userId}:${requestId}`;
      const previous = await ctx.get<{
        itemId: string;
        recipient: string;
        inventoryId: string;
        price: number;
      }>('purchase', purchaseKey, false);
      if (previous) {
        requireThat(
          previous.data.itemId === itemId && previous.data.recipient === recipient,
          'IDEMPOTENCY_CONFLICT',
          'Compra repetida com parâmetros diferentes.',
        );
        return previous.data;
      }
      const row = await ctx.must<ShopItem>('shop_item', itemId),
        item = row.data;
      requireThat(row.status === 'ACTIVE' && item.stock > 0, 'OUT_OF_STOCK', 'Item indisponível.');
      const owned = await ctx.list<InventoryItem>(
        'inventory',
        { userId: recipient, status: 'ACTIVE' },
        10000,
      );
      requireThat(
        owned.filter((i) => i.data.itemId === itemId && (!i.expiresAt || i.expiresAt > ctx.now)).length <
          item.perUserLimit,
        'ITEM_LIMIT',
        'Limite deste item atingido.',
      );
      if (recipient !== a.userId) {
        const since = new Date(ctx.now.getTime() - 86400000);
        const gifts = await ctx.list<{ recipient: string }>(
          'purchase',
          { userId: a.userId, createdAt: { gte: since } },
          10000,
        );
        requireThat(
          gifts.filter((p) => p.data.recipient !== a.userId).length < 3,
          'GIFT_LIMIT',
          'Limite de três presentes por 24 horas.',
        );
      }
      await ctx.credit(a.userId, 'coins', -item.price, `purchase:${purchaseKey}`, 'Compra na loja');
      item.stock--;
      await ctx.put('shop_item', itemId, item);
      const inventoryId = randomUUID();
      await ctx.put(
        'inventory',
        inventoryId,
        {
          itemId,
          name: item.name,
          type: item.type,
          value: item.value,
          buyer: a.userId,
          used: false,
        } satisfies InventoryItem,
        {
          userId: recipient,
          status: 'ACTIVE',
          expiresAt: item.durationHours ? new Date(ctx.now.getTime() + item.durationHours * 3600000) : null,
        },
      );
      const purchase = { itemId, recipient, inventoryId, price: item.price };
      await ctx.put('purchase', purchaseKey, purchase, { userId: a.userId });
      await ctx.emit(
        'shop.purchased',
        { ...purchase, userId: a.userId },
        `purchased:${a.guildId}:${purchaseKey}`,
      );
      return purchase;
    });
  }
  async inventory(a: Actor) {
    return this.kernel.run(a, (ctx) => ctx.list<InventoryItem>('inventory', { userId: a.userId }));
  }
  async use(a: Actor, id: string) {
    return this.kernel.run(a, async (ctx) => {
      const item = await ctx.must<InventoryItem>('inventory', id);
      requireThat(item.userId === a.userId, 'FORBIDDEN', 'Item pertence a outro membro.');
      requireThat(
        item.status === 'ACTIVE' && (!item.expiresAt || item.expiresAt > ctx.now),
        'EXPIRED',
        'Item expirado ou indisponível.',
      );
      item.data.used = true;
      await ctx.put('inventory', id, item.data);
      if (item.data.type === 'TITLE')
        await ctx.put(
          'profile_title',
          a.userId,
          { title: item.data.value, inventoryId: id },
          { userId: a.userId, expiresAt: item.expiresAt },
        );
      if (item.data.type === 'FRAME' || item.data.type === 'COLOR')
        await ctx.put(
          'profile_cosmetic',
          `${a.userId}:${item.data.type}`,
          { value: item.data.value, inventoryId: id },
          { userId: a.userId, expiresAt: item.expiresAt },
        );
      return { status: 'APPLIED', type: item.data.type };
    });
  }
  async expire(a: Actor) {
    return this.kernel.run(a, async (ctx) => {
      for (const item of await ctx.list<InventoryItem>(
        'inventory',
        { status: 'ACTIVE', expiresAt: { lte: ctx.now } },
        1000,
      )) {
        await ctx.put('inventory', item.key, item.data, { status: 'EXPIRED' });
        for (const kind of ['profile_title', 'profile_cosmetic'])
          for (const profile of await ctx.list<{ inventoryId?: string }>(kind, { userId: item.userId! }))
            if (profile.data.inventoryId === item.key)
              await ctx.put(kind, profile.key, {}, { status: 'EXPIRED' });
        await ctx.emit(
          'inventory.item_expired',
          { userId: item.userId, inventoryId: item.key, type: item.data.type, value: item.data.value },
          `expired:${item.id}`,
        );
      }
    });
  }
}
