import { Order } from '../../domain/entities/order';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireActiveUser } from '../authorization/require-active-user';
import { GetActiveOrderInput } from '../dto/get-active-order.input';
import { OrderOutput, toOrderOutput } from '../dto/order.output';
import { OrderApplicationError } from '../errors/order-application.error';
import { IUserGateway } from '../ports/user.gateway.interface';
import { validateUuid } from './order-helpers';

export class GetActiveOrderUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly users: IUserGateway,
  ) {}

  async execute(
    input: GetActiveOrderInput,
    actorId: string,
  ): Promise<OrderOutput | null> {
    validateUuid(input.tableId, 'tableId');
    validateUuid(actorId, 'actorId');
    await requireActiveUser(this.users, actorId);
    let order: Order | null;
    try {
      order = await this.orders.findOpenByTableId(input.tableId);
    } catch {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        dependency: 'order-repository',
      });
    }
    return order === null ? null : toOrderOutput(order);
  }
}
