import { AddOrderItemUseCase } from '../../src/application/use-cases/add-order-item.use-case';
import { UpdateOrderItemQuantityUseCase } from '../../src/application/use-cases/update-order-item-quantity.use-case';
import { RemoveOrderItemUseCase } from '../../src/application/use-cases/remove-order-item.use-case';
import {
  OrderOutput,
  toOrderOutput,
} from '../../src/application/dto/order.output';
import {
  IMenuGateway,
  MenuProduct,
} from '../../src/application/ports/menu.gateway.interface';
import { IIdGenerator } from '../../src/application/ports/id-generator.interface';
import { IUserGateway } from '../../src/application/ports/user.gateway.interface';
import { Order } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderRuleError } from '../../src/domain/errors/order-errors';
import { MoneyValidationError } from '../../src/domain/errors/money-validation.error';
import { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';

const ids = {
  order: '00000000-0000-4000-8000-000000000001',
  table: '00000000-0000-4000-8000-000000000002',
  staff: '00000000-0000-4000-8000-000000000003',
  product: '00000000-0000-4000-8000-000000000004',
  item: '00000000-0000-4000-8000-000000000005',
  newItem: '00000000-0000-4000-8000-000000000006',
  checkout: '00000000-0000-4000-8000-000000000007',
  actor: '00000000-0000-4000-8000-000000000008',
};
const now = new Date('2026-11-29T01:00:00Z');
const changedAt = new Date('2026-11-29T02:00:00Z');
const addInput = {
  orderId: ids.order,
  productId: ids.product,
  quantity: 1,
  expectedVersion: 5,
};
const updateInput = {
  orderId: ids.order,
  itemId: ids.item,
  quantity: 3,
  expectedVersion: 5,
};
const removeInput = {
  orderId: ids.order,
  itemId: ids.item,
  expectedVersion: 5,
};
const product: MenuProduct = {
  id: ids.product,
  name: 'Tên Menu mới',
  sellingPrice: 30000,
  status: 'AVAILABLE',
};

function sampleOrder(
  status = OrderStatus.OPEN,
  locked = false,
  price = 30000,
  quantity = 2,
): Order {
  return Order.rehydrate({
    id: ids.order,
    tableId: ids.table,
    staffId: ids.staff,
    status,
    version: 5,
    checkoutId: status === OrderStatus.PAID || locked ? ids.checkout : null,
    createdAt: now,
    updatedAt: now,
    closedAt: status === OrderStatus.OPEN ? null : now,
    items: [
      OrderItem.create({
        id: ids.item,
        productId: ids.product,
        productName: 'Tên đã ghi nhận',
        unitPrice: new Money(price),
        quantity,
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
    checkoutId: order.checkoutId,
    version,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    closedAt: order.closedAt,
    items: order.items,
  });
}

function setup(initial = sampleOrder()) {
  let stored = copy(initial);
  const orders: jest.Mocked<IOrderRepository> = {
    findById: jest.fn(),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest.fn(),
  };
  const menu: jest.Mocked<IMenuGateway> = { getProduct: jest.fn() };
  const users: jest.Mocked<IUserGateway> = { getAuthStatus: jest.fn() };
  const generator: jest.Mocked<IIdGenerator> = { nextId: jest.fn() };
  // A fake detached store models adapter behavior; this does not test actual DB CAS.
  orders.findById.mockImplementation(() => Promise.resolve(copy(stored)));
  orders.save.mockImplementation((order, expectedVersion) => {
    if (expectedVersion !== stored.version)
      return Promise.reject(new OrderRuleError('VERSION_CONFLICT'));
    stored = copy(order, stored.version + 1);
    return Promise.resolve(copy(stored));
  });
  menu.getProduct.mockResolvedValue(product);
  users.getAuthStatus.mockResolvedValue({
    id: ids.actor,
    role: 'STAFF',
    status: 'ACTIVE',
  });
  generator.nextId.mockReturnValue(ids.newItem);
  return {
    orders,
    menu,
    users,
    generator,
    persisted: () => toOrderOutput(stored),
    add: new AddOrderItemUseCase(orders, menu, users, generator),
    update: new UpdateOrderItemQuantityUseCase(orders, menu, users),
    remove: new RemoveOrderItemUseCase(orders, users),
  };
}
type Context = ReturnType<typeof setup>;
type Operation = 'add' | 'update' | 'remove';
const operations: Operation[] = ['add', 'update', 'remove'];

function execute(context: Context, operation: Operation): Promise<OrderOutput> {
  if (operation === 'add') return context.add.execute(addInput, ids.actor);
  if (operation === 'update')
    return context.update.execute(updateInput, ids.actor);
  return context.remove.execute(removeInput, ids.actor);
}

describe('Order item Application use cases', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(changedAt);
  });
  afterEach(() => jest.useRealTimers());

  it('adds official Menu data, merges by price and retains the original line snapshot', async () => {
    const ctx = setup();
    const output = await ctx.add.execute(addInput, ids.actor);
    expect(ctx.menu.getProduct).toHaveBeenCalledWith(ids.product);
    expect(ctx.generator.nextId).toHaveBeenCalledTimes(1);
    expect(output.items).toEqual([
      {
        id: ids.item,
        productId: ids.product,
        productName: 'Tên đã ghi nhận',
        unitPrice: 30000,
        quantity: 3,
        subtotal: 90000,
      },
    ]);
    expect(output).toMatchObject({
      totalAmount: 90000,
      version: 6,
      updatedAt: changedAt.toISOString(),
      staffId: ids.staff,
    });
    expect(ctx.orders.save).toHaveBeenCalledWith(expect.any(Order), 5);
  });

  it('creates a new-price line from Menu instead of trusting a client-supplied price or name', async () => {
    const ctx = setup();
    ctx.menu.getProduct.mockResolvedValue({ ...product, sellingPrice: 35000 });
    const untrusted = { ...addInput, sellingPrice: 1, productName: 'Forged' };
    const output = await ctx.add.execute(untrusted, ids.actor);
    expect(output.items).toHaveLength(2);
    expect(output.items[1]).toMatchObject({
      id: ids.newItem,
      productName: product.name,
      unitPrice: 35000,
      quantity: 1,
    });
    expect(output.items[0].unitPrice).toBe(30000);
    expect(output.totalAmount).toBe(95000);
  });

  it('increases absolute quantity only after confirming current availability and the same price', async () => {
    const ctx = setup();
    const output = await ctx.update.execute(updateInput, ids.actor);
    expect(ctx.menu.getProduct).toHaveBeenCalledWith(ids.product);
    expect(output.items[0]).toMatchObject({
      productName: 'Tên đã ghi nhận',
      unitPrice: 30000,
      quantity: 3,
    });
    expect(output.totalAmount).toBe(90000);
    expect(output.version).toBe(6);
  });

  it('rejects a changed price on quantity increase, requiring Add Item for a new-price line', async () => {
    const ctx = setup();
    const before = ctx.persisted();
    ctx.menu.getProduct.mockResolvedValue({ ...product, sellingPrice: 35000 });
    await expect(
      ctx.update.execute(updateInput, ids.actor),
    ).rejects.toMatchObject({ code: 'PRODUCT_PRICE_CHANGED' });
    expect(ctx.orders.save).not.toHaveBeenCalled();
    expect(ctx.persisted()).toEqual(before);
  });

  it('decreases quantity at the historical price without depending on Menu', async () => {
    const ctx = setup();
    ctx.menu.getProduct.mockRejectedValue(new Error('Menu offline'));
    const output = await ctx.update.execute(
      { ...updateInput, quantity: 1 },
      ids.actor,
    );
    expect(output.items[0]).toMatchObject({ unitPrice: 30000, quantity: 1 });
    expect(output.totalAmount).toBe(30000);
    expect(ctx.menu.getProduct).not.toHaveBeenCalled();
  });

  it('leaves unchanged quantity as a no-op without Menu, save, version or timestamp changes', async () => {
    const ctx = setup();
    const before = ctx.persisted();
    const output = await ctx.update.execute(
      { ...updateInput, quantity: 2 },
      ids.actor,
    );
    expect(output).toEqual(before);
    expect(ctx.menu.getProduct).not.toHaveBeenCalled();
    expect(ctx.orders.save).not.toHaveBeenCalled();
  });

  it('removes the last line without Menu and keeps the empty order OPEN', async () => {
    const ctx = setup();
    const output = await ctx.remove.execute(removeInput, ids.actor);
    expect(output).toMatchObject({
      status: OrderStatus.OPEN,
      items: [],
      totalAmount: 0,
      version: 6,
      staffId: ids.staff,
    });
    expect(ctx.menu.getProduct).not.toHaveBeenCalled();
  });

  it.each(operations)(
    '%s checks current account before accessing the order',
    async (operation) => {
      const ctx = setup();
      ctx.users.getAuthStatus.mockResolvedValue({
        id: ids.actor,
        role: 'MANAGER',
        status: 'ACTIVE',
      });
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(ctx.orders.findById).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.menu.getProduct).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    '%s fails closed for a locked or unavailable account',
    async (operation) => {
      const ctx = setup();
      ctx.users.getAuthStatus.mockResolvedValue({
        id: ids.actor,
        role: 'STAFF',
        status: 'LOCKED',
      });
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'ACCOUNT_LOCKED',
      });
      ctx.users.getAuthStatus.mockRejectedValue(
        new Error('private User diagnostic'),
      );
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { dependency: 'user' },
      });
      expect(ctx.orders.findById).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    '%s rejects a stale version before Menu or persistence mutation',
    async (operation) => {
      const ctx = setup(sampleOrder());
      const newer = copy(sampleOrder(), 6);
      ctx.orders.findById.mockResolvedValue(newer);
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'VERSION_CONFLICT',
      });
      expect(ctx.menu.getProduct).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    '%s reports missing orders and lookup failures before mutation',
    async (operation) => {
      const ctx = setup();
      ctx.orders.findById.mockResolvedValue(null);
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'ORDER_NOT_FOUND',
      });
      ctx.orders.findById.mockRejectedValue(
        new Error('private SQL diagnostic'),
      );
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { dependency: 'order-repository' },
      });
      expect(ctx.menu.getProduct).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    '%s respects terminal States and checkout lock without changing persisted data',
    async (operation) => {
      for (const [status, locked, code] of [
        [OrderStatus.PAID, false, 'ORDER_ALREADY_PAID'],
        [OrderStatus.CANCELLED, false, 'ORDER_ALREADY_CANCELLED'],
        [OrderStatus.OPEN, true, 'CHECKOUT_IN_PROGRESS'],
      ] as const) {
        const ctx = setup(sampleOrder(status, locked));
        const before = ctx.persisted();
        await expect(execute(ctx, operation)).rejects.toMatchObject({ code });
        expect(ctx.orders.save).not.toHaveBeenCalled();
        expect(ctx.persisted()).toEqual(before);
      }
    },
  );

  it('checks State and lock even on an unchanged-quantity request', async () => {
    const ctx = setup(sampleOrder(OrderStatus.OPEN, true));
    await expect(
      ctx.update.execute({ ...updateInput, quantity: 2 }, ids.actor),
    ).rejects.toMatchObject({ code: 'CHECKOUT_IN_PROGRESS' });
    expect(ctx.orders.save).not.toHaveBeenCalled();
  });

  it.each(['update', 'remove'] as const)(
    '%s rejects a missing line without querying Menu or saving',
    async (operation) => {
      const ctx = setup();
      const promise =
        operation === 'update'
          ? ctx.update.execute(
              { ...updateInput, itemId: ids.newItem },
              ids.actor,
            )
          : ctx.remove.execute(
              { ...removeInput, itemId: ids.newItem },
              ids.actor,
            );
      await expect(promise).rejects.toMatchObject({
        code: 'ORDER_ITEM_NOT_FOUND',
      });
      expect(ctx.menu.getProduct).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it.each(['add', 'update'] as const)(
    '%s handles absent, unavailable, malformed and unreachable Menu data',
    async (operation) => {
      const ctx = setup();
      const before = ctx.persisted();
      for (const [value, code] of [
        [null, 'PRODUCT_NOT_FOUND'],
        [{ ...product, status: 'UNAVAILABLE' }, 'PRODUCT_UNAVAILABLE'],
        [{ ...product, id: ids.table }, 'DEPENDENCY_UNAVAILABLE'],
        [{ ...product, sellingPrice: 0 }, 'DEPENDENCY_UNAVAILABLE'],
        [
          { ...product, sellingPrice: Number.MAX_SAFE_INTEGER + 1 },
          'DEPENDENCY_UNAVAILABLE',
        ],
        [{ ...product, name: '' }, 'DEPENDENCY_UNAVAILABLE'],
        [{ ...product, status: 'OTHER' }, 'DEPENDENCY_UNAVAILABLE'],
      ] as const) {
        ctx.menu.getProduct.mockResolvedValue(value as MenuProduct | null);
        await expect(execute(ctx, operation)).rejects.toMatchObject({ code });
        expect(ctx.persisted()).toEqual(before);
      }
      ctx.menu.getProduct.mockRejectedValue(
        new Error('private upstream diagnostic'),
      );
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'A required dependency is unavailable',
      });
      expect(ctx.orders.save).not.toHaveBeenCalled();
      expect(ctx.generator.nextId).not.toHaveBeenCalled();
    },
  );

  it.each(operations)(
    '%s preserves a CAS conflict without automatically retrying the mutation',
    async (operation) => {
      const ctx = setup();
      const before = ctx.persisted();
      ctx.orders.save.mockRejectedValue(new OrderRuleError('VERSION_CONFLICT'));
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'VERSION_CONFLICT',
      });
      expect(ctx.orders.save).toHaveBeenCalledTimes(1);
      expect(ctx.orders.findById).toHaveBeenCalledTimes(1);
      expect(ctx.persisted()).toEqual(before);
    },
  );

  it.each(operations)(
    '%s reports ambiguous save without retrying or leaking diagnostics',
    async (operation) => {
      const ctx = setup();
      ctx.orders.save.mockRejectedValue(new Error('secret connection string'));
      await expect(execute(ctx, operation)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'A required dependency is unavailable',
        details: {
          orderId: ids.order,
          dependency: 'order-repository',
          manualReconciliationRequired: true,
        },
      });
      expect(ctx.orders.save).toHaveBeenCalledTimes(1);
    },
  );

  it.each([0, -1, 1.5, 2147483648, '3', null, undefined])(
    'rejects invalid quantities before dependencies (%#)',
    async (value) => {
      const ctx = setup();
      const quantity = value as number;
      await expect(
        ctx.add.execute({ ...addInput, quantity }, ids.actor),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', field: 'quantity' });
      await expect(
        ctx.update.execute({ ...updateInput, quantity }, ids.actor),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', field: 'quantity' });
      expect(ctx.users.getAuthStatus).not.toHaveBeenCalled();
      expect(ctx.orders.save).not.toHaveBeenCalled();
    },
  );

  it('validates expectedVersion and IDs before dependencies', async () => {
    const ctx = setup();
    for (const expectedVersion of [0, 1.5, 2147483648, Number.NaN]) {
      await expect(
        ctx.remove.execute({ ...removeInput, expectedVersion }, ids.actor),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        field: 'expectedVersion',
      });
    }
    await expect(
      ctx.add.execute({ ...addInput, productId: 'bad' }, ids.actor),
    ).rejects.toMatchObject({ field: 'productId' });
    await expect(
      ctx.update.execute({ ...updateInput, itemId: 'bad' }, ids.actor),
    ).rejects.toMatchObject({ field: 'itemId' });
    expect(ctx.users.getAuthStatus).not.toHaveBeenCalled();
  });

  it('rejects quantity overflow on merge and total overflow before save', async () => {
    const merged = setup(sampleOrder(OrderStatus.OPEN, false, 1, 2147483647));
    merged.menu.getProduct.mockResolvedValue({ ...product, sellingPrice: 1 });
    await expect(merged.add.execute(addInput, ids.actor)).rejects.toMatchObject(
      { field: 'quantity' },
    );
    expect(merged.orders.save).not.toHaveBeenCalled();
    const total = setup(
      sampleOrder(OrderStatus.OPEN, false, Number.MAX_SAFE_INTEGER, 1),
    );
    await expect(total.add.execute(addInput, ids.actor)).rejects.toBeInstanceOf(
      MoneyValidationError,
    );
    expect(total.orders.save).not.toHaveBeenCalled();
  });
});
