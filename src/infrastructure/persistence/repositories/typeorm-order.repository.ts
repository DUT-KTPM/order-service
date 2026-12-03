import {
  DataSource,
  FindOptionsWhere,
  In,
  QueryFailedError,
  Repository,
} from 'typeorm';
import type { Order } from '../../../domain/entities/order';
import { OrderStatus } from '../../../domain/enums/order-status';
import { OpenOrderConflictError } from '../../../domain/errors/open-order-conflict.error';
import { OrderRuleError } from '../../../domain/errors/order-errors';
import { OrderIdentityConflictError } from '../../../domain/errors/order-identity-conflict.error';
import type {
  IOrderRepository,
  OrderListQuery,
  OrderPage,
} from '../../../domain/repositories/order.repository.interface';
import { OrderItemOrmEntity } from '../entities/order-item.orm-entity';
import { OrderOrmEntity } from '../entities/order.orm-entity';
import { OrderMapper } from '../mappers/order.mapper';

// Stay below PostgreSQL's parameter limit for bulk inserts.
const ITEM_INSERT_BATCH_SIZE = 1000;

export class TypeOrmOrderRepository implements IOrderRepository {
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

  async save(order: Order, expectedVersion: number | null): Promise<Order> {
    if (expectedVersion !== null && order.version !== expectedVersion) {
      throw new OrderRuleError('VERSION_CONFLICT');
    }
    const { items, ...row } = OrderMapper.toPersistence(order);

    try {
      return await this.dataSource.transaction(
        'READ COMMITTED',
        async (manager) => {
          const orders = manager.getRepository(OrderOrmEntity);
          const lines = manager.getRepository(OrderItemOrmEntity);

          if (expectedVersion === null) {
            await orders.insert(row);
          } else {
            const updated = await orders.update(
              { id: row.id, version: expectedVersion },
              {
                status: row.status,
                checkoutId: row.checkoutId,
                updatedAt: row.updatedAt,
                closedAt: row.closedAt,
                version: () => '"version" + 1',
              },
            );
            if (updated.affected !== 1) {
              throw new OrderRuleError('VERSION_CONFLICT');
            }

            // Only replace this order's lines after winning the version check.
            await lines.delete({ orderId: row.id });
          }

          for (
            let offset = 0;
            offset < items.length;
            offset += ITEM_INSERT_BATCH_SIZE
          ) {
            await lines.insert(
              items.slice(offset, offset + ITEM_INSERT_BATCH_SIZE),
            );
          }

          const saved = await this.findOne({ id: row.id }, orders);
          if (!saved) throw new Error('Saved order could not be reloaded');
          return saved;
        },
      );
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as Error & {
          code?: string;
          constraint?: string;
        };
        if (code === '23505') {
          if (constraint === 'orders_pkey' && expectedVersion === null) {
            throw new OrderIdentityConflictError();
          }
          if (constraint === 'uq_orders_open_table') {
            throw new OpenOrderConflictError();
          }
        }
      }
      throw error;
    }
  }

  private async findOne(
    where: FindOptionsWhere<OrderOrmEntity>,
    orders: Repository<OrderOrmEntity> = this.dataSource.getRepository(
      OrderOrmEntity,
    ),
  ): Promise<Order | null> {
    // Both lookups match at most one order by the primary key or OPEN-table index.
    const row = await orders
      .createQueryBuilder('orders')
      .leftJoinAndSelect('orders.items', 'items')
      .where(where)
      .orderBy('items.id', 'ASC')
      .getOne();

    return row === null ? null : OrderMapper.toDomain(row);
  }
}
