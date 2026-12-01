import { Order } from '../../domain/entities/order';
import { OrderRuleError } from '../../domain/errors/order-errors';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { OrderApplicationError } from '../errors/order-application.error';

/** Persist against the loaded version; callers skip this helper for no-op replay. */
export async function saveCheckoutOrder(
  orders: IOrderRepository,
  order: Order,
  checkoutId: string,
): Promise<Order> {
  try {
    return await orders.save(order, order.version);
  } catch (error) {
    if (error instanceof OrderRuleError && error.code === 'VERSION_CONFLICT')
      throw error;
    // A failed response may hide a committed change. Never compensate or retry here.
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      orderId: order.id,
      // Keep the request key even when abort cleared the aggregate's lock.
      checkoutId: checkoutId.toLowerCase(),
      dependency: 'order-repository',
      manualReconciliationRequired: true,
    });
  }
}
