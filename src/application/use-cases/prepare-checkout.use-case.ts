import { Order } from '../../domain/entities/order';
import { OrderRuleError } from '../../domain/errors/order-errors';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireBillingCaller } from '../authorization/require-billing-caller';
import { PrepareCheckoutInput } from '../dto/prepare-checkout.input';
import {
  PrepareCheckoutOutput,
  toPrepareCheckoutOutput,
} from '../dto/prepare-checkout.output';
import { OrderApplicationError } from '../errors/order-application.error';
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

    let saved: Order;
    try {
      saved = await this.orders.save(order, input.expectedVersion);
    } catch (error) {
      if (error instanceof OrderRuleError && error.code === 'VERSION_CONFLICT')
        throw error;
      // A failed response may hide a committed lock. Never infer an unlock or retry the write.
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        orderId: order.id,
        checkoutId: order.checkoutId,
        dependency: 'order-repository',
        manualReconciliationRequired: true,
      });
    }
    return toPrepareCheckoutOutput(saved);
  }
}
