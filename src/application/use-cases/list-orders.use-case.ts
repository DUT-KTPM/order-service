import { OrderStatus } from '../../domain/enums/order-status';
import { OrderValidationError } from '../../domain/errors/order-errors';
import {
  IOrderRepository,
  OrderPage,
} from '../../domain/repositories/order.repository.interface';
import { requireActiveUser } from '../authorization/require-active-user';
import { ListOrdersInput } from '../dto/list-orders.input';
import { ListOrdersOutput } from '../dto/list-orders.output';
import { toOrderOutput } from '../dto/order.output';
import { OrderApplicationError } from '../errors/order-application.error';
import { IUserGateway } from '../ports/user.gateway.interface';
import { validateUuid } from './order-helpers';

export class ListOrdersUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly users: IUserGateway,
  ) {}

  async execute(
    input: ListOrdersInput,
    actorId: string,
  ): Promise<ListOrdersOutput> {
    validateUuid(actorId, 'actorId');
    if (input.tableId !== undefined) validateUuid(input.tableId, 'tableId');
    if (
      input.status !== undefined &&
      !Object.values(OrderStatus).includes(input.status)
    ) {
      throw new OrderValidationError('status', 'Unknown order status');
    }
    const page = input.page === undefined ? 1 : input.page;
    const limit = input.limit === undefined ? 20 : input.limit;
    if (!Number.isInteger(page) || page < 1 || page > 2147483647) {
      throw new OrderValidationError(
        'page',
        'Page must be an integer from 1 to 2147483647',
      );
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new OrderValidationError(
        'limit',
        'Limit must be an integer from 1 to 100',
      );
    }
    await requireActiveUser(this.users, actorId);
    let result: OrderPage;
    try {
      result = await this.orders.findPage({
        ...(input.tableId !== undefined ? { tableId: input.tableId } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        page,
        limit,
      });
    } catch {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        dependency: 'order-repository',
      });
    }
    return {
      orders: result.orders.map(toOrderOutput),
      page,
      limit,
      total: result.total,
    };
  }
}
