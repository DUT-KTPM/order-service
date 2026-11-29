export interface RemoveOrderItemInput {
  readonly orderId: string;
  readonly itemId: string;
  readonly expectedVersion: number;
}
