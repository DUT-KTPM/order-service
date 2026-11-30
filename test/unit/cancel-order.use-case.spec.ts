import { CancelOrderUseCase } from '../../src/application/use-cases/cancel-order.use-case';
import { toOrderOutput } from '../../src/application/dto/order.output';
import { ITableGateway } from '../../src/application/ports/table.gateway.interface';
import { IUserGateway } from '../../src/application/ports/user.gateway.interface';
import { Order } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderRuleError } from '../../src/domain/errors/order-errors';
import { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';

const orderId = '00000000-0000-4000-8000-000000000001';
const tableId = '00000000-0000-4000-8000-000000000002';
const creatorId = '00000000-0000-4000-8000-000000000003';
const actorId = '00000000-0000-4000-8000-000000000004';
const checkoutId = '00000000-0000-4000-8000-000000000005';
const input = { orderId, expectedVersion: 5 };
const now = new Date('2026-11-29T01:00:00Z');
const cancelledAt = new Date('2026-11-30T01:00:00Z');

function sample(status = OrderStatus.OPEN, locked = false): Order {
  return Order.rehydrate({
    id: orderId,
    tableId,
    staffId: creatorId,
    status,
    version: 5,
    checkoutId: locked || status === OrderStatus.PAID ? checkoutId : null,
    createdAt: now,
    updatedAt: now,
    closedAt: status === OrderStatus.OPEN ? null : now,
    items: [
      OrderItem.create({
        id: actorId,
        productId: actorId,
        productName: 'Historical name',
        unitPrice: new Money(30000),
        quantity: 2,
      }),
    ],
  });
}

function copy(order: Order, version = order.version): Order {
  return Order.rehydrate({
    id: order.id,
    tableId: order.tableId,
    staffId: order.staffId,
    status: order.status,
    version,
    checkoutId: order.checkoutId,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    closedAt: order.closedAt,
    items: order.items,
  });
}

function setup(initial = sample()) {
  let stored = copy(initial);
  const orders: jest.Mocked<IOrderRepository> = {
    findById: jest.fn().mockImplementation(() => Promise.resolve(copy(stored))),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest
      .fn()
      .mockImplementation((order: Order, version: number | null) => {
        if (version !== stored.version)
          return Promise.reject(new OrderRuleError('VERSION_CONFLICT'));
        stored = copy(order, stored.version + 1);
        return Promise.resolve(copy(stored));
      }),
  };
  const tables: jest.Mocked<ITableGateway> = {
    occupy: jest.fn(),
    release: jest.fn().mockResolvedValue(true),
  };
  const users: jest.Mocked<IUserGateway> = {
    getAuthStatus: jest
      .fn()
      .mockResolvedValue({ id: actorId, role: 'STAFF', status: 'ACTIVE' }),
  };
  return {
    orders,
    tables,
    users,
    persisted: () => toOrderOutput(stored),
    cancel: new CancelOrderUseCase(orders, tables, users),
  };
}

describe('CancelOrderUseCase', () => {
  it('allows cancelling an empty OPEN order', async () => {
    const empty = Order.create({ id: orderId, tableId, staffId: creatorId });
    const ctx = setup(empty);
    await expect(
      ctx.cancel.execute({ orderId, expectedVersion: 1 }, actorId),
    ).resolves.toMatchObject({
      status: OrderStatus.CANCELLED,
      items: [],
      totalAmount: 0,
      version: 2,
    });
    expect(ctx.tables.release).toHaveBeenCalledWith(tableId, orderId);
  });
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(cancelledAt);
  });
  afterEach(() => jest.useRealTimers());

  it('persists CANCELLED before releasing exactly the order’s table/owner, retaining snapshots and creator', async () => {
    const ctx = setup();
    const before = ctx.persisted();
    ctx.tables.release.mockImplementation((table, owner) => {
      expect([table, owner]).toEqual([tableId, orderId]);
      expect(ctx.persisted().status).toBe(OrderStatus.CANCELLED);
      return Promise.resolve(true);
    });
    const output = await ctx.cancel.execute(input, actorId);
    expect(output).toMatchObject({
      status: OrderStatus.CANCELLED,
      version: 6,
      closedAt: cancelledAt.toISOString(),
      updatedAt: cancelledAt.toISOString(),
      staffId: creatorId,
    });
    expect(output.items).toEqual(before.items);
    expect(output.totalAmount).toBe(before.totalAmount);
    expect(ctx.orders.save).toHaveBeenCalledWith(expect.any(Order), 5);
    expect(output).toEqual(ctx.persisted());
    expect(ctx.tables.occupy).not.toHaveBeenCalled();
  });

  it('replays using the original stale version without another save or timestamp/version change', async () => {
    const ctx = setup();
    const first = await ctx.cancel.execute(input, actorId);
    jest.setSystemTime(new Date('2026-11-30T02:00:00Z'));
    await expect(ctx.cancel.execute(input, actorId)).resolves.toEqual(first);
    expect(ctx.orders.save).toHaveBeenCalledTimes(1);
    expect(ctx.tables.release).toHaveBeenCalledTimes(2);
  });

  it('treats released=false as a successful no-op when the table is already free or belongs to another order', async () => {
    const ctx = setup(sample(OrderStatus.CANCELLED));
    ctx.tables.release.mockResolvedValue(false);
    await expect(
      ctx.cancel.execute({ ...input, expectedVersion: 1 }, actorId),
    ).resolves.toEqual(ctx.persisted());
    expect(ctx.orders.save).not.toHaveBeenCalled();
    expect(ctx.tables.release).toHaveBeenCalledWith(tableId, orderId);
  });

  it('keeps CANCELLED when Table fails and allows a later explicit retry to release without saving again', async () => {
    const ctx = setup();
    ctx.tables.release.mockRejectedValueOnce(
      new Error('private upstream error'),
    );
    await expect(ctx.cancel.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: {
        orderId,
        dependency: 'table',
        manualReconciliationRequired: true,
      },
    });
    const committed = ctx.persisted();
    expect(committed.status).toBe(OrderStatus.CANCELLED);
    await expect(ctx.cancel.execute(input, actorId)).resolves.toEqual(
      committed,
    );
    expect(ctx.orders.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    [sample(OrderStatus.PAID), input, 'ORDER_ALREADY_PAID'],
    [sample(OrderStatus.OPEN, true), input, 'CHECKOUT_IN_PROGRESS'],
    [sample(), { ...input, expectedVersion: 4 }, 'VERSION_CONFLICT'],
  ])(
    'rejects state/lock/version conflicts without writes or release',
    async (initial, command, code) => {
      const ctx = setup(initial);
      const before = ctx.persisted();
      await expect(ctx.cancel.execute(command, actorId)).rejects.toMatchObject({
        code,
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.tables.release).not.toHaveBeenCalled();
      expect(ctx.persisted()).toEqual(before);
    },
  );

  it.each([
    [new OrderRuleError('VERSION_CONFLICT'), 'VERSION_CONFLICT'],
    [new Error('commit outcome unknown'), 'DEPENDENCY_UNAVAILABLE'],
  ])(
    'does not release or automatically retry after a failed save',
    async (error, code) => {
      const ctx = setup();
      const before = ctx.persisted();
      ctx.orders.save.mockRejectedValue(error);
      const attempt = ctx.cancel.execute(input, actorId);
      await expect(attempt).rejects.toMatchObject({ code });
      if (code === 'DEPENDENCY_UNAVAILABLE')
        await expect(attempt).rejects.toMatchObject({
          details: { orderId, manualReconciliationRequired: true },
        });
      expect(ctx.orders.save).toHaveBeenCalledTimes(1);
      expect(ctx.tables.release).not.toHaveBeenCalled();
      expect(ctx.persisted()).toEqual(before);
    },
  );

  it.each(['MANAGER', 'LOCKED', 'MISSING', 'UNAVAILABLE'])(
    'denies %s before reading or mutating the order',
    async (account) => {
      const ctx = setup(sample(OrderStatus.CANCELLED));
      if (account === 'MANAGER')
        ctx.users.getAuthStatus.mockResolvedValue({
          id: actorId,
          role: 'MANAGER',
          status: 'ACTIVE',
        });
      if (account === 'LOCKED')
        ctx.users.getAuthStatus.mockResolvedValue({
          id: actorId,
          role: 'STAFF',
          status: 'LOCKED',
        });
      if (account === 'MISSING')
        ctx.users.getAuthStatus.mockResolvedValue(null);
      if (account === 'UNAVAILABLE')
        ctx.users.getAuthStatus.mockRejectedValue(new Error('timeout'));
      const codes = {
        MANAGER: 'FORBIDDEN',
        LOCKED: 'ACCOUNT_LOCKED',
        MISSING: 'UNAUTHORIZED',
        UNAVAILABLE: 'DEPENDENCY_UNAVAILABLE',
      };
      await expect(ctx.cancel.execute(input, actorId)).rejects.toMatchObject({
        code: codes[account as keyof typeof codes],
      });
      expect(ctx.orders.findById).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.tables.release).not.toHaveBeenCalled();
    },
  );

  it.each([
    { orderId: 'invalid' },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedVersion: 2147483648 },
  ])(
    'validates input %j even on an already cancelled order',
    async (invalid) => {
      const ctx = setup(sample(OrderStatus.CANCELLED));
      await expect(
        ctx.cancel.execute({ ...input, ...invalid }, actorId),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(ctx.users.getAuthStatus).not.toHaveBeenCalled();
      expect(ctx.tables.release).not.toHaveBeenCalled();
    },
  );

  it('reports missing/read-failed orders before save or release', async () => {
    const ctx = setup();
    ctx.orders.findById
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('read failed'));
    await expect(ctx.cancel.execute(input, actorId)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    await expect(ctx.cancel.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
    expect(ctx.orders.save).not.toHaveBeenCalled();
    expect(ctx.tables.release).not.toHaveBeenCalled();
  });
});
