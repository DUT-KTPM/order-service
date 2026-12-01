import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireBillingCaller } from '../authorization/require-billing-caller';
import { AbortCheckoutInput } from '../dto/abort-checkout.input';
import { AbortCheckoutOutput } from '../dto/abort-checkout.output';
import { saveCheckoutOrder } from './checkout-helpers';
import { loadOrder, validateUuid } from './order-helpers';

export class AbortCheckoutUseCase {
  constructor(private readonly orders: IOrderRepository) {}

  /** Billing must establish safe compensation first; a timeout alone is insufficient. */
  async execute(
    input: AbortCheckoutInput,
    caller: string,
  ): Promise<AbortCheckoutOutput> {
    requireBillingCaller(caller);
    validateUuid(input.orderId, 'orderId');
    validateUuid(input.checkoutId, 'checkoutId');
    const order = await loadOrder(this.orders, input.orderId);
    const aborted = order.abortCheckout(input.checkoutId);
    const saved = aborted
      ? await saveCheckoutOrder(this.orders, order, input.checkoutId)
      : order;
    return {
      orderId: saved.id,
      aborted,
      version: saved.version,
      isCheckingOut: saved.isCheckingOut,
    };
  }
}
