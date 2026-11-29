import { OrderStatus } from '../enums/order-status';

export interface OrderState {
  readonly status: OrderStatus;
  addItem(): void;
  updateItemQuantity(): void;
  removeItem(): void;
  prepareCheckout(): void;
  markAsPaid(): OrderState;
  cancel(): OrderState;
}
