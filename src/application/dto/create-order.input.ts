export interface CreateOrderInput {
  /** Stable client-supplied UUID; retain it when retrying. */
  readonly orderId: string;
  readonly tableId: string;
}
