export interface CancelOrderInput {
  readonly orderId: string;
  readonly expectedVersion: number;
}
