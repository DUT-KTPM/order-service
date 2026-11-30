import { CreateOrderUseCase } from '../../src/application/use-cases/create-order.use-case';
import { OrderApplicationError } from '../../src/application/errors/order-application.error';
import { ITableGateway } from '../../src/application/ports/table.gateway.interface';
import { IUserGateway } from '../../src/application/ports/user.gateway.interface';
import { Order } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderValidationError } from '../../src/domain/errors/order-errors';
import { OpenOrderConflictError } from '../../src/domain/errors/open-order-conflict.error';
import { OrderIdentityConflictError } from '../../src/domain/errors/order-identity-conflict.error';
import { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';

const input = {
  orderId: 'b2789e78-e4c9-4a65-a671-8526bd430360',
  tableId: '12875908-161b-4c42-8ddb-96e5d8104fb6',
};
const actorId = 'f17a45b4-b835-496b-bb48-1cdc9f9caa6e';
const otherId = 'a99ca219-7da6-4f75-a71b-1fd487585df0';
const now = new Date('2026-11-29T01:00:00Z');

function storedOrder(
  status = OrderStatus.OPEN,
  tableId = input.tableId,
  staffId = actorId,
): Order {
  const paid = status === OrderStatus.PAID;
  return Order.rehydrate({
    id: input.orderId,
    tableId,
    staffId,
    status,
    version: 7,
    checkoutId: paid ? otherId : null,
    createdAt: now,
    updatedAt: now,
    closedAt: status === OrderStatus.OPEN ? null : now,
    items: paid
      ? [
          OrderItem.create({
            id: otherId,
            productId: otherId,
            productName: 'Tên đã ghi nhận',
            unitPrice: new Money(30000),
            quantity: 2,
          }),
        ]
      : [],
  });
}

function setup() {
  const orders: jest.Mocked<IOrderRepository> = {
    findById: jest.fn(),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest.fn(),
  };
  const tables: jest.Mocked<ITableGateway> = {
    occupy: jest.fn(),
    release: jest.fn(),
  };
  const users: jest.Mocked<IUserGateway> = { getAuthStatus: jest.fn() };
  orders.findById.mockResolvedValue(null);
  orders.save.mockImplementation((order) => Promise.resolve(order));
  tables.occupy.mockResolvedValue(undefined);
  users.getAuthStatus.mockResolvedValue({
    id: actorId,
    role: 'STAFF',
    status: 'ACTIVE',
  });
  const useCase = new CreateOrderUseCase(orders, tables, users);
  return { orders, tables, users, useCase };
}

describe('CreateOrderUseCase', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
  });
  afterEach(() => jest.useRealTimers());

  it('checks current user, looks up the stable ID, occupies, then inserts an empty OPEN order', async () => {
    const { orders, tables, users, useCase } = setup();
    const calls: string[] = [];
    users.getAuthStatus.mockImplementation(() => {
      calls.push('auth');
      return Promise.resolve({ id: actorId, role: 'STAFF', status: 'ACTIVE' });
    });
    orders.findById.mockImplementation(() => {
      calls.push('lookup');
      return Promise.resolve(null);
    });
    tables.occupy.mockImplementation(() => {
      calls.push('occupy');
      return Promise.resolve();
    });
    orders.save.mockImplementation((order, expectedVersion) => {
      calls.push('insert');
      expect(expectedVersion).toBeNull();
      return Promise.resolve(order);
    });

    const output = await useCase.execute(input, actorId);
    expect(calls).toEqual(['auth', 'lookup', 'occupy', 'insert']);
    expect(tables.occupy).toHaveBeenCalledWith(input.tableId, input.orderId);
    expect(output).toEqual({
      created: true,
      order: {
        id: input.orderId,
        tableId: input.tableId,
        staffId: actorId,
        status: OrderStatus.OPEN,
        version: 1,
        isCheckingOut: false,
        items: [],
        totalAmount: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        closedAt: null,
      },
    });
    expect(output.order).not.toBeInstanceOf(Order);
    expect(output.order).not.toHaveProperty('checkoutId');
  });

  it('returns the persisted result instead of assuming its candidate is the saved object', async () => {
    const { orders, useCase } = setup();
    orders.save.mockResolvedValue(storedOrder());
    expect((await useCase.execute(input, actorId)).order.version).toBe(7);
  });

  it('uses the verified actor argument rather than an arbitrary staffId in input data', async () => {
    const { useCase } = setup();
    const untrustedInput = { ...input, staffId: otherId };
    const output = await useCase.execute(untrustedInput, actorId);
    expect(output.order.staffId).toBe(actorId);
  });

  it.each([OrderStatus.OPEN, OrderStatus.PAID, OrderStatus.CANCELLED])(
    'replays an existing %s order before occupy/save without recreating it',
    async (status) => {
      const { orders, tables, useCase } = setup();
      orders.findById.mockResolvedValue(storedOrder(status));
      const output = await useCase.execute(input, actorId);
      expect(output.created).toBe(false);
      expect(output.order.status).toBe(status);
      expect(output.order.version).toBe(7);
      if (status === OrderStatus.PAID) {
        expect(output.order.items[0]).toMatchObject({
          productName: 'Tên đã ghi nhận',
          unitPrice: 30000,
          quantity: 2,
          subtotal: 60000,
        });
        expect(output.order.totalAmount).toBe(60000);
      }
      expect(tables.occupy).not.toHaveBeenCalled();
      expect(orders.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    [otherId, actorId],
    [input.tableId, otherId],
  ])(
    'rejects stable-ID reuse with a different table or staff (%#)',
    async (tableId, staffId) => {
      const { orders, tables, useCase } = setup();
      orders.findById.mockResolvedValue(
        storedOrder(OrderStatus.OPEN, tableId, staffId),
      );
      await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_REUSED',
        details: null,
      });
      expect(tables.occupy).not.toHaveBeenCalled();
      expect(orders.save).not.toHaveBeenCalled();
    },
  );

  it('matches UUID identity case-insensitively on replay', async () => {
    const { orders, tables, useCase } = setup();
    orders.findById.mockResolvedValue(storedOrder());
    const output = await useCase.execute(
      {
        orderId: input.orderId.toUpperCase(),
        tableId: input.tableId.toUpperCase(),
      },
      actorId.toUpperCase(),
    );
    expect(output.created).toBe(false);
    expect(tables.occupy).not.toHaveBeenCalled();
  });

  it.each([
    [
      { id: actorId, role: 'MANAGER' as const, status: 'ACTIVE' as const },
      'FORBIDDEN',
    ],
    [
      { id: actorId, role: 'STAFF' as const, status: 'LOCKED' as const },
      'ACCOUNT_LOCKED',
    ],
    [null, 'UNAUTHORIZED'],
    [
      { id: otherId, role: 'STAFF' as const, status: 'ACTIVE' as const },
      'DEPENDENCY_UNAVAILABLE',
    ],
  ] as const)(
    'rejects an unauthorized current account before accessing orders (%#)',
    async (account, code) => {
      const { orders, tables, users, useCase } = setup();
      users.getAuthStatus.mockResolvedValue(account);
      await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
        code,
      });
      expect(orders.findById).not.toHaveBeenCalled();
      expect(tables.occupy).not.toHaveBeenCalled();
      expect(orders.save).not.toHaveBeenCalled();
    },
  );

  it('fails closed when User is unavailable, without exposing the underlying error', async () => {
    const { orders, tables, users, useCase } = setup();
    users.getAuthStatus.mockRejectedValue(
      new Error('private dependency diagnostic'),
    );
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'user' },
      message: 'A required dependency is unavailable',
    });
    expect(orders.findById).not.toHaveBeenCalled();
    expect(tables.occupy).not.toHaveBeenCalled();
  });

  it('validates IDs before external calls', async () => {
    const { orders, tables, users, useCase } = setup();
    await expect(
      useCase.execute({ ...input, tableId: 'invalid' }, actorId),
    ).rejects.toBeInstanceOf(OrderValidationError);
    expect(users.getAuthStatus).not.toHaveBeenCalled();
    expect(orders.findById).not.toHaveBeenCalled();
    expect(tables.occupy).not.toHaveBeenCalled();
  });

  it('does not occupy if the initial order lookup fails', async () => {
    const { orders, tables, useCase } = setup();
    orders.findById.mockRejectedValue(new Error('private SQL diagnostic'));
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { orderId: input.orderId, dependency: 'order-repository' },
    });
    expect(tables.occupy).not.toHaveBeenCalled();
    expect(orders.save).not.toHaveBeenCalled();
  });

  it.each(['TABLE_NOT_FOUND', 'TABLE_INACTIVE', 'TABLE_OCCUPIED'] as const)(
    'preserves the expected table failure %s without saving',
    async (code) => {
      const { orders, tables, useCase } = setup();
      tables.occupy.mockRejectedValue(new OrderApplicationError(code));
      await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
        code,
      });
      expect(orders.save).not.toHaveBeenCalled();
    },
  );

  it('reports an ambiguous occupy for manual reconciliation with the same orderId', async () => {
    const { orders, tables, useCase } = setup();
    tables.occupy.mockRejectedValue(new Error('timeout'));
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: {
        orderId: input.orderId,
        dependency: 'table',
        manualReconciliationRequired: true,
      },
    });
    expect(orders.save).not.toHaveBeenCalled();
    expect(tables.occupy).toHaveBeenCalledTimes(1);
  });

  it('reports an ambiguous save instead of assuming rollback or automatically retrying', async () => {
    const { orders, tables, useCase } = setup();
    orders.save.mockRejectedValue(new Error('commit result unknown'));
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: {
        orderId: input.orderId,
        dependency: 'order-repository',
        manualReconciliationRequired: true,
      },
    });
    expect(tables.occupy).toHaveBeenCalledTimes(1);
    expect(orders.save).toHaveBeenCalledTimes(1);
  });

  it('reads the winning insert after an identity conflict and replays its current terminal state', async () => {
    const { orders, tables, useCase } = setup();
    orders.findById
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedOrder(OrderStatus.CANCELLED));
    orders.save.mockRejectedValue(new OrderIdentityConflictError());
    const output = await useCase.execute(input, actorId);
    expect(output.created).toBe(false);
    expect(output.order.status).toBe(OrderStatus.CANCELLED);
    expect(orders.findById).toHaveBeenCalledTimes(2);
    expect(tables.occupy).toHaveBeenCalledTimes(1);
    expect(orders.save).toHaveBeenCalledTimes(1);
  });

  it('rejects mismatched payload after a competing insert without returning the other actor data', async () => {
    const { orders, useCase } = setup();
    orders.findById
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        storedOrder(OrderStatus.OPEN, input.tableId, otherId),
      );
    orders.save.mockRejectedValue(new OrderIdentityConflictError());
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      details: null,
    });
  });

  it.each(['missing', 'unavailable'] as const)(
    'reports an unresolved identity conflict when reread is %s',
    async (mode) => {
      const { orders, useCase } = setup();
      orders.findById.mockResolvedValueOnce(null);
      if (mode === 'missing') orders.findById.mockResolvedValueOnce(null);
      else orders.findById.mockRejectedValueOnce(new Error('read failed'));
      orders.save.mockRejectedValue(new OrderIdentityConflictError());
      await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { manualReconciliationRequired: true },
      });
    },
  );

  it('translates the partial-unique OPEN-table conflict and leaves reconciliation explicit', async () => {
    const { orders, useCase } = setup();
    orders.save.mockRejectedValue(new OpenOrderConflictError());
    await expect(useCase.execute(input, actorId)).rejects.toMatchObject({
      code: 'TABLE_OCCUPIED',
      details: { orderId: input.orderId, manualReconciliationRequired: true },
    });
  });
});
