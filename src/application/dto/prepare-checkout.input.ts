export interface PrepareCheckoutInput {
  readonly orderId: string;
  readonly checkoutId: string;
  readonly expectedVersion: number;
}
