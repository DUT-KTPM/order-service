export interface AddOrderItemInput {
  readonly orderId: string;
  readonly productId: string;
  readonly quantity: number;
  readonly expectedVersion: number;
}
