import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireActiveStaff } from '../authorization/require-active-staff';
import { OrderOutput } from '../dto/order.output';
import { RemoveOrderItemInput } from '../dto/remove-order-item.input';
import { IUserGateway } from '../ports/user.gateway.interface';
import {
  loadOrderForEdit,
  saveEditedOrder,
  validateItemCommand,
  validateUuid,
} from './order-item-helpers';

export class RemoveOrderItemUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly users: IUserGateway,
  ) {}

  async execute(
    input: RemoveOrderItemInput,
    actorId: string,
  ): Promise<OrderOutput> {
    validateItemCommand(input.orderId, input.expectedVersion, actorId);
    validateUuid(input.itemId, 'itemId');
    await requireActiveStaff(this.users, actorId);
    const order = await loadOrderForEdit(
      this.orders,
      input.orderId,
      input.expectedVersion,
    );
    order.removeItem(input.itemId);
    return saveEditedOrder(this.orders, order, input.expectedVersion);
  }
}
