import { OrderStatus } from '../../domain/enums/order-status';
import { OrderRuleError } from '../../domain/errors/order-errors';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireActiveStaff } from '../authorization/require-active-staff';
import { CancelOrderInput } from '../dto/cancel-order.input';
import { OrderOutput, toOrderOutput } from '../dto/order.output';
import { OrderApplicationError } from '../errors/order-application.error';
import { ITableGateway } from '../ports/table.gateway.interface';
import { IUserGateway } from '../ports/user.gateway.interface';
import {
  loadOrder,
  saveEditedOrder,
  validateOrderCommand,
} from './order-helpers';

export class CancelOrderUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly tables: ITableGateway,
    private readonly users: IUserGateway,
  ) {}

  async execute(
    input: CancelOrderInput,
    actorId: string,
  ): Promise<OrderOutput> {
    validateOrderCommand(input.orderId, input.expectedVersion, actorId);
    await requireActiveStaff(this.users, actorId);
    const order = await loadOrder(this.orders, input.orderId);
    let result: OrderOutput;
    // A replay can carry the version from before the first successful cancellation.
    if (order.status === OrderStatus.CANCELLED) {
      result = toOrderOutput(order);
    } else {
      if (order.version !== input.expectedVersion)
        throw new OrderRuleError('VERSION_CONFLICT');
      order.cancel();
      result = await saveEditedOrder(this.orders, order, input.expectedVersion);
    }

    // Release only after confirmed persistence. Never release after an ambiguous save.
    try {
      await this.tables.release(order.tableId, order.id);
    } catch {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        orderId: order.id,
        dependency: 'table',
        manualReconciliationRequired: true,
      });
    }
    return result;
  }
}
