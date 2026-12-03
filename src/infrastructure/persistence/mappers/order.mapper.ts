import { OrderItem } from '../../../domain/entities/order-item';
import { Order } from '../../../domain/entities/order';
import { Money } from '../../../domain/value-objects/money';
import { OrderItemOrmEntity } from '../entities/order-item.orm-entity';
import { OrderOrmEntity } from '../entities/order.orm-entity';

export class OrderMapper {
  static toDomain(row: OrderOrmEntity): Order {
    if (!Array.isArray(row.items)) {
      throw new Error('Order mapping requires the loaded items relation');
    }

    return Order.rehydrate({
      id: row.id,
      tableId: row.tableId,
      staffId: row.staffId,
      status: row.status,
      version: row.version,
      checkoutId: row.checkoutId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      closedAt: row.closedAt,
      items: row.items.map((item) => {
        if (item.orderId.toLowerCase() !== row.id.toLowerCase()) {
          throw new Error('Order item belongs to a different order');
        }

        const amount = Number(item.unitPrice);
        if (
          !Number.isSafeInteger(amount) ||
          amount < 1 ||
          String(amount) !== item.unitPrice
        ) {
          throw new Error('Order item price is not a valid stored VND amount');
        }

        return OrderItem.rehydrate({
          id: item.id,
          productId: item.productId,
          productName: item.productName,
          unitPrice: new Money(amount),
          quantity: item.quantity,
        });
      }),
    });
  }

  static toPersistence(
    order: Order,
  ): OrderOrmEntity & { items: OrderItemOrmEntity[] } {
    return Object.assign(new OrderOrmEntity(), {
      id: order.id,
      tableId: order.tableId,
      staffId: order.staffId,
      status: order.status,
      version: order.version,
      checkoutId: order.checkoutId,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      closedAt: order.closedAt,
      items: order.items.map((item) =>
        Object.assign(new OrderItemOrmEntity(), {
          id: item.id,
          orderId: order.id,
          productId: item.productId,
          productName: item.productName,
          unitPrice: String(item.unitPrice.amount),
          quantity: item.quantity,
        }),
      ),
    });
  }
}
