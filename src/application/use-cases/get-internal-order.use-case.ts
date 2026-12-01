import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireBillingCaller } from '../authorization/require-billing-caller';
import { GetOrderInput } from '../dto/get-order.input';
import {
  InternalOrderOutput,
  toInternalOrderOutput,
} from '../dto/internal-order.output';
import { loadOrder, validateUuid } from './order-helpers';

export class GetInternalOrderUseCase {
  constructor(private readonly orders: IOrderRepository) {}

  async execute(
    input: GetOrderInput,
    caller: string,
  ): Promise<InternalOrderOutput> {
    requireBillingCaller(caller);
    validateUuid(input.orderId, 'orderId');
    return toInternalOrderOutput(await loadOrder(this.orders, input.orderId));
  }
}
