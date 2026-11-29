import { Order, OrderProperties } from '../../src/domain/entities/order';
import { OrderItem } from '../../src/domain/entities/order-item';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { MoneyValidationError } from '../../src/domain/errors/money-validation.error';
import { OrderValidationError } from '../../src/domain/errors/order-errors';
import { OrderItemValidationError } from '../../src/domain/errors/order-item-validation.error';
import { Money } from '../../src/domain/value-objects/money';

const ids = {
  order: '00000000-0000-4000-8000-000000000001',
  table: '00000000-0000-4000-8000-000000000002',
  staff: '00000000-0000-4000-8000-000000000003',
  product: '00000000-0000-4000-8000-000000000004',
  item: '00000000-0000-4000-8000-000000000005',
  otherItem: '00000000-0000-4000-8000-000000000006',
  checkout: '00000000-0000-4000-8000-000000000007',
};
const createdAt = new Date('2026-11-29T01:00:00Z');
const changedAt = new Date('2026-11-29T02:00:00Z');

function createOrder(): Order {
  return Order.create({
    id: ids.order,
    tableId: ids.table,
    staffId: ids.staff,
  });
}

function line(
  id = ids.item,
  price = 30000,
  quantity = 2,
  name = 'Cà phê',
): OrderItem {
  return OrderItem.create({
    id,
    productId: ids.product,
    productName: name,
    unitPrice: new Money(price),
    quantity,
  });
}

function snapshot(order: Order): OrderProperties {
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

// Private fields are not inspected by Jest's object equality; compare public data.
function view(order: Order) {
  return {
    ...snapshot(order),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice.amount,
      quantity: item.quantity,
    })),
    total: order.calculateTotal().amount,
  };
}

describe('Order aggregate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(createdAt);
  });
  afterEach(() => jest.useRealTimers());

  it('creates an empty OPEN order with version 1 and zero total', () => {
    const order = createOrder();
    expect(snapshot(order)).toEqual({
      id: ids.order,
      tableId: ids.table,
      staffId: ids.staff,
      status: OrderStatus.OPEN,
      items: [],
      checkoutId: null,
      version: 1,
      createdAt,
      updatedAt: createdAt,
      closedAt: null,
    });
    expect(order.calculateTotal().amount).toBe(0);
    expect(order.isCheckingOut).toBe(false);
  });

  it('adds a copied line and updates time without changing identity or loaded version', () => {
    const order = createOrder();
    jest.setSystemTime(changedAt);
    order.addItem(line());
    expect(view(order).items).toEqual([
      {
        id: ids.item,
        productId: ids.product,
        productName: 'Cà phê',
        unitPrice: 30000,
        quantity: 2,
      },
    ]);
    expect(order.calculateTotal().amount).toBe(60000);
    expect(order.updatedAt).toEqual(changedAt);
    expect(order.createdAt).toEqual(createdAt);
    expect(order.id).toBe(ids.order);
    expect(order.version).toBe(1);
  });

  it('merges only the same product and price, retaining the original name and line id', () => {
    const order = createOrder();
    order.addItem(line());
    order.addItem(line(ids.otherItem, 30000, 1, 'Tên mới trên Menu'));
    expect(order.items).toHaveLength(1);
    expect(order.items[0].id).toBe(ids.item);
    expect(order.items[0].productName).toBe('Cà phê');
    expect(order.items[0].quantity).toBe(3);
    expect(order.calculateTotal().amount).toBe(90000);
  });

  it('keeps separate lines for the same product at different prices', () => {
    const order = createOrder();
    order.addItem(line());
    order.addItem(line(ids.otherItem, 35000, 1));
    expect(order.items).toHaveLength(2);
    expect(order.calculateTotal().amount).toBe(95000);
  });

  it('does not merge different products at the same price', () => {
    const order = createOrder();
    order.addItem(line());
    order.addItem(
      OrderItem.create({
        id: ids.otherItem,
        productId: ids.table,
        productName: 'Bánh',
        unitPrice: new Money(30000),
        quantity: 1,
      }),
    );
    expect(order.items).toHaveLength(2);
  });

  it('changes absolute quantity and can remove the last line, leaving OPEN', () => {
    const order = createOrder();
    order.addItem(line());
    jest.setSystemTime(changedAt);
    order.updateItemQuantity(ids.item, 3);
    expect(order.items[0].quantity).toBe(3);
    expect(order.items[0].unitPrice.amount).toBe(30000);
    expect(order.calculateTotal().amount).toBe(90000);
    order.removeItem(ids.item);
    expect(order.items).toHaveLength(0);
    expect(order.calculateTotal().amount).toBe(0);
    expect(order.status).toBe(OrderStatus.OPEN);
  });

  it('treats an unchanged quantity as a no-op', () => {
    const order = createOrder();
    order.addItem(line());
    const original = view(order);
    jest.setSystemTime(changedAt);
    order.updateItemQuantity(ids.item, 2);
    expect(view(order)).toEqual(original);
  });

  it('returns an item-not-found error without changing the order', () => {
    const order = createOrder();
    order.addItem(line());
    const original = view(order);
    for (const mutate of [
      () => order.updateItemQuantity(ids.otherItem, 3),
      () => order.removeItem(ids.otherItem),
    ]) {
      expect(mutate).toThrow(
        expect.objectContaining({ code: 'ORDER_ITEM_NOT_FOUND' }),
      );
      expect(view(order)).toEqual(original);
    }
  });

  it('rejects duplicate line ids without changing the order', () => {
    const order = createOrder();
    order.addItem(line());
    const original = view(order);
    expect(() => order.addItem(line(ids.item, 35000))).toThrow(
      OrderValidationError,
    );
    expect(view(order)).toEqual(original);
  });

  it('rejects invalid quantity changes atomically', () => {
    const order = createOrder();
    order.addItem(line());
    const original = view(order);
    for (const quantity of [0, -1, 1.5, 2147483648]) {
      expect(() => order.updateItemQuantity(ids.item, quantity)).toThrow(
        OrderItemValidationError,
      );
      expect(view(order)).toEqual(original);
    }
  });

  it('rejects merged quantity overflow without changing the original line', () => {
    const order = createOrder();
    order.addItem(line(ids.item, 1, 2147483647));
    const original = view(order);
    expect(() => order.addItem(line(ids.otherItem, 1, 1))).toThrow(
      OrderItemValidationError,
    );
    expect(view(order)).toEqual(original);
  });

  it('rejects total overflow when adding or updating individually valid lines', () => {
    const order = createOrder();
    order.addItem(line(ids.item, Number.MAX_SAFE_INTEGER - 1, 1));
    order.addItem(line(ids.otherItem, 1, 1));
    const original = view(order);
    const third = '00000000-0000-4000-8000-000000000008';
    expect(() => order.addItem(line(third, 2, 1))).toThrow(
      MoneyValidationError,
    );
    expect(view(order)).toEqual(original);
    expect(() => order.updateItemQuantity(ids.otherItem, 2)).toThrow(
      MoneyValidationError,
    );
    expect(view(order)).toEqual(original);
  });

  it('cancels through State while preserving items and recording close time', () => {
    const order = createOrder();
    order.addItem(line());
    jest.setSystemTime(changedAt);
    order.cancel();
    expect(order.status).toBe(OrderStatus.CANCELLED);
    expect(order.closedAt).toEqual(changedAt);
    expect(order.updatedAt).toEqual(changedAt);
    expect(order.items[0].quantity).toBe(2);
    expect(order.calculateTotal().amount).toBe(60000);
  });

  it.each([OrderStatus.PAID, OrderStatus.CANCELLED])(
    'restores %s and rejects item changes and cancel without mutation',
    (status) => {
      const order = Order.rehydrate({
        ...snapshot(createOrder()),
        status,
        items: [line()],
        checkoutId: status === OrderStatus.PAID ? ids.checkout : null,
        closedAt: changedAt,
        updatedAt: changedAt,
        version: 7,
      });
      const original = view(order);
      const code =
        status === OrderStatus.PAID
          ? 'ORDER_ALREADY_PAID'
          : 'ORDER_ALREADY_CANCELLED';
      for (const mutate of [
        () => order.addItem(line(ids.otherItem)),
        () => order.updateItemQuantity(ids.item, 3),
        () => order.removeItem(ids.item),
        () => order.cancel(),
      ]) {
        expect(mutate).toThrow(expect.objectContaining({ code }));
        expect(view(order)).toEqual(original);
      }
      expect(order.isCheckingOut).toBe(false);
    },
  );

  it('restores an OPEN checkout lock and blocks every edit and cancel', () => {
    const stored = {
      ...snapshot(createOrder()),
      items: [line()],
      checkoutId: ids.checkout,
      version: 4,
    };
    const order = Order.rehydrate(stored);
    const original = view(order);
    expect(order.checkoutId).toBe(ids.checkout);
    expect(order.version).toBe(4);
    expect(order.isCheckingOut).toBe(true);
    for (const mutate of [
      () => order.addItem(line(ids.otherItem)),
      () => order.updateItemQuantity(ids.item, 3),
      () => order.removeItem(ids.item),
      () => order.cancel(),
    ]) {
      expect(mutate).toThrow(
        expect.objectContaining({ code: 'CHECKOUT_IN_PROGRESS' }),
      );
      expect(view(order)).toEqual(original);
    }
  });

  it('owns copies of input items and returned items, arrays and dates', () => {
    const item = line();
    const created = new Date(createdAt);
    const stored = {
      ...snapshot(createOrder()),
      items: [item],
      createdAt: created,
      updatedAt: created,
    };
    const order = Order.rehydrate(stored);
    const original = view(order);
    item.changeQuantity(8);
    stored.items.push(line(ids.otherItem));
    created.setFullYear(2000);
    const exposed = order.items;
    exposed[0].changeQuantity(9);
    (exposed as OrderItem[]).pop();
    order.createdAt.setFullYear(2000);
    order.updatedAt.setFullYear(2000);
    expect(Reflect.set(order, 'status', OrderStatus.PAID)).toBe(false);
    expect(view(order)).toEqual(original);
  });

  it('copies a newly added item rather than retaining a mutable external reference', () => {
    const order = createOrder();
    const item = line();
    order.addItem(item);
    item.changeQuantity(9);
    expect(order.items[0].quantity).toBe(2);
  });

  it('validates persisted identities, version, status, dates and status metadata', () => {
    const base = snapshot(createOrder());
    const invalid: Partial<OrderProperties>[] = [
      { id: '' },
      { tableId: 'invalid' },
      { staffId: 'invalid' },
      { checkoutId: 'invalid' },
      { checkoutId: ids.checkout, items: [] },
      { version: 0 },
      { version: 1.5 },
      { version: 2147483648 },
      { status: 'OTHER' as OrderStatus },
      { createdAt: new Date(Number.NaN) },
      { updatedAt: null as unknown as Date },
      { closedAt: changedAt },
      { status: OrderStatus.CANCELLED, closedAt: null },
      { status: OrderStatus.PAID, closedAt: changedAt, items: [line()] },
      {
        status: OrderStatus.PAID,
        closedAt: changedAt,
        checkoutId: ids.checkout,
        items: [],
      },
      {
        status: OrderStatus.CANCELLED,
        closedAt: changedAt,
        checkoutId: ids.checkout,
      },
      { items: [line(), line(ids.otherItem)] },
      { items: [line(), line(ids.item, 35000)] },
    ];
    for (const invalidFields of invalid) {
      expect(() => Order.rehydrate({ ...base, ...invalidFields })).toThrow(
        OrderValidationError,
      );
    }
    expect(() =>
      Order.create({ id: '', tableId: ids.table, staffId: ids.staff }),
    ).toThrow(OrderValidationError);
    expect(() =>
      Order.create(
        { id: ids.order, tableId: ids.table, staffId: ids.staff },
        new Date(Number.NaN),
      ),
    ).toThrow(OrderValidationError);
  });

  it('rejects a persisted aggregate whose total exceeds the safe integer limit', () => {
    expect(() =>
      Order.rehydrate({
        ...snapshot(createOrder()),
        items: [
          line(ids.item, Number.MAX_SAFE_INTEGER, 1),
          line(ids.otherItem, 1, 1),
        ],
      }),
    ).toThrow(MoneyValidationError);
  });
});
