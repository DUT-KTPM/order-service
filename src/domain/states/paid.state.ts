import { OrderStatus } from '../enums/order-status';
import { OrderRuleError } from '../errors/order-errors';
import { OrderState } from './order-state.interface';

export class PaidState implements OrderState {
  readonly status = OrderStatus.PAID;

  addItem(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }

  updateItemQuantity(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }

  removeItem(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }

  prepareCheckout(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }

  markAsPaid(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }

  cancel(): never {
    throw new OrderRuleError('ORDER_ALREADY_PAID');
  }
}
