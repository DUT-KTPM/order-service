import { OrderStatus } from '../enums/order-status';
import { OrderRuleError } from '../errors/order-errors';
import { OrderState } from './order-state.interface';

export class CancelledState implements OrderState {
  readonly status = OrderStatus.CANCELLED;

  addItem(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }

  updateItemQuantity(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }

  removeItem(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }

  prepareCheckout(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }

  markAsPaid(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }

  cancel(): never {
    throw new OrderRuleError('ORDER_ALREADY_CANCELLED');
  }
}
