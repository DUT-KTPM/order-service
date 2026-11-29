export class OrderItemValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';

  constructor(
    readonly field:
      'id' | 'productId' | 'productName' | 'unitPrice' | 'quantity',
    message: string,
  ) {
    super(message);
    this.name = 'OrderItemValidationError';
  }
}
