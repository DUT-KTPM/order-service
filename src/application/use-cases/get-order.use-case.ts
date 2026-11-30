import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireActiveUser } from '../authorization/require-active-user';
import { GetOrderInput } from '../dto/get-order.input';
import { OrderOutput, toOrderOutput } from '../dto/order.output';
import { IUserGateway } from '../ports/user.gateway.interface';
import { loadOrder, validateUuid } from './order-helpers';

export class GetOrderUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly users: IUserGateway,
  ) {}

  async execute(input: GetOrderInput, actorId: string): Promise<OrderOutput> {
    validateUuid(input.orderId, 'orderId');
    validateUuid(actorId, 'actorId');
    await requireActiveUser(this.users, actorId);
    return toOrderOutput(await loadOrder(this.orders, input.orderId));
  }
}
