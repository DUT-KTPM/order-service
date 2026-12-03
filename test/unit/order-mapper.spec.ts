import { DataSource } from 'typeorm';
import { Order } from '../../src/domain/entities/order';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderItemOrmEntity } from '../../src/infrastructure/persistence/entities/order-item.orm-entity';
import { OrderOrmEntity } from '../../src/infrastructure/persistence/entities/order.orm-entity';
import { OrderMapper } from '../../src/infrastructure/persistence/mappers/order.mapper';

const orderId = '00000000-0000-4000-8000-000000000001';
const tableId = '00000000-0000-4000-8000-000000000002';
const staffId = '00000000-0000-4000-8000-000000000003';
const checkoutId = '00000000-0000-4000-8000-000000000004';
const openedAt = new Date('2026-12-03T01:00:00Z');
const updatedAt = new Date('2026-12-03T02:00:00Z');

function row(): OrderOrmEntity & { items: OrderItemOrmEntity[] } {
  return {
    id: orderId,
    tableId,
    staffId,
    status: OrderStatus.OPEN,
    version: 7,
    checkoutId,
    createdAt: openedAt,
    updatedAt,
    closedAt: null,
    items: [
      {
        id: '00000000-0000-4000-8000-000000000005',
        orderId,
        productId: '00000000-0000-4000-8000-000000000006',
        productName: 'Cà phê',
        unitPrice: '30000',
        quantity: 2,
      },
    ],
  };
}

describe('Order persistence mapping', () => {
  it.each([
    [OrderStatus.OPEN, checkoutId, true, null, 'CHECKOUT_IN_PROGRESS'],
    [OrderStatus.PAID, checkoutId, false, updatedAt, 'ORDER_ALREADY_PAID'],
    [OrderStatus.CANCELLED, null, false, updatedAt, 'ORDER_ALREADY_CANCELLED'],
  ] as const)(
    'restores %s with its original values and behavior',
    (status, key, locked, closedAt, code) => {
      const stored = { ...row(), status, checkoutId: key, closedAt };
      const order = OrderMapper.toDomain(stored);

      expect(order.isCheckingOut).toBe(locked);
      expect(order.calculateTotal().amount).toBe(60000);
      expect(() => order.updateItemQuantity(stored.items[0].id, 1)).toThrow(
        expect.objectContaining({ code }),
      );
      expect(OrderMapper.toPersistence(order)).toEqual(stored);
    },
  );

  it('distinguishes a loaded empty order from missing item data', () => {
    const stored = { ...row(), checkoutId: null, items: [] };
    expect(OrderMapper.toDomain(stored).items).toEqual([]);
    expect(OrderMapper.toDomain(stored).calculateTotal().amount).toBe(0);
    expect(() => OrderMapper.toDomain({ ...stored, items: undefined })).toThrow(
      'Order mapping requires the loaded items relation',
    );
  });

  it('rejects a line from another order', () => {
    const stored = row();
    stored.items[0].orderId = tableId;
    expect(() => OrderMapper.toDomain(stored)).toThrow(
      'Order item belongs to a different order',
    );
  });

  it('round trips the largest supported price without rounding', () => {
    const stored = row();
    stored.items[0].unitPrice = '9007199254740991';
    stored.items[0].quantity = 1;
    const order = OrderMapper.toDomain(stored);
    expect(order.calculateTotal().amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(OrderMapper.toPersistence(order).items[0].unitPrice).toBe(
      '9007199254740991',
    );
  });

  it.each(['9007199254740993', '1.00000000000000001', '0'])(
    'rejects an invalid stored price %s',
    (unitPrice) => {
      const stored = row();
      stored.items[0].unitPrice = unitPrice;
      stored.items[0].quantity = 1;
      expect(() => OrderMapper.toDomain(stored)).toThrow(
        'Order item price is not a valid stored VND amount',
      );
    },
  );

  it('maps a new domain order with stable identifiers and no item rows', () => {
    const order = Order.create({ id: orderId, tableId, staffId }, openedAt);
    expect(OrderMapper.toPersistence(order)).toEqual({
      id: orderId,
      tableId,
      staffId,
      status: OrderStatus.OPEN,
      version: 1,
      checkoutId: null,
      createdAt: openedAt,
      updatedAt: openedAt,
      closedAt: null,
      items: [],
    });
  });

  it('builds PostgreSQL mapping metadata without opening a connection', async () => {
    class MetadataDataSource extends DataSource {
      buildForTest(): Promise<void> {
        return this.buildMetadatas();
      }
    }
    const source = new MetadataDataSource({
      type: 'postgres',
      entities: [OrderOrmEntity, OrderItemOrmEntity],
    });

    await source.buildForTest();
    const orders = source.getMetadata(OrderOrmEntity);
    const items = source.getMetadata(OrderItemOrmEntity);
    expect(orders.tableName).toBe('orders');
    expect(items.tableName).toBe('order_items');
    expect(
      items.columns.filter((column) => column.databaseName === 'order_id'),
    ).toHaveLength(1);
    expect(items.findColumnWithPropertyName('unitPrice')?.type).toBe('bigint');
    expect(items.foreignKeys).toHaveLength(1);
    expect(items.foreignKeys[0]).toMatchObject({
      referencedEntityMetadata: orders,
      onDelete: 'RESTRICT',
    });
    expect(orders.foreignKeys).toHaveLength(0);
  });
});
