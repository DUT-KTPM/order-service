import { GetOrderUseCase } from '../../src/application/use-cases/get-order.use-case';
import { GetActiveOrderUseCase } from '../../src/application/use-cases/get-active-order.use-case';
import { ListOrdersUseCase } from '../../src/application/use-cases/list-orders.use-case';
import { ListOrdersInput } from '../../src/application/dto/list-orders.input';
import {
  IUserGateway,
  UserAuthStatus,
} from '../../src/application/ports/user.gateway.interface';
import { Order } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';

const orderId = '00000000-0000-4000-8000-000000000001';
const tableId = '00000000-0000-4000-8000-000000000002';
const creatorId = '00000000-0000-4000-8000-000000000003';
const actorId = '00000000-0000-4000-8000-000000000004';

function setup() {
  const order = Order.create({ id: orderId, tableId, staffId: creatorId });
  const orders: jest.Mocked<IOrderRepository> = {
    findById: jest.fn().mockResolvedValue(order),
    findOpenByTableId: jest.fn().mockResolvedValue(order),
    findPage: jest.fn().mockResolvedValue({ orders: [order], total: 1 }),
    save: jest.fn(),
  };
  const users: jest.Mocked<IUserGateway> = {
    getAuthStatus: jest
      .fn()
      .mockResolvedValue({ id: actorId, role: 'STAFF', status: 'ACTIVE' }),
  };
  return {
    order,
    orders,
    users,
    get: new GetOrderUseCase(orders, users),
    active: new GetActiveOrderUseCase(orders, users),
    list: new ListOrdersUseCase(orders, users),
  };
}
type Context = ReturnType<typeof setup>;
type Operation = 'get' | 'active' | 'list';
const operations: Operation[] = ['get', 'active', 'list'];
function execute(ctx: Context, operation: Operation) {
  if (operation === 'get') return ctx.get.execute({ orderId }, actorId);
  if (operation === 'active') return ctx.active.execute({ tableId }, actorId);
  return ctx.list.execute({}, actorId);
}

describe('Application order queries', () => {
  it('still exposes a checkout-locked OPEN order as active, while hiding its key', async () => {
    const ctx = setup();
    ctx.order.addItem(
      OrderItem.create({
        id: actorId,
        productId: actorId,
        productName: 'Coffee',
        unitPrice: new Money(30000),
        quantity: 1,
      }),
    );
    ctx.order.prepareCheckout(actorId, ctx.order.version);
    await expect(
      ctx.active.execute({ tableId }, actorId),
    ).resolves.toMatchObject({
      id: orderId,
      status: OrderStatus.OPEN,
      isCheckingOut: true,
    });
    expect(await ctx.active.execute({ tableId }, actorId)).not.toHaveProperty(
      'checkoutId',
    );
    expect(ctx.orders.save).not.toHaveBeenCalled();
  });
  it.each(['STAFF', 'MANAGER'] as const)(
    'allows current ACTIVE %s to read another creator’s orders',
    async (role) => {
      const ctx = setup();
      ctx.users.getAuthStatus.mockResolvedValue({
        id: actorId,
        role,
        status: 'ACTIVE',
      });
      for (const operation of operations)
        await expect(execute(ctx, operation)).resolves.toBeDefined();
      expect(await ctx.get.execute({ orderId }, actorId)).toMatchObject({
        id: orderId,
        staffId: creatorId,
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it('returns snapshots without the internal checkout key and without mutating the aggregate', async () => {
    const ctx = setup();
    ctx.order.cancel();
    const output = await ctx.get.execute({ orderId }, actorId);
    expect(output).toMatchObject({
      status: OrderStatus.CANCELLED,
      totalAmount: 0,
    });
    expect(output).not.toHaveProperty('checkoutId');
    expect(typeof output.closedAt).toBe('string');
    expect(ctx.orders.findById).toHaveBeenCalledWith(orderId);
  });

  it('distinguishes a missing detail from the absence of an OPEN order for a table', async () => {
    const ctx = setup();
    ctx.orders.findById.mockResolvedValue(null);
    ctx.orders.findOpenByTableId.mockResolvedValue(null);
    await expect(ctx.get.execute({ orderId }, actorId)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });
    await expect(ctx.active.execute({ tableId }, actorId)).resolves.toBeNull();
    expect(ctx.orders.findOpenByTableId).toHaveBeenCalledWith(tableId);
  });

  it('applies pagination defaults and returns total separately from the page length', async () => {
    const ctx = setup();
    ctx.orders.findPage.mockResolvedValue({ orders: [ctx.order], total: 45 });
    const output = await ctx.list.execute({}, actorId);
    expect(ctx.orders.findPage).toHaveBeenCalledWith({ page: 1, limit: 20 });
    expect(output).toMatchObject({ page: 1, limit: 20, total: 45 });
    expect(output.orders).toHaveLength(1);
  });

  it('delegates filtering/pagination to the repository and preserves its ordered page', async () => {
    const ctx = setup();
    const other = Order.create({ id: actorId, tableId, staffId: creatorId });
    ctx.orders.findPage.mockResolvedValue({
      orders: [other, ctx.order],
      total: 10,
    });
    const input = { tableId, status: OrderStatus.OPEN, page: 2, limit: 2 };
    const output = await ctx.list.execute(input, actorId);
    expect(ctx.orders.findPage).toHaveBeenCalledWith(input);
    expect(output.orders.map((order) => order.id)).toEqual([actorId, orderId]);
  });

  it('returns an empty page while retaining total and requested pagination', async () => {
    const ctx = setup();
    ctx.orders.findPage.mockResolvedValue({ orders: [], total: 4 });
    await expect(
      ctx.list.execute({ page: 3, limit: 20 }, actorId),
    ).resolves.toEqual({ orders: [], page: 3, limit: 20, total: 4 });
  });

  it.each([
    { page: 0 },
    { page: 1.5 },
    { page: 2147483648 },
    { page: null },
    { limit: 0 },
    { limit: 101 },
    { limit: 1.5 },
    { limit: null },
    { status: 'UNKNOWN' },
    { tableId: 'invalid' },
  ])('rejects invalid query %j before dependencies', async (input) => {
    const ctx = setup();
    await expect(
      ctx.list.execute(input as ListOrdersInput, actorId),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(ctx.users.getAuthStatus).not.toHaveBeenCalled();
    expect(ctx.orders.findPage).not.toHaveBeenCalled();
  });

  it('accepts maximum pagination values without an unsafe offset calculation', async () => {
    const ctx = setup();
    await ctx.list.execute({ page: 2147483647, limit: 100 }, actorId);
    expect(ctx.orders.findPage).toHaveBeenCalledWith({
      page: 2147483647,
      limit: 100,
    });
  });

  it('validates lookup identities before dependencies', async () => {
    const ctx = setup();
    await expect(
      ctx.get.execute({ orderId: 'invalid' }, actorId),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      ctx.active.execute({ tableId: 'invalid' }, actorId),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    for (const operation of operations) {
      const invalidActor =
        operation === 'get'
          ? ctx.get.execute({ orderId }, 'bad')
          : operation === 'active'
            ? ctx.active.execute({ tableId }, 'bad')
            : ctx.list.execute({}, 'bad');
      await expect(invalidActor).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }
    expect(ctx.users.getAuthStatus).not.toHaveBeenCalled();
  });

  describe.each(operations)(
    '%s authorization and dependency failures',
    (operation) => {
      it.each([
        [null, 'UNAUTHORIZED'],
        [{ id: actorId, role: 'STAFF', status: 'LOCKED' }, 'ACCOUNT_LOCKED'],
        [{ id: actorId, role: 'UNKNOWN', status: 'ACTIVE' }, 'FORBIDDEN'],
        [
          { id: creatorId, role: 'STAFF', status: 'ACTIVE' },
          'DEPENDENCY_UNAVAILABLE',
        ],
        [
          { id: actorId, role: 'STAFF', status: 'UNKNOWN' },
          'DEPENDENCY_UNAVAILABLE',
        ],
      ])('fails closed for account %j', async (account, code) => {
        const ctx = setup();
        ctx.users.getAuthStatus.mockResolvedValue(
          account as UserAuthStatus | null,
        );
        await expect(execute(ctx, operation)).rejects.toMatchObject({ code });
        expect(ctx.orders.findById).not.toHaveBeenCalled();
        expect(ctx.orders.findOpenByTableId).not.toHaveBeenCalled();
        expect(ctx.orders.findPage).not.toHaveBeenCalled();
      });

      it('does not read orders when User is unavailable', async () => {
        const ctx = setup();
        ctx.users.getAuthStatus.mockRejectedValue(
          new Error('private upstream error'),
        );
        await expect(execute(ctx, operation)).rejects.toMatchObject({
          code: 'DEPENDENCY_UNAVAILABLE',
          details: { dependency: 'user' },
        });
        expect(ctx.orders.findById).not.toHaveBeenCalled();
        expect(ctx.orders.findOpenByTableId).not.toHaveBeenCalled();
        expect(ctx.orders.findPage).not.toHaveBeenCalled();
      });

      it('maps read failure without reporting a partial mutation', async () => {
        const ctx = setup();
        ctx.orders.findById.mockRejectedValue(new Error('private DB error'));
        ctx.orders.findOpenByTableId.mockRejectedValue(
          new Error('private DB error'),
        );
        ctx.orders.findPage.mockRejectedValue(new Error('private DB error'));
        await expect(execute(ctx, operation)).rejects.toMatchObject({
          code: 'DEPENDENCY_UNAVAILABLE',
          details: { dependency: 'order-repository' },
        });
        expect(ctx.orders.save).not.toHaveBeenCalled();
      });
    },
  );
});
