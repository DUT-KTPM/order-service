import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireBillingCaller } from '../authorization/require-billing-caller';
import { PrepareCheckoutInput } from '../dto/prepare-checkout.input';
import {
  PrepareCheckoutOutput,
  toPrepareCheckoutOutput,
} from '../dto/prepare-checkout.output';
import { saveCheckoutOrder } from './checkout-helpers';
import {
  loadOrder,
  validateExpectedVersion,
  validateUuid,
} from './order-helpers';

export class PrepareCheckoutUseCase {
  constructor(private readonly orders: IOrderRepository) {}

  /** caller must be the identity established by verified service authentication. */
  async execute(
    input: PrepareCheckoutInput,
    caller: string,
  ): Promise<PrepareCheckoutOutput> {
    requireBillingCaller(caller);
    validateUuid(input.orderId, 'orderId');
    validateUuid(input.checkoutId, 'checkoutId');
    // Validate the input shape even for replay; equality with the loaded version is a Domain rule.
    validateExpectedVersion(input.expectedVersion);
    const order = await loadOrder(this.orders, input.orderId);
    const alreadyLocked = order.isCheckingOut;
    order.prepareCheckout(input.checkoutId, input.expectedVersion);
    // Domain has verified OPEN and the same held key, before comparing an old preview version.
    if (alreadyLocked) return toPrepareCheckoutOutput(order);

    const saved = await saveCheckoutOrder(this.orders, order, input.checkoutId);
    return toPrepareCheckoutOutput(saved);
  }
}
