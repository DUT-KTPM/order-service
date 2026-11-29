import { OrderStatus } from '../enums/order-status';
import { OrderValidationError } from '../errors/order-errors';
import { CancelledState } from './cancelled.state';
import { OpenState } from './open.state';
import { OrderState } from './order-state.interface';
import { PaidState } from './paid.state';

export function restoreOrderState(status: OrderStatus): OrderState {
  switch (status) {
    case OrderStatus.OPEN:
      return new OpenState();
    case OrderStatus.PAID:
      return new PaidState();
    case OrderStatus.CANCELLED:
      return new CancelledState();
    default:
      throw new OrderValidationError('status', 'Order status is invalid');
  }
}
