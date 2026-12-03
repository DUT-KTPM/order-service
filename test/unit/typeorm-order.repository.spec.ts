import {
  In,
  QueryFailedError,
  type DataSource,
  type EntityManager,
} from 'typeorm';
import { Order } from '../../src/domain/entities/order';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OpenOrderConflictError } from '../../src/domain/errors/open-order-conflict.error';
import { OrderIdentityConflictError } from '../../src/domain/errors/order-identity-conflict.error';
import { OrderItemOrmEntity } from '../../src/infrastructure/persistence/entities/order-item.orm-entity';
import { OrderOrmEntity } from '../../src/infrastructure/persistence/entities/order.orm-entity';
import { OrderMapper } from '../../src/infrastructure/persistence/mappers/order.mapper';
import { TypeOrmOrderRepository } from '../../src/infrastructure/persistence/repositories/typeorm-order.repository';

const firstId = '00000000-0000-4000-8000-000000000001';
const secondId = '00000000-0000-4000-8000-000000000002';
const tableId = '00000000-0000-4000-8000-000000000003';
const staffId = '00000000-0000-4000-8000-000000000004';
const checkoutId = '00000000-0000-4000-8000-000000000005';
const instant = new Date('2026-12-03T01:00:00Z');

function order(id: string): OrderOrmEntity {
  return {
    id,
    tableId,
    staffId,
    status: OrderStatus.OPEN,
    version: 2,
    checkoutId: null,
    createdAt: instant,
    updatedAt: instant,
    closedAt: null,
  };
}

function item(id: string, orderId: string): OrderItemOrmEntity {
  return {
    id,
    orderId,
    productId: id,
    productName: 'Coffee',
    unitPrice: '30000',
    quantity: 2,
  };
}

function setup() {
  const lookup = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
  };
  const orderRows = {
    count: jest.fn(),
    find: jest.fn(),
    insert: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn().mockReturnValue(lookup),
  };
  const itemRows = { find: jest.fn(), insert: jest.fn(), delete: jest.fn() };
  const manager = {
    getRepository: jest.fn((entity: unknown) =>
      entity === OrderOrmEntity ? orderRows : itemRows,
    ),
  };
  const transaction = jest.fn(
    (_isolation: string, read: (manager: EntityManager) => Promise<unknown>) =>
      read(manager as unknown as EntityManager),
  );
  const source = {
    transaction,
    getRepository: jest.fn().mockReturnValue({
      createQueryBuilder: jest.fn().mockReturnValue(lookup),
    }),
  } as unknown as DataSource;
  return {
    reads: new TypeOrmOrderRepository(source),
    lookup,
    transaction,
    orderRows,
    itemRows,
    outsideTransaction: source.getRepository,
  };
}

describe('TypeOrmOrderRepository reads', () => {
  it('rehydrates a locked OPEN order with items and excludes other statuses from the lookup', async () => {
    const ctx = setup();
    ctx.lookup.getOne.mockResolvedValue({
      ...order(firstId),
      checkoutId,
      items: [item(secondId, firstId)],
    });
    const result = await ctx.reads.findOpenByTableId(tableId);
    expect(ctx.lookup.where).toHaveBeenCalledWith({
      tableId,
      status: OrderStatus.OPEN,
    });
    expect(ctx.lookup.leftJoinAndSelect).toHaveBeenCalledWith(
      'orders.items',
      'items',
    );
    expect(result?.isCheckingOut).toBe(true);
    expect(result?.calculateTotal().amount).toBe(60000);
  });

  it('looks up by order id and distinguishes a missing order from an empty order', async () => {
    const ctx = setup();
    ctx.lookup.getOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...order(firstId), items: [] });
    await expect(ctx.reads.findById(firstId)).resolves.toBeNull();
    expect(ctx.lookup.where).toHaveBeenLastCalledWith({ id: firstId });
    const result = await ctx.reads.findById(firstId);
    expect(result?.id).toBe(firstId);
    expect(result?.items).toEqual([]);
  });

  it('paginates orders with a stable tie breaker and batches only the page items', async () => {
    const ctx = setup();
    ctx.orderRows.count.mockResolvedValue(5);
    ctx.orderRows.find.mockResolvedValue([order(secondId), order(firstId)]);
    ctx.itemRows.find.mockResolvedValue([
      item(tableId, secondId),
      item(staffId, secondId),
    ]);
    const where = { tableId, status: OrderStatus.OPEN };
    const page = await ctx.reads.findPage({ ...where, page: 2, limit: 2 });

    expect(ctx.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(ctx.orderRows.count).toHaveBeenCalledWith({ where });
    expect(ctx.orderRows.find).toHaveBeenCalledWith({
      where,
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: 2,
      take: 2,
    });
    expect(ctx.itemRows.find).toHaveBeenCalledTimes(1);
    expect(ctx.itemRows.find).toHaveBeenCalledWith({
      where: { orderId: In([secondId, firstId]) },
      order: { id: 'ASC' },
    });
    expect(page.total).toBe(5);
    expect(page.orders.map((entry) => [entry.id, entry.items.length])).toEqual([
      [secondId, 2],
      [firstId, 0],
    ]);
  });

  it('returns an empty page with its filtered total when the offset is past the end', async () => {
    const ctx = setup();
    ctx.orderRows.count.mockResolvedValue(4);
    await expect(ctx.reads.findPage({ page: 3, limit: 2 })).resolves.toEqual({
      orders: [],
      total: 4,
    });
    expect(ctx.orderRows.count).toHaveBeenCalledWith({ where: {} });
    expect(ctx.orderRows.find).not.toHaveBeenCalled();
    expect(ctx.itemRows.find).not.toHaveBeenCalled();
  });

  it('rejects an unsafe total instead of reporting a rounded count', async () => {
    const ctx = setup();
    ctx.orderRows.count.mockResolvedValue(Number.MAX_SAFE_INTEGER + 1);
    await expect(ctx.reads.findPage({ page: 1, limit: 20 })).rejects.toThrow(
      'Order count exceeds the supported range',
    );
    expect(ctx.orderRows.find).not.toHaveBeenCalled();
  });
});

describe('TypeOrmOrderRepository writes', () => {
  it('inserts a new empty order with its original ID and initial version', async () => {
    const ctx = setup();
    const candidate = Order.create({ id: firstId, tableId, staffId }, instant);
    ctx.lookup.getOne.mockResolvedValue({
      ...order(firstId),
      version: 1,
      items: [],
    });

    const saved = await ctx.reads.save(candidate, null);

    expect(ctx.transaction).toHaveBeenCalledWith(
      'READ COMMITTED',
      expect.any(Function),
    );
    expect(ctx.orderRows.insert).toHaveBeenCalledWith(
      expect.objectContaining({ id: firstId, version: 1 }),
    );
    expect(ctx.orderRows.update).not.toHaveBeenCalled();
    expect(ctx.itemRows.delete).not.toHaveBeenCalled();
    expect(ctx.itemRows.insert).not.toHaveBeenCalled();
    expect(ctx.outsideTransaction).not.toHaveBeenCalled();
    expect(saved).not.toBe(candidate);
    expect(saved.version).toBe(1);
  });

  it('checks version before replacing only this order’s lines and returns the reloaded aggregate', async () => {
    const ctx = setup();
    const line = item(secondId, firstId);
    const candidate = OrderMapper.toDomain({
      ...order(firstId),
      items: [line],
    });
    candidate.updateItemQuantity(secondId, 3);
    const snapshot = { ...line, quantity: 3 };
    ctx.lookup.getOne.mockResolvedValue({
      ...order(firstId),
      version: 3,
      items: [snapshot],
    });

    const saved = await ctx.reads.save(candidate, 2);

    expect(ctx.orderRows.update).toHaveBeenCalledWith(
      { id: firstId, version: 2 },
      expect.objectContaining({ version: expect.any(Function) }),
    );
    const [, update] = ctx.orderRows.update.mock.calls[0] as [
      unknown,
      { version: () => string },
    ];
    expect(update.version()).toBe('"version" + 1');
    expect(ctx.itemRows.delete).toHaveBeenCalledWith({ orderId: firstId });
    expect(ctx.itemRows.insert).toHaveBeenCalledWith([snapshot]);
    const calls = [
      ctx.orderRows.update,
      ctx.itemRows.delete,
      ctx.itemRows.insert,
      ctx.lookup.getOne,
    ].map((method) => method.mock.invocationCallOrder[0]);
    expect(calls).toEqual([...calls].sort((a, b) => a - b));
    expect(ctx.outsideTransaction).not.toHaveBeenCalled();
    expect(saved.version).toBe(3);
    expect(saved.items[0].quantity).toBe(3);
    expect(candidate.version).toBe(2);
  });

  it('saves removal of the last line without inserting a replacement', async () => {
    const ctx = setup();
    const candidate = OrderMapper.toDomain({
      ...order(firstId),
      items: [item(secondId, firstId)],
    });
    candidate.removeItem(secondId);
    ctx.lookup.getOne.mockResolvedValue({
      ...order(firstId),
      version: 3,
      items: [],
    });

    const saved = await ctx.reads.save(candidate, 2);

    expect(ctx.itemRows.delete).toHaveBeenCalledWith({ orderId: firstId });
    expect(ctx.itemRows.insert).not.toHaveBeenCalled();
    expect(saved.items).toEqual([]);
    expect(saved.version).toBe(3);
  });

  it('rejects a stale update before touching items', async () => {
    const ctx = setup();
    ctx.orderRows.update.mockResolvedValue({ affected: 0 });
    const candidate = OrderMapper.toDomain({ ...order(firstId), items: [] });

    await expect(ctx.reads.save(candidate, 2)).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });

    expect(ctx.itemRows.delete).not.toHaveBeenCalled();
    expect(ctx.itemRows.insert).not.toHaveBeenCalled();
    expect(ctx.lookup.getOne).not.toHaveBeenCalled();
  });

  it('lets an item failure reject the transaction callback instead of completing the save', async () => {
    const ctx = setup();
    const failure = new Error('item insert failed');
    ctx.itemRows.insert.mockRejectedValue(failure);
    const candidate = OrderMapper.toDomain({
      ...order(firstId),
      items: [item(secondId, firstId)],
    });

    await expect(ctx.reads.save(candidate, 2)).rejects.toBe(failure);

    expect(ctx.orderRows.update).toHaveBeenCalledTimes(1);
    expect(ctx.itemRows.delete).toHaveBeenCalledTimes(1);
    expect(ctx.lookup.getOne).not.toHaveBeenCalled();
  });

  it.each([
    ['orders_pkey', OrderIdentityConflictError],
    ['uq_orders_open_table', OpenOrderConflictError],
  ] as const)(
    'translates the %s constraint violation',
    async (constraint, ConflictError) => {
      const ctx = setup();
      const failure = new QueryFailedError(
        'INSERT',
        [],
        Object.assign(new Error(), { code: '23505', constraint }),
      );
      ctx.orderRows.insert.mockRejectedValue(failure);
      const candidate = Order.create(
        { id: firstId, tableId, staffId },
        instant,
      );

      await expect(ctx.reads.save(candidate, null)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect(ctx.itemRows.insert).not.toHaveBeenCalled();
    },
  );

  it('does not treat a duplicate item ID as a duplicate order ID', async () => {
    const ctx = setup();
    const failure = new QueryFailedError(
      'INSERT',
      [],
      Object.assign(new Error(), {
        code: '23505',
        constraint: 'order_items_pkey',
      }),
    );
    ctx.itemRows.insert.mockRejectedValue(failure);
    const candidate = OrderMapper.toDomain({
      ...order(firstId),
      items: [item(secondId, firstId)],
    });

    await expect(ctx.reads.save(candidate, 2)).rejects.toBe(failure);
  });
});
