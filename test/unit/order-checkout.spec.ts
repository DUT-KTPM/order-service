import { Order, OrderProperties } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { Money } from '../../src/domain/value-objects/money';

const checkoutId = 'bcfa51f7-9093-4ad2-b3b8-06919c035c90';
const otherCheckoutId = '42507f6b-eac0-4a76-8504-46301c83ac17';
const createdAt = new Date('2026-11-29T01:00:00Z');
const preparedAt = new Date('2026-11-29T02:00:00Z');
const paidAt = new Date('2026-11-29T03:00:00Z');
const retryAt = new Date('2026-11-29T04:00:00Z');

function createOrder(withItem = true): Order {
  const order = Order.create({
    id: '00000000-0000-4000-8000-000000000001',
    tableId: '00000000-0000-4000-8000-000000000002',
    staffId: '00000000-0000-4000-8000-000000000003',
  });
  if (withItem) order.addItem(line());
  return order;
}

function line(): OrderItem {
  return OrderItem.create({
    id: '00000000-0000-4000-8000-000000000004',
    productId: '00000000-0000-4000-8000-000000000005',
    productName: 'Cà phê',
    unitPrice: new Money(30000),
    quantity: 2,
  });
}

function properties(order: Order): OrderProperties {
  return {
    id: order.id,
    tableId: order.tableId,
    staffId: order.staffId,
    status: order.status,
    items: order.items,
    checkoutId: order.checkoutId,
    version: order.version,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    closedAt: order.closedAt,
  };
}

function view(order: Order) {
  return {
    ...properties(order),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice.amount,
      quantity: item.quantity,
    })),
    total: order.calculateTotal().amount,
    isCheckingOut: order.isCheckingOut,
  };
}

describe('Order Domain checkout', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(createdAt);
  });
  afterEach(() => jest.useRealTimers());

  it('locks a nonempty OPEN order and preserves the recorded lines and total', () => {
    const order = createOrder();
    const original = view(order);
    jest.setSystemTime(preparedAt);
    order.prepareCheckout(checkoutId, order.version);

    expect(view(order)).toEqual({
      ...original,
      checkoutId,
      updatedAt: preparedAt,
      isCheckingOut: true,
    });
    // No persistence exists yet: the loaded version is unchanged in memory.
    expect(order.version).toBe(1);
  });

  it('rejects an empty order without changing metadata', () => {
    const order = createOrder(false);
    const original = view(order);
    expect(() => order.prepareCheckout(checkoutId, 1)).toThrow(
      expect.objectContaining({ code: 'ORDER_IS_EMPTY' }),
    );
    expect(view(order)).toEqual(original);
  });

  it('rejects an outdated preview version without locking the order', () => {
    const order = createOrder();
    const original = view(order);
    expect(() => order.prepareCheckout(checkoutId, 2)).toThrow(
      expect.objectContaining({ code: 'VERSION_CONFLICT' }),
    );
    expect(view(order)).toEqual(original);
  });

  it.each([0, -1, 1.5, 2147483648, Number.NaN, '1', null, undefined])(
    'rejects an invalid expectedVersion for a new checkout (%#)',
    (version) => {
      const order = createOrder();
      const original = view(order);
      expect(() =>
        order.prepareCheckout(checkoutId, version as number),
      ).toThrow(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
          field: 'expectedVersion',
        }),
      );
      expect(view(order)).toEqual(original);
    },
  );

  it('recognizes prepare replay before comparing the old preview version', () => {
    const order = createOrder();
    jest.setSystemTime(preparedAt);
    order.prepareCheckout(checkoutId, 1);
    // Model a later load after a future repository save advanced the version.
    const restored = Order.rehydrate({ ...properties(order), version: 2 });
    const original = view(restored);
    jest.setSystemTime(retryAt);
    restored.prepareCheckout(checkoutId, 1);
    expect(view(restored)).toEqual(original);
  });

  it('rejects another checkout key without replacing the held lock', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    const original = view(order);
    expect(() => order.prepareCheckout(otherCheckoutId, 1)).toThrow(
      expect.objectContaining({ code: 'CHECKOUT_IN_PROGRESS' }),
    );
    expect(view(order)).toEqual(original);
  });

  it('blocks item mutations and cancellation after prepare', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    const original = view(order);
    for (const mutate of [
      () => order.addItem(line()),
      () => order.updateItemQuantity(line().id, 3),
      () => order.removeItem(line().id),
      () => order.cancel(),
    ]) {
      expect(mutate).toThrow(
        expect.objectContaining({ code: 'CHECKOUT_IN_PROGRESS' }),
      );
      expect(view(order)).toEqual(original);
    }
  });

  it('marks the matching locked order PAID, retaining checkout identity and snapshots', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    const original = view(order);
    jest.setSystemTime(paidAt);
    order.markAsPaid(checkoutId);
    expect(view(order)).toEqual({
      ...original,
      status: OrderStatus.PAID,
      updatedAt: paidAt,
      closedAt: paidAt,
      isCheckingOut: false,
    });
  });

  it('makes repeated mark-paid with the same key a no-op, including after rehydration', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    jest.setSystemTime(paidAt);
    order.markAsPaid(checkoutId);
    const restored = Order.rehydrate({ ...properties(order), version: 3 });
    const original = view(restored);
    jest.setSystemTime(retryAt);
    restored.markAsPaid(checkoutId);
    restored.markAsPaid(checkoutId);
    expect(view(restored)).toEqual(original);
  });

  it('rejects mark-paid when there is no lock or the key does not match', () => {
    const unlocked = createOrder();
    const locked = createOrder();
    locked.prepareCheckout(checkoutId, 1);
    const paid = Order.rehydrate(properties(locked));
    paid.markAsPaid(checkoutId);
    for (const order of [unlocked, locked, paid]) {
      const original = view(order);
      expect(() => order.markAsPaid(otherCheckoutId)).toThrow(
        expect.objectContaining({ code: 'INVALID_CHECKOUT_ID' }),
      );
      expect(view(order)).toEqual(original);
    }
  });

  it('aborts the matching lock while keeping OPEN and allows edits again', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    const original = view(order);
    jest.setSystemTime(retryAt);
    expect(order.abortCheckout(checkoutId)).toBe(true);
    expect(view(order)).toEqual({
      ...original,
      checkoutId: null,
      updatedAt: retryAt,
      isCheckingOut: false,
    });
    order.updateItemQuantity(line().id, 3);
    expect(order.calculateTotal().amount).toBe(90000);
  });

  it('rejects abort for another key without unlocking the order', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    const original = view(order);
    expect(() => order.abortCheckout(otherCheckoutId)).toThrow(
      expect.objectContaining({ code: 'INVALID_CHECKOUT_ID' }),
    );
    expect(view(order)).toEqual(original);
  });

  it('returns false without mutation for abort on an already unlocked OPEN order', () => {
    const order = createOrder(false);
    const original = view(order);
    jest.setSystemTime(retryAt);
    expect(order.abortCheckout(checkoutId)).toBe(false);
    expect(view(order)).toEqual(original);
  });

  it('makes repeated abort a no-op without changing the first abort timestamp', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    jest.setSystemTime(preparedAt);
    expect(order.abortCheckout(checkoutId)).toBe(true);
    const original = view(order);
    jest.setSystemTime(retryAt);
    expect(order.abortCheckout(checkoutId)).toBe(false);
    expect(view(order)).toEqual(original);
  });

  it.each([OrderStatus.PAID, OrderStatus.CANCELLED])(
    'rejects prepare and abort in terminal state %s',
    (status) => {
      const order = createOrder();
      if (status === OrderStatus.PAID) {
        order.prepareCheckout(checkoutId, 1);
        order.markAsPaid(checkoutId);
      } else {
        order.cancel();
      }
      const original = view(order);
      const code =
        status === OrderStatus.PAID
          ? 'ORDER_ALREADY_PAID'
          : 'ORDER_ALREADY_CANCELLED';
      expect(() => order.prepareCheckout(checkoutId, 1)).toThrow(
        expect.objectContaining({ code }),
      );
      expect(() => order.abortCheckout(checkoutId)).toThrow(
        expect.objectContaining({ code }),
      );
      expect(view(order)).toEqual(original);
    },
  );

  it.each(['', '  ', 'not-a-uuid', null, undefined, 123])(
    'rejects an invalid checkout identity for every operation (%#)',
    (value) => {
      const order = createOrder();
      const original = view(order);
      const invalid = value as string;
      for (const mutate of [
        () => order.prepareCheckout(invalid, 1),
        () => order.markAsPaid(invalid),
        () => order.abortCheckout(invalid),
      ]) {
        expect(mutate).toThrow(
          expect.objectContaining({ code: 'INVALID_CHECKOUT_ID' }),
        );
        expect(view(order)).toEqual(original);
      }
    },
  );

  it('compares checkout UUIDs case-insensitively for prepare, abort and mark-paid', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId.toUpperCase(), 1);
    expect(order.checkoutId).toBe(checkoutId);
    const original = view(order);
    order.prepareCheckout(checkoutId, 1);
    expect(view(order)).toEqual(original);
    expect(order.abortCheckout(checkoutId.toUpperCase())).toBe(true);
    order.prepareCheckout(checkoutId, 1);
    order.markAsPaid(checkoutId.toUpperCase());
    expect(order.status).toBe(OrderStatus.PAID);
    order.markAsPaid(checkoutId);
  });

  it('does not automatically expire a checkout lock with elapsed time', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    expect(order.isCheckingOut).toBe(true);
    expect(() => order.cancel()).toThrow(
      expect.objectContaining({ code: 'CHECKOUT_IN_PROGRESS' }),
    );
  });

  it('prevents requests for an old checkout from changing a new checkout lock', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    order.abortCheckout(checkoutId);
    order.prepareCheckout(otherCheckoutId, 1);
    const original = view(order);

    expect(() => order.markAsPaid(checkoutId)).toThrow(
      expect.objectContaining({ code: 'INVALID_CHECKOUT_ID' }),
    );
    expect(() => order.abortCheckout(checkoutId)).toThrow(
      expect.objectContaining({ code: 'INVALID_CHECKOUT_ID' }),
    );
    expect(() => order.prepareCheckout(checkoutId, 1)).toThrow(
      expect.objectContaining({ code: 'CHECKOUT_IN_PROGRESS' }),
    );
    expect(view(order)).toEqual(original);
  });

  it('does not let the returned close time mutate a paid order', () => {
    const order = createOrder();
    order.prepareCheckout(checkoutId, 1);
    jest.setSystemTime(paidAt);
    order.markAsPaid(checkoutId);
    order.closedAt?.setFullYear(2000);
    expect(order.closedAt).toEqual(paidAt);
  });
});
