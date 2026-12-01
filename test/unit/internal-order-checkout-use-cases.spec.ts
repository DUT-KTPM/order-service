import { GetInternalOrderUseCase } from '../../src/application/use-cases/get-internal-order.use-case';
import { PrepareCheckoutUseCase } from '../../src/application/use-cases/prepare-checkout.use-case';
import { MarkOrderPaidUseCase } from '../../src/application/use-cases/mark-order-paid.use-case';
import { AbortCheckoutUseCase } from '../../src/application/use-cases/abort-checkout.use-case';
import { toInternalOrderOutput } from '../../src/application/dto/internal-order.output';
import { Order, OrderProperties } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderRuleError } from '../../src/domain/errors/order-errors';
import { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';

const ids = {
  order: '00000000-0000-4000-8000-000000000001',
  table: '00000000-0000-4000-8000-000000000002',
  staff: '00000000-0000-4000-8000-000000000003',
  item: '00000000-0000-4000-8000-000000000004',
  product: '00000000-0000-4000-8000-000000000005',
  checkout: 'bcfa51f7-9093-4ad2-b3b8-06919c035c90',
  otherCheckout: '42507f6b-eac0-4a76-8504-46301c83ac17',
};
const input = {
  orderId: ids.order,
  checkoutId: ids.checkout,
  expectedVersion: 5,
};
const createdAt = new Date('2026-11-29T01:00:00Z');
const preparedAt = new Date('2026-12-01T01:00:00Z');

function initial(
  status = OrderStatus.OPEN,
  checkoutId: string | null = null,
): Order {
  return Order.rehydrate({
    id: ids.order,
    tableId: ids.table,
    staffId: ids.staff,
    status,
    version: 5,
    checkoutId: status === OrderStatus.PAID ? ids.checkout : checkoutId,
    createdAt,
    updatedAt: createdAt,
    closedAt: status === OrderStatus.OPEN ? null : createdAt,
    items: [
      OrderItem.create({
        id: ids.item,
        productId: ids.product,
        productName: 'Recorded coffee name',
        unitPrice: new Money(30000),
        quantity: 2,
      }),
    ],
  });
}

function copy(order: Order, overrides: Partial<OrderProperties> = {}): Order {
  return Order.rehydrate({
    id: order.id,
    tableId: order.tableId,
    staffId: order.staffId,
    status: order.status,
    version: order.version,
    checkoutId: order.checkoutId,
    items: order.items,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    closedAt: order.closedAt,
    ...overrides,
  });
}

function setup(order = initial()) {
  let stored = copy(order);
  const orders: jest.Mocked<IOrderRepository> = {
    findById: jest.fn().mockImplementation(() => Promise.resolve(copy(stored))),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest
      .fn()
      .mockImplementation(
        (candidate: Order, expectedVersion: number | null) => {
          if (expectedVersion !== stored.version)
            return Promise.reject(new OrderRuleError('VERSION_CONFLICT'));
          stored = copy(candidate, { version: stored.version + 1 });
          return Promise.resolve(copy(stored));
        },
      ),
  };
  return {
    orders,
    persisted: () => toInternalOrderOutput(stored),
    replaceStored: (candidate: Order) => {
      stored = copy(candidate);
    },
    get: new GetInternalOrderUseCase(orders),
    prepare: new PrepareCheckoutUseCase(orders),
    mark: new MarkOrderPaidUseCase(orders),
    abort: new AbortCheckoutUseCase(orders),
  };
}

describe('Internal order read and prepare checkout Application use cases', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(preparedAt);
  });
  afterEach(() => jest.useRealTimers());

  it.each([
    initial(),
    initial(OrderStatus.OPEN, ids.checkout),
    initial(OrderStatus.PAID),
    initial(OrderStatus.CANCELLED),
  ])(
    'reads any current status/lock snapshot for Billing without modifying it',
    async (order) => {
      const ctx = setup(order);
      const before = ctx.persisted();
      const result = await ctx.get.execute({ orderId: ids.order }, 'billing');
      expect(result).toEqual(before);
      expect(result.checkoutId).toBe(order.checkoutId);
      expect(result.items[0]).toMatchObject({
        productName: 'Recorded coffee name',
        unitPrice: 30000,
        quantity: 2,
        subtotal: 60000,
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.persisted()).toEqual(before);
      Object.assign(result.items[0], { quantity: 100 });
      expect(ctx.persisted()).toEqual(before);
    },
  );

  it('saves the new lock with CAS and returns the persisted version and recorded invoice lines', async () => {
    const ctx = setup();
    const result = await ctx.prepare.execute(input, 'billing');
    expect(ctx.orders.save).toHaveBeenCalledWith(expect.any(Order), 5);
    expect(result).toEqual({
      orderId: ids.order,
      tableId: ids.table,
      checkoutId: ids.checkout,
      status: OrderStatus.OPEN,
      version: 6,
      items: [
        { productName: 'Recorded coffee name', unitPrice: 30000, quantity: 2 },
      ],
      totalAmount: 60000,
    });
    expect(ctx.persisted()).toMatchObject({
      status: OrderStatus.OPEN,
      checkoutId: ids.checkout,
      isCheckingOut: true,
      version: 6,
      updatedAt: preparedAt.toISOString(),
    });
    // Changing the plain returned result cannot change the stored aggregate.
    Object.assign(result.items[0], { unitPrice: 1 });
    expect(ctx.persisted().items[0].unitPrice).toBe(30000);
  });

  it('waits for confirmed save before resolving prepare', async () => {
    const ctx = setup();
    let releaseSave!: () => void;
    let enteredSave!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredSave = resolve;
    });
    ctx.orders.save.mockImplementationOnce(async (order) => {
      enteredSave();
      await gate;
      return copy(order, { version: 6 });
    });
    let completed = false;
    const attempt = ctx.prepare.execute(input, 'billing').then((result) => {
      completed = true;
      return result;
    });
    await entered;
    expect(completed).toBe(false);
    releaseSave();
    await expect(attempt).resolves.toMatchObject({
      version: 6,
      checkoutId: ids.checkout,
    });
  });

  it('replays the same held key before stale-version equality and skips save/timestamp changes', async () => {
    const ctx = setup();
    const first = await ctx.prepare.execute(input, 'billing');
    const committed = ctx.persisted();
    jest.setSystemTime(new Date('2026-12-02T01:00:00Z'));
    await expect(
      ctx.prepare.execute(
        { ...input, checkoutId: ids.checkout.toUpperCase() },
        'billing',
      ),
    ).resolves.toEqual(first);
    expect(ctx.orders.save).toHaveBeenCalledTimes(1);
    expect(ctx.persisted()).toEqual(committed);
  });

  it.each([
    [
      initial(OrderStatus.OPEN, ids.otherCheckout),
      input,
      'CHECKOUT_IN_PROGRESS',
    ],
    [initial(), { ...input, expectedVersion: 4 }, 'VERSION_CONFLICT'],
    [copy(initial(), { items: [] }), input, 'ORDER_IS_EMPTY'],
    [initial(OrderStatus.PAID), input, 'ORDER_ALREADY_PAID'],
    [initial(OrderStatus.CANCELLED), input, 'ORDER_ALREADY_CANCELLED'],
  ])(
    'rejects an incompatible lock, stale version, empty or terminal order without saving',
    async (order, command, code) => {
      const ctx = setup(order);
      const before = ctx.persisted();
      await expect(
        ctx.prepare.execute(command, 'billing'),
      ).rejects.toMatchObject({ code });
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.persisted()).toEqual(before);
    },
  );

  it('preserves a CAS conflict without automatically rereading or retrying the write', async () => {
    const ctx = setup();
    ctx.orders.save.mockRejectedValue(new OrderRuleError('VERSION_CONFLICT'));
    const before = ctx.persisted();
    await expect(ctx.prepare.execute(input, 'billing')).rejects.toMatchObject({
      code: 'VERSION_CONFLICT',
    });
    expect(ctx.orders.findById).toHaveBeenCalledTimes(1);
    expect(ctx.orders.save).toHaveBeenCalledTimes(1);
    expect(ctx.persisted()).toEqual(before);
  });

  it.each([false, true])(
    'reports ambiguous save (committed=%s) without unlocking; a later explicit retry rereads the outcome',
    async (committed) => {
      const ctx = setup();
      ctx.orders.save.mockImplementationOnce((order) => {
        if (committed) ctx.replaceStored(copy(order, { version: 6 }));
        return Promise.reject(new Error('private commit response failure'));
      });
      await expect(ctx.prepare.execute(input, 'billing')).rejects.toMatchObject(
        {
          code: 'DEPENDENCY_UNAVAILABLE',
          details: {
            orderId: ids.order,
            checkoutId: ids.checkout,
            dependency: 'order-repository',
            manualReconciliationRequired: true,
          },
        },
      );
      expect(ctx.orders.save).toHaveBeenCalledTimes(1);
      expect(ctx.orders.findById).toHaveBeenCalledTimes(1);
      expect(ctx.persisted().checkoutId).toBe(committed ? ids.checkout : null);
      await expect(
        ctx.prepare.execute(input, 'billing'),
      ).resolves.toMatchObject({ version: 6, checkoutId: ids.checkout });
      expect(ctx.orders.save).toHaveBeenCalledTimes(committed ? 1 : 2);
    },
  );

  it.each(['get', 'prepare'] as const)(
    '%s rejects non-Billing callers before repository access',
    async (operation) => {
      const ctx = setup();
      for (const caller of [
        'order',
        'menu',
        'STAFF',
        'MANAGER',
        '',
        'Billing',
      ]) {
        const attempt =
          operation === 'get'
            ? ctx.get.execute({ orderId: ids.order }, caller)
            : ctx.prepare.execute(input, caller);
        await expect(attempt).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
      expect(ctx.orders.findById).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    { orderId: 'invalid' },
    { checkoutId: 'invalid' },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedVersion: 2147483648 },
    { expectedVersion: null },
    { expectedVersion: '5' },
  ])(
    'validates prepare input %j even when the same key is held',
    async (invalid) => {
      const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
      await expect(
        ctx.prepare.execute(
          { ...input, ...invalid } as typeof input,
          'billing',
        ),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(ctx.orders.findById).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it('validates the internal lookup UUID before repository access', async () => {
    const ctx = setup();
    await expect(
      ctx.get.execute({ orderId: 'invalid' }, 'billing'),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(ctx.orders.findById).not.toHaveBeenCalled();
  });

  it.each(['get', 'prepare'] as const)(
    '%s handles missing orders and sanitizes read failures',
    async (operation) => {
      const ctx = setup();
      ctx.orders.findById
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('private SQL detail'));
      const execute = () =>
        operation === 'get'
          ? ctx.get.execute({ orderId: ids.order }, 'billing')
          : ctx.prepare.execute(input, 'billing');
      await expect(execute()).rejects.toMatchObject({
        code: 'ORDER_NOT_FOUND',
      });
      await expect(execute()).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'A required dependency is unavailable',
        details: { orderId: ids.order, dependency: 'order-repository' },
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );
});

describe('Application mark-paid and abort checkout', () => {
  const command = { orderId: ids.order, checkoutId: ids.checkout };
  const operations = ['mark', 'abort'] as const;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(preparedAt);
  });
  afterEach(() => jest.useRealTimers());

  it('completes prepare then mark-paid using the loaded version, retaining the key and recorded lines', async () => {
    const ctx = setup();
    const prepared = await ctx.prepare.execute(input, 'billing');
    const before = ctx.persisted();
    const result = await ctx.mark.execute(command, 'billing');
    expect(prepared.version).toBe(6);
    expect(result).toEqual({
      orderId: ids.order,
      status: OrderStatus.PAID,
      version: 7,
      closedAt: preparedAt.toISOString(),
    });
    expect(ctx.orders.save).toHaveBeenLastCalledWith(expect.any(Order), 6);
    expect(ctx.persisted()).toMatchObject({
      status: OrderStatus.PAID,
      checkoutId: ids.checkout,
      isCheckingOut: false,
      closedAt: preparedAt.toISOString(),
      items: before.items,
      totalAmount: before.totalAmount,
      staffId: ids.staff,
    });
    const paid = ctx.persisted();
    jest.setSystemTime(new Date('2026-12-02T01:00:00Z'));
    await expect(
      ctx.mark.execute(
        { ...command, checkoutId: ids.checkout.toUpperCase() },
        'billing',
      ),
    ).resolves.toEqual(result);
    expect(ctx.orders.save).toHaveBeenCalledTimes(2); // prepare + first mark only
    expect(ctx.persisted()).toEqual(paid);
  });

  it('aborts a prepared lock, stays OPEN, and replay reports aborted=false without another write', async () => {
    const ctx = setup();
    await ctx.prepare.execute(input, 'billing');
    const before = ctx.persisted();
    const result = await ctx.abort.execute(
      { ...command, checkoutId: ids.checkout.toUpperCase() },
      'billing',
    );
    expect(result).toEqual({
      orderId: ids.order,
      aborted: true,
      version: 7,
      isCheckingOut: false,
    });
    expect(ctx.orders.save).toHaveBeenLastCalledWith(expect.any(Order), 6);
    expect(ctx.persisted()).toMatchObject({
      status: OrderStatus.OPEN,
      checkoutId: null,
      closedAt: null,
      items: before.items,
      totalAmount: before.totalAmount,
    });
    const aborted = ctx.persisted();
    jest.setSystemTime(new Date('2026-12-02T01:00:00Z'));
    await expect(ctx.abort.execute(command, 'billing')).resolves.toEqual({
      ...result,
      aborted: false,
    });
    expect(ctx.orders.save).toHaveBeenCalledTimes(2);
    expect(ctx.persisted()).toEqual(aborted);
  });

  it('treats an already unlocked OPEN order as a no-op even when a different key is supplied', async () => {
    const ctx = setup();
    const before = ctx.persisted();
    await expect(
      ctx.abort.execute(
        { ...command, checkoutId: ids.otherCheckout },
        'billing',
      ),
    ).resolves.toEqual({
      orderId: ids.order,
      aborted: false,
      version: 5,
      isCheckingOut: false,
    });
    expect(ctx.orders.save).not.toHaveBeenCalled();
    expect(ctx.persisted()).toEqual(before);
  });

  it.each([
    ['mark', initial(), 'INVALID_CHECKOUT_ID'],
    [
      'mark',
      initial(OrderStatus.OPEN, ids.otherCheckout),
      'INVALID_CHECKOUT_ID',
    ],
    ['mark', initial(OrderStatus.CANCELLED), 'INVALID_CHECKOUT_ID'],
    [
      'mark',
      copy(initial(OrderStatus.PAID), { checkoutId: ids.otherCheckout }),
      'INVALID_CHECKOUT_ID',
    ],
    [
      'abort',
      initial(OrderStatus.OPEN, ids.otherCheckout),
      'INVALID_CHECKOUT_ID',
    ],
    ['abort', initial(OrderStatus.PAID), 'ORDER_ALREADY_PAID'],
    ['abort', initial(OrderStatus.CANCELLED), 'ORDER_ALREADY_CANCELLED'],
  ] as const)(
    '%s rejects an incompatible state/key without changing storage',
    async (operation, order, code) => {
      const ctx = setup(order);
      const before = ctx.persisted();
      await expect(
        ctx[operation].execute(command, 'billing'),
      ).rejects.toMatchObject({ code });
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.persisted()).toEqual(before);
    },
  );

  describe.each(operations)('%s boundaries and failures', (operation) => {
    it.each(['order', 'menu', 'STAFF', '', 'Billing'])(
      'rejects caller %j before reading the order',
      async (caller) => {
        const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
        await expect(
          ctx[operation].execute(command, caller),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        expect(ctx.orders.findById).not.toHaveBeenCalled();
        expect(ctx.orders.save).not.toHaveBeenCalled();
      },
    );

    it.each([{ orderId: 'invalid' }, { checkoutId: 'invalid' }])(
      'validates input %j before reading',
      async (invalid) => {
        const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
        await expect(
          ctx[operation].execute({ ...command, ...invalid }, 'billing'),
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        expect(ctx.orders.findById).not.toHaveBeenCalled();
        expect(ctx.orders.save).not.toHaveBeenCalled();
      },
    );

    it('handles missing/read-failed orders without saving', async () => {
      const ctx = setup();
      ctx.orders.findById
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('private SQL detail'));
      await expect(
        ctx[operation].execute(command, 'billing'),
      ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
      await expect(
        ctx[operation].execute(command, 'billing'),
      ).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { dependency: 'order-repository' },
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
    });

    it('uses the currently loaded version for CAS, independently of the original preview', async () => {
      const ctx = setup(
        copy(initial(OrderStatus.OPEN, ids.checkout), { version: 9 }),
      );
      await expect(
        ctx[operation].execute(command, 'billing'),
      ).resolves.toMatchObject({ version: 10 });
      expect(ctx.orders.save).toHaveBeenCalledWith(expect.any(Order), 9);
    });

    it('waits for save confirmation before returning success', async () => {
      const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
      let releaseSave!: () => void;
      let enteredSave!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseSave = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        enteredSave = resolve;
      });
      ctx.orders.save.mockImplementationOnce(async (order) => {
        enteredSave();
        await gate;
        return copy(order, { version: 6 });
      });
      let completed = false;
      const attempt = ctx[operation]
        .execute(command, 'billing')
        .then((result) => {
          completed = true;
          return result;
        });
      await entered;
      expect(completed).toBe(false);
      releaseSave();
      await expect(attempt).resolves.toMatchObject({ version: 6 });
    });

    it('preserves a CAS conflict and does not automatically retry or change stored state', async () => {
      const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
      const before = ctx.persisted();
      ctx.orders.save.mockRejectedValue(new OrderRuleError('VERSION_CONFLICT'));
      await expect(
        ctx[operation].execute(command, 'billing'),
      ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(ctx.orders.findById).toHaveBeenCalledTimes(1);
      expect(ctx.orders.save).toHaveBeenCalledTimes(1);
      expect(ctx.persisted()).toEqual(before);
    });

    it.each([false, true])(
      'reports an ambiguous save (committed=%s); explicit retry reads persisted outcome',
      async (committed) => {
        const ctx = setup(initial(OrderStatus.OPEN, ids.checkout));
        ctx.orders.save.mockImplementationOnce((order) => {
          if (committed) ctx.replaceStored(copy(order, { version: 6 }));
          return Promise.reject(new Error('private commit response failure'));
        });
        await expect(
          ctx[operation].execute(command, 'billing'),
        ).rejects.toMatchObject({
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'A required dependency is unavailable',
          details: {
            orderId: ids.order,
            checkoutId: ids.checkout,
            dependency: 'order-repository',
            manualReconciliationRequired: true,
          },
        });
        expect(ctx.orders.save).toHaveBeenCalledTimes(1);
        expect(ctx.orders.findById).toHaveBeenCalledTimes(1);
        if (!committed)
          expect(ctx.persisted()).toMatchObject({
            status: OrderStatus.OPEN,
            checkoutId: ids.checkout,
            version: 5,
          });
        const replay = await ctx[operation].execute(command, 'billing');
        expect(replay.version).toBe(6);
        if (operation === 'abort')
          expect(replay).toMatchObject({ aborted: !committed });
        else expect(replay).toMatchObject({ status: OrderStatus.PAID });
        expect(ctx.orders.save).toHaveBeenCalledTimes(committed ? 1 : 2);
      },
    );
  });
});
