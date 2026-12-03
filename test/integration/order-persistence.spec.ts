import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { OrderItem } from '../../src/domain/entities/order-item';
import { Order } from '../../src/domain/entities/order';
import { Money } from '../../src/domain/value-objects/money';
import { OrderItemOrmEntity } from '../../src/infrastructure/persistence/entities/order-item.orm-entity';
import { OrderOrmEntity } from '../../src/infrastructure/persistence/entities/order.orm-entity';
import { OrderMapper } from '../../src/infrastructure/persistence/mappers/order.mapper';
import { CreateOrderTables1796256000000 } from '../../src/infrastructure/persistence/migrations/1796256000000-create-order-tables';
import { TypeOrmOrderRepository } from '../../src/infrastructure/persistence/repositories/typeorm-order.repository';

const testUrl = process.env.ORDER_TEST_DATABASE_URL;
const describePostgres = testUrl ? describe : describe.skip;

describePostgres('Order persistence on PostgreSQL', () => {
  const applicationName = 'order-test-' + randomUUID();
  let database: DataSource;
  let orders: TypeOrmOrderRepository;

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' ||
      !url.port ||
      url.pathname !== '/order_service_test' ||
      url.search ||
      url.hash
    ) {
      throw new Error(
        'ORDER_TEST_DATABASE_URL must target the dedicated local test database',
      );
    }
    database = new DataSource({
      type: 'postgres',
      url: url.toString(),
      entities: [OrderOrmEntity, OrderItemOrmEntity],
      migrations: [CreateOrderTables1796256000000],
      synchronize: false,
      migrationsRun: false,
      logging: false,
      applicationName,
      extra: { connectionTimeoutMillis: 5000, statement_timeout: 15000 },
    });
    await database.initialize();
    await database.runMigrations({ transaction: 'all' });
    orders = new TypeOrmOrderRepository(database);
  }, 20000);

  afterAll(async () => {
    if (database?.isInitialized) await database.destroy();
  });

  function makeItem(id: string = randomUUID()): OrderItem {
    return OrderItem.create({
      id,
      productId: randomUUID(),
      productName: 'Coffee',
      unitPrice: new Money(30000),
      quantity: 1,
    });
  }

  async function seed(item: OrderItem): Promise<Order> {
    const order = Order.create({
      id: randomUUID(),
      tableId: randomUUID(),
      staffId: randomUUID(),
    });
    order.addItem(item);
    return orders.save(order, null);
  }

  async function read(id: string): Promise<Order> {
    const order = await orders.findById(id);
    if (!order) throw new Error('Expected persisted order');
    return order;
  }

  it('rolls back both the parent version and old items when inserting a replacement item fails', async () => {
    const originalItem = makeItem();
    const original = await seed(originalItem);
    // The other order owns this ID, so PostgreSQL rejects the replacement insert.
    const occupiedItem = makeItem();
    const other = await seed(occupiedItem);

    const candidate = await read(original.id);
    candidate.updateItemQuantity(originalItem.id, 2);
    candidate.addItem(makeItem(occupiedItem.id));

    await expect(
      orders.save(candidate, original.version),
    ).rejects.toMatchObject({
      driverError: { code: '23505', constraint: 'order_items_pkey' },
    });

    expect(OrderMapper.toPersistence(await read(original.id))).toEqual(
      OrderMapper.toPersistence(original),
    );
    expect(OrderMapper.toPersistence(await read(other.id))).toEqual(
      OrderMapper.toPersistence(other),
    );
  }, 20000);

  it('allows exactly one of two concurrent writes with the same version', async () => {
    const line = makeItem();
    const original = await seed(line);
    const [first, second] = await Promise.all([
      read(original.id),
      read(original.id),
    ]);
    expect([first.version, second.version]).toEqual([
      original.version,
      original.version,
    ]);
    first.updateItemQuantity(line.id, 2);
    second.updateItemQuantity(line.id, 3);

    const blocker = database.createQueryRunner();
    await blocker.connect();
    let attempts: Promise<PromiseSettledResult<Order>[]> | undefined;
    try {
      await blocker.startTransaction();
      // Hold the row until both real UPDATE statements are waiting in PostgreSQL.
      await blocker.query(
        'SELECT id FROM orders WHERE id = $1 FOR NO KEY UPDATE',
        [original.id],
      );
      attempts = Promise.allSettled([
        orders.save(first, first.version),
        orders.save(second, second.version),
      ]);
      await waitForBothWriters();
      await blocker.commitTransaction();

      const results = await attempts;
      const successes = results.filter(
        (result) => result.status === 'fulfilled',
      );
      const conflicts = results.filter(
        (result) => result.status === 'rejected',
      );
      expect(successes).toHaveLength(1);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({
        reason: { code: 'VERSION_CONFLICT' },
      });

      const winner = successes[0].value;
      expect(winner.version).toBe(original.version + 1);
      expect(winner.items[0].quantity).toBe(
        successes[0] === results[0] ? 2 : 3,
      );
      expect(OrderMapper.toPersistence(await read(original.id))).toEqual(
        OrderMapper.toPersistence(winner),
      );
    } finally {
      try {
        if (blocker.isTransactionActive) await blocker.rollbackTransaction();
      } finally {
        await blocker.release();
        await attempts;
      }
    }
  }, 30000);

  async function waitForBothWriters(): Promise<void> {
    const deadline = Date.now() + 5000;
    do {
      const [row] = await database.query<{ waiting: number }[]>(
        `SELECT count(*)::int AS waiting
           FROM pg_stat_activity
          WHERE datname = current_database()
            AND application_name = $1
            AND wait_event_type = 'Lock'
            AND query LIKE 'UPDATE %'`,
        [applicationName],
      );
      if (row.waiting === 2) return;
      await delay(25);
    } while (Date.now() < deadline);

    throw new Error(
      'Both concurrent updates did not reach the PostgreSQL row lock',
    );
  }
});
