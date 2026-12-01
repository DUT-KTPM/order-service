import { OrderStatus } from '../../domain/enums/order-status';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireBillingCaller } from '../authorization/require-billing-caller';
import { MarkOrderPaidInput } from '../dto/mark-order-paid.input';
import {
  MarkOrderPaidOutput,
  toMarkOrderPaidOutput,
} from '../dto/mark-order-paid.output';
import { saveCheckoutOrder } from './checkout-helpers';
import { loadOrder, validateUuid } from './order-helpers';

export class MarkOrderPaidUseCase {
  constructor(private readonly orders: IOrderRepository) {}

  /** Verified Billing caller only, after its invoice commit. Order cannot inspect Billing storage. */
  async execute(
    input: MarkOrderPaidInput,
    caller: string,
  ): Promise<MarkOrderPaidOutput> {
    requireBillingCaller(caller);
    validateUuid(input.orderId, 'orderId');
    validateUuid(input.checkoutId, 'checkoutId');
    const order = await loadOrder(this.orders, input.orderId);
    const alreadyPaid = order.status === OrderStatus.PAID;
    // Domain verifies the key even for PAID replay; a different key must fail.
    order.markAsPaid(input.checkoutId);
    if (alreadyPaid) return toMarkOrderPaidOutput(order);
    const saved = await saveCheckoutOrder(this.orders, order, input.checkoutId);
    return toMarkOrderPaidOutput(saved);
  }
}
