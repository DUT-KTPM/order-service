export interface AbortCheckoutOutput {
  readonly orderId: string;
  readonly aborted: boolean;
  readonly version: number;
  readonly isCheckingOut: boolean;
}
