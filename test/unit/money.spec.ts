import { MoneyValidationError } from '../../src/domain/errors/money-validation.error';
import { Money } from '../../src/domain/value-objects/money';

describe('Money', () => {
  it.each([0, 1, 30000, Number.MAX_SAFE_INTEGER])(
    'accepts a non-negative safe integer amount: %s',
    (amount) => {
      expect(new Money(amount).amount).toBe(amount);
    },
  );

  it.each([
    -1,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    '30000',
    null,
    undefined,
  ])('rejects an invalid amount (%#)', (amount) => {
    expect(() => new Money(amount as number)).toThrow(MoneyValidationError);
    expect(() => new Money(amount as number)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR', field: 'amount' }),
    );
  });

  it('adds amounts without changing either operand', () => {
    const coffee = new Money(30000);
    const cake = new Money(35000);
    const total = coffee.add(cake);

    expect(total.amount).toBe(65000);
    expect(total).not.toBe(coffee);
    expect(total).not.toBe(cake);
    expect(coffee.amount).toBe(30000);
    expect(cake.amount).toBe(35000);
  });

  it('supports zero as the starting total of an empty order', () => {
    expect(new Money(0).add(new Money(30000)).amount).toBe(30000);
    expect(new Money(30000).add(new Money(0)).amount).toBe(30000);
    expect(new Money(0).multiply(3).amount).toBe(0);
  });

  it('multiplies a unit price without changing the original amount', () => {
    const unitPrice = new Money(30000);
    const subtotal = unitPrice.multiply(3);

    expect(subtotal.amount).toBe(90000);
    expect(subtotal).not.toBe(unitPrice);
    expect(unitPrice.amount).toBe(30000);
  });

  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    '3',
    null,
    undefined,
  ])(
    'rejects an invalid multiplier even for a zero amount (%#)',
    (quantity) => {
      expect(() => new Money(0).multiply(quantity as number)).toThrow(
        expect.objectContaining({
          code: 'VALIDATION_ERROR',
          field: 'quantity',
        }),
      );
    },
  );

  it('accepts exact arithmetic at the safe integer boundary', () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    expect(new Money(maximum - 1).add(new Money(1)).amount).toBe(maximum);
    expect(new Money(maximum).multiply(1).amount).toBe(maximum);
    expect(new Money(1).multiply(maximum).amount).toBe(maximum);
  });

  it('rejects addition overflow without changing the operands', () => {
    const maximum = new Money(Number.MAX_SAFE_INTEGER);
    const extra = new Money(2);

    expect(() => maximum.add(extra)).toThrow(MoneyValidationError);
    expect(maximum.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(extra.amount).toBe(2);
  });

  it('rejects multiplication overflow without changing the unit price', () => {
    const unitPrice = new Money(Number.MAX_SAFE_INTEGER);

    expect(() => unitPrice.multiply(2)).toThrow(MoneyValidationError);
    expect(unitPrice.amount).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('compares monetary values rather than object identity', () => {
    const first = new Money(30000);
    const second = new Money(30000);

    expect(first).not.toBe(second);
    expect(first.equals(second)).toBe(true);
    expect(first.equals(new Money(35000))).toBe(false);
    expect(new Money(0).equals(new Money(0))).toBe(true);
  });

  it('prevents mutation at runtime as well as through TypeScript', () => {
    const money = new Money(30000);

    expect(Reflect.set(money, 'amount', -1)).toBe(false);
    expect(money.amount).toBe(30000);
  });
});
