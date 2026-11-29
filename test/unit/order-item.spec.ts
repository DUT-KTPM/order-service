import {
  OrderItem,
  OrderItemProperties,
} from '../../src/domain/entities/order-item';
import { MoneyValidationError } from '../../src/domain/errors/money-validation.error';
import { OrderItemValidationError } from '../../src/domain/errors/order-item-validation.error';
import { Money } from '../../src/domain/value-objects/money';

function properties(): OrderItemProperties {
  return {
    id: '7b929226-a81d-461b-bdaa-0648d07adf6f',
    productId: '01fdd2cb-3066-423f-b09d-9d26c36d8e92',
    productName: 'Cà phê sữa',
    unitPrice: new Money(30000),
    quantity: 2,
  };
}

function snapshot(item: OrderItem): OrderItemProperties {
  return {
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
  };
}

describe('OrderItem', () => {
  it('creates a line with an application-supplied identity and product snapshot', () => {
    const input = properties();
    const item = OrderItem.create(input);

    expect(snapshot(item)).toEqual(input);
    expect(item.calculateSubtotal().amount).toBe(60000);
  });

  it('rehydrates the stored identity, name, price and quantity unchanged', () => {
    const stored = { ...properties(), productName: 'Tên cũ', quantity: 3 };
    const item = OrderItem.rehydrate(stored);

    expect(snapshot(item)).toEqual(stored);
    expect(item.calculateSubtotal().amount).toBe(90000);
  });

  it.each(['id', 'productId'] as const)('validates %s as a UUID', (field) => {
    for (const value of ['', 'invalid-id', '   ', null, undefined, 123]) {
      const invalid = {
        ...properties(),
        [field]: value,
      } as OrderItemProperties;
      for (const build of [OrderItem.create, OrderItem.rehydrate]) {
        expect(() => build(invalid)).toThrow(
          expect.objectContaining({ code: 'VALIDATION_ERROR', field }),
        );
      }
    }
  });

  it.each(['A', 'à'.repeat(150), '🍰'.repeat(150)])(
    'accepts product names at the Unicode length boundaries (%#)',
    (productName) => {
      expect(
        OrderItem.create({ ...properties(), productName }).productName,
      ).toBe(productName);
    },
  );

  it.each(['', 'a'.repeat(151), '🍰'.repeat(151), null, undefined, 123])(
    'rejects an invalid product name on creation and rehydration (%#)',
    (productName) => {
      for (const build of [OrderItem.create, OrderItem.rehydrate]) {
        expect(() =>
          build({ ...properties(), productName: productName as string }),
        ).toThrow(expect.objectContaining({ field: 'productName' }));
      }
    },
  );

  it.each([new Money(0), 30000, null, undefined])(
    'rejects a zero price or a value that is not Money (%#)',
    (unitPrice) => {
      for (const build of [OrderItem.create, OrderItem.rehydrate]) {
        expect(() =>
          build({ ...properties(), unitPrice: unitPrice as Money }),
        ).toThrow(expect.objectContaining({ field: 'unitPrice' }));
      }
    },
  );

  it.each([1, 2147483647])('accepts quantity boundary %s', (quantity) => {
    const input = { ...properties(), unitPrice: new Money(1), quantity };
    const item = OrderItem.create(input);

    expect(item.quantity).toBe(quantity);
    expect(OrderItem.rehydrate(input).quantity).toBe(quantity);
    item.changeQuantity(quantity);
    expect(item.calculateSubtotal().amount).toBe(quantity);
  });

  it.each([
    0,
    -1,
    1.5,
    2147483648,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    '3',
    null,
    undefined,
  ])('rejects invalid quantities without mutating the line (%#)', (value) => {
    const quantity = value as number;
    const item = OrderItem.create(properties());
    const original = snapshot(item);

    for (const build of [OrderItem.create, OrderItem.rehydrate]) {
      expect(() => build({ ...properties(), quantity })).toThrow(
        expect.objectContaining({ field: 'quantity' }),
      );
    }
    expect(() => item.changeQuantity(quantity)).toThrow(
      OrderItemValidationError,
    );
    expect(snapshot(item)).toEqual(original);
  });

  it('changes absolute quantity while preserving identity and historical price/name', () => {
    const item = OrderItem.create(properties());
    const original = snapshot(item);

    item.changeQuantity(3);
    expect(snapshot(item)).toEqual({ ...original, quantity: 3 });
    expect(item.calculateSubtotal().amount).toBe(90000);
    item.changeQuantity(1);
    expect(snapshot(item)).toEqual({ ...original, quantity: 1 });
    expect(item.calculateSubtotal().amount).toBe(30000);
  });

  it('preserves the snapshot when input data is changed outside the entity', () => {
    const input = properties();
    const item = OrderItem.create(input);
    const original = snapshot(item);

    Object.assign(input, {
      id: 'another-id',
      productName: 'Tên mới',
      unitPrice: new Money(35000),
      quantity: 9,
    });
    expect(snapshot(item)).toEqual(original);
    expect(Reflect.set(item, 'productName', 'Tên mới')).toBe(false);
    expect(Reflect.set(item, 'unitPrice', new Money(35000))).toBe(false);
    expect(Reflect.set(item, 'quantity', 0)).toBe(false);
    expect(Reflect.set(item.unitPrice, 'amount', 35000)).toBe(false);
  });

  it('copies stored properties on rehydration', () => {
    const stored = properties();
    const item = OrderItem.rehydrate(stored);
    const original = snapshot(item);

    Object.assign(stored, { productName: 'Changed', quantity: 0 });
    expect(snapshot(item)).toEqual(original);
  });

  it('accepts a subtotal at the safe integer boundary', () => {
    const item = OrderItem.create({
      ...properties(),
      unitPrice: new Money(Number.MAX_SAFE_INTEGER),
      quantity: 1,
    });
    expect(item.calculateSubtotal().amount).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects subtotal overflow during creation, rehydration and quantity changes', () => {
    const input = {
      ...properties(),
      unitPrice: new Money(Number.MAX_SAFE_INTEGER),
      quantity: 1,
    };
    const item = OrderItem.create(input);

    for (const build of [OrderItem.create, OrderItem.rehydrate]) {
      expect(() => build({ ...input, quantity: 2 })).toThrow(
        MoneyValidationError,
      );
    }
    expect(() => item.changeQuantity(2)).toThrow(MoneyValidationError);
    expect(snapshot(item)).toEqual(input);
  });

  it('keeps separate identities and prices for lines of the same product', () => {
    const first = OrderItem.create(properties());
    const second = OrderItem.create({
      ...properties(),
      id: 'ed54c0e5-3d5a-4d42-a58b-79de3b8871aa',
      unitPrice: new Money(35000),
      quantity: 1,
    });

    expect(first.productId).toBe(second.productId);
    expect(first.id).not.toBe(second.id);
    expect(
      first.calculateSubtotal().add(second.calculateSubtotal()).amount,
    ).toBe(95000);
  });
});
