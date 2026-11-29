import { OrderStatus } from '../enums/order-status';
import { CancelledState } from './cancelled.state';
import { OrderState } from './order-state.interface';
import { PaidState } from './paid.state';

export class OpenState implements OrderState {
  readonly status = OrderStatus.OPEN;

  // Permission checks only; Order owns data validation and mutation.
  addItem(): void {}
  updateItemQuantity(): void {}
  removeItem(): void {}
  prepareCheckout(): void {}

  markAsPaid(): OrderState {
    return new PaidState();
  }

  cancel(): OrderState {
    return new CancelledState();
  }
}
