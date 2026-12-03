import { DataSource, FindOptionsWhere, In } from 'typeorm';
import type { Order } from '../../../domain/entities/order';
import { OrderStatus } from '../../../domain/enums/order-status';
import type {
  IOrderRepository,
  OrderListQuery,
  OrderPage,
} from '../../../domain/repositories/order.repository.interface';
import { OrderItemOrmEntity } from '../entities/order-item.orm-entity';
import { OrderOrmEntity } from '../entities/order.orm-entity';
import { OrderMapper } from '../mappers/order.mapper';

export class TypeOrmOrderRepository implements Pick<
  IOrderRepository,
  'findById' | 'findOpenByTableId' | 'findPage'
> {
  constructor(private readonly dataSource: DataSource) {}

  findById(id: string): Promise<Order | null> {
    return this.findOne({ id });
  }

  findOpenByTableId(tableId: string): Promise<Order | null> {
    return this.findOne({ tableId, status: OrderStatus.OPEN });
  }

  async findPage(query: OrderListQuery): Promise<OrderPage> {
    const where: FindOptionsWhere<OrderOrmEntity> = {};
    if (query.tableId !== undefined) where.tableId = query.tableId;
    if (query.status !== undefined) where.status = query.status;

    // Keep the count, orders and items on the same PostgreSQL snapshot.
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      const orders = manager.getRepository(OrderOrmEntity);
      const total = await orders.count({ where });
      if (!Number.isSafeInteger(total) || total < 0) {
        throw new Error('Order count exceeds the supported range');
      }

      const skip = (query.page - 1) * query.limit;
      if (skip >= total) return { orders: [], total };

      // Apply OFFSET and LIMIT to orders before loading their one-to-many items.
      const page = await orders.find({
        where,
        order: { createdAt: 'DESC', id: 'DESC' },
        skip,
        take: query.limit,
      });
      const items = await manager.getRepository(OrderItemOrmEntity).find({
        where: { orderId: In(page.map((order) => order.id)) },
        order: { id: 'ASC' },
      });

      const itemsByOrder = new Map<string, OrderItemOrmEntity[]>();
      for (const item of items) {
        const lines = itemsByOrder.get(item.orderId);
        if (lines) lines.push(item);
        else itemsByOrder.set(item.orderId, [item]);
      }

      return {
        orders: page.map((row) =>
          OrderMapper.toDomain({
            ...row,
            items: itemsByOrder.get(row.id) ?? [],
          }),
        ),
        total,
      };
    });
  }

  private async findOne(
    where: FindOptionsWhere<OrderOrmEntity>,
  ): Promise<Order | null> {
    // Both lookups match at most one order by the primary key or OPEN-table index.
    const row = await this.dataSource
      .getRepository(OrderOrmEntity)
      .createQueryBuilder('orders')
      .leftJoinAndSelect('orders.items', 'items')
      .where(where)
      .orderBy('items.id', 'ASC')
      .getOne();

    return row === null ? null : OrderMapper.toDomain(row);
  }
}
