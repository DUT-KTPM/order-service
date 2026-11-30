const messages = {
  UNAUTHORIZED: 'Authenticated user was not found',
  ACCOUNT_LOCKED: 'Account is locked',
  FORBIDDEN: 'The current role is not allowed to perform this operation',
  IDEMPOTENCY_KEY_REUSED: 'Order identity was reused with different data',
  TABLE_NOT_FOUND: 'Table was not found',
  TABLE_INACTIVE: 'Table is inactive',
  TABLE_OCCUPIED: 'Table is occupied',
  ORDER_NOT_FOUND: 'Order was not found',
  PRODUCT_NOT_FOUND: 'Product was not found',
  PRODUCT_UNAVAILABLE: 'Product is unavailable',
  PRODUCT_PRICE_CHANGED:
    'Product price changed; add a new line at the current price',
  DEPENDENCY_UNAVAILABLE: 'A required dependency is unavailable',
} as const;

export type OrderApplicationCode = keyof typeof messages;

export class OrderApplicationError extends Error {
  constructor(
    readonly code: OrderApplicationCode,
    readonly details: Readonly<Record<string, unknown>> | null = null,
  ) {
    super(messages[code]);
    this.name = 'OrderApplicationError';
  }
}
