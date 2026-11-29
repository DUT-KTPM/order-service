import { MoneyValidationError } from '../errors/money-validation.error';

/** Immutable VND amount. Zero is valid for an empty order's total. */
export class Money {
  readonly amount: number;

  constructor(amount: number) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new MoneyValidationError(
        'amount',
        'Amount must be an integer from 0 to 9007199254740991 VND',
      );
    }
    this.amount = amount;
    Object.freeze(this);
  }

  add(other: Money): Money {
    // The constructor also rejects an unsafe result instead of storing it.
    return new Money(this.amount + other.amount);
  }

  multiply(quantity: number): Money {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new MoneyValidationError(
        'quantity',
        'Quantity must be a positive safe integer',
      );
    }
    return new Money(this.amount * quantity);
  }

  equals(other: Money): boolean {
    return this.amount === other.amount;
  }
}
