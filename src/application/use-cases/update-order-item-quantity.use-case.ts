import { OrderRuleError } from '../../domain/errors/order-errors';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { requireActiveStaff } from '../authorization/require-active-staff';
import { OrderOutput, toOrderOutput } from '../dto/order.output';
import { UpdateOrderItemQuantityInput } from '../dto/update-order-item-quantity.input';
import { OrderApplicationError } from '../errors/order-application.error';
import { IMenuGateway } from '../ports/menu.gateway.interface';
import { IUserGateway } from '../ports/user.gateway.interface';
import {
  loadAvailableProduct,
  loadOrderForEdit,
  saveEditedOrder,
  validateItemCommand,
  validateItemQuantity,
  validateUuid,
} from './order-item-helpers';

export class UpdateOrderItemQuantityUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly menu: IMenuGateway,
    private readonly users: IUserGateway,
  ) {}

  async execute(
    input: UpdateOrderItemQuantityInput,
    actorId: string,
  ): Promise<OrderOutput> {
    validateItemCommand(input.orderId, input.expectedVersion, actorId);
    validateUuid(input.itemId, 'itemId');
    validateItemQuantity(input.quantity);
    await requireActiveStaff(this.users, actorId);
    const order = await loadOrderForEdit(
      this.orders,
      input.orderId,
      input.expectedVersion,
    );
    const item = order.items.find(
      (line) => line.id.toLowerCase() === input.itemId.toLowerCase(),
    );
    if (!item) throw new OrderRuleError('ORDER_ITEM_NOT_FOUND');
    if (input.quantity > item.quantity) {
      const current = await loadAvailableProduct(this.menu, item.productId);
      if (current.sellingPrice !== item.unitPrice.amount) {
        throw new OrderApplicationError('PRODUCT_PRICE_CHANGED');
      }
    }
    // Domain checks State/checkout lock even when the requested quantity is unchanged.
    order.updateItemQuantity(input.itemId, input.quantity);
    if (input.quantity === item.quantity) return toOrderOutput(order);
    return saveEditedOrder(this.orders, order, input.expectedVersion);
  }
}
