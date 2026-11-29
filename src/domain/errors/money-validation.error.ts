export class MoneyValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';

  constructor(
    readonly field: 'amount' | 'quantity',
    message: string,
  ) {
    super(message);
    this.name = 'MoneyValidationError';
  }
}
