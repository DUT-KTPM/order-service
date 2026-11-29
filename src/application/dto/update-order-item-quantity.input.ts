export interface UpdateOrderItemQuantityInput {
  readonly orderId: string;
  readonly itemId: string;
  readonly quantity: number;
  readonly expectedVersion: number;
}
