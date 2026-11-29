export class OrderValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';

  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'OrderValidationError';
  }
}

export type OrderRuleCode =
  | 'ORDER_ALREADY_PAID'
  | 'ORDER_ALREADY_CANCELLED'
  | 'CHECKOUT_IN_PROGRESS'
  | 'INVALID_CHECKOUT_ID'
  | 'VERSION_CONFLICT'
  | 'ORDER_IS_EMPTY'
  | 'ORDER_ITEM_NOT_FOUND';

export class OrderRuleError extends Error {
  constructor(readonly code: OrderRuleCode) {
    super(code);
    this.name = 'OrderRuleError';
  }
}
