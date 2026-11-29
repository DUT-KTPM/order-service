import { OrderItem } from '../../domain/entities/order-item';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { Money } from '../../domain/value-objects/money';
import { requireActiveStaff } from '../authorization/require-active-staff';
import { AddOrderItemInput } from '../dto/add-order-item.input';
import { OrderOutput } from '../dto/order.output';
import { IIdGenerator } from '../ports/id-generator.interface';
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

export class AddOrderItemUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly menu: IMenuGateway,
    private readonly users: IUserGateway,
    private readonly ids: IIdGenerator,
  ) {}

  async execute(
    input: AddOrderItemInput,
    actorId: string,
  ): Promise<OrderOutput> {
    validateItemCommand(input.orderId, input.expectedVersion, actorId);
    validateUuid(input.productId, 'productId');
    validateItemQuantity(input.quantity);
    await requireActiveStaff(this.users, actorId);
    const order = await loadOrderForEdit(
      this.orders,
      input.orderId,
      input.expectedVersion,
    );
    const product = await loadAvailableProduct(this.menu, input.productId);
    order.addItem(
      OrderItem.create({
        id: this.ids.nextId(),
        productId: product.id,
        productName: product.name,
        unitPrice: new Money(product.sellingPrice),
        quantity: input.quantity,
      }),
    );
    return saveEditedOrder(this.orders, order, input.expectedVersion);
  }
}
