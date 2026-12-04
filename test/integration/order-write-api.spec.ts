import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApplication } from '../../src/create-application';
import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderRuleError } from '../../src/domain/errors/order-errors';
import type { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { OrderMapper } from '../../src/infrastructure/persistence/mappers/order.mapper';
import { TypeOrmOrderRepository } from '../../src/infrastructure/persistence/repositories/typeorm-order.repository';

const actorId = '00000000-0000-4000-8000-000000000001';
const orderId = '00000000-0000-4000-8000-000000000002';
const tableId = '00000000-0000-4000-8000-000000000003';
const productId = '00000000-0000-4000-8000-000000000004';
const unknownItemId = '00000000-0000-4000-8000-000000000005';
const serviceToken = 'test-only-order-token';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const createBody = { orderId, tableId };
const addBody = { productId, quantity: 2, expectedVersion: 1 };

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

describe('Public Order write API', () => {
  let app: INestApplication;
  let server: Server;
  let calls: string[];
  let role: 'STAFF' | 'MANAGER';
  let account: 'ACTIVE' | 'LOCKED';
  let sellingPrice: number;
  let productAvailable: boolean;
  let tableOccupyStatus: number;
  let tableReleaseStatus: number;
  let stored: ReturnType<typeof OrderMapper.toPersistence> | null;
  const originalEnv = { ...process.env };
  const repository: jest.Mocked<IOrderRepository> = {
    findById: jest.fn(),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest.fn(),
  };
  const authorization =
    'Bearer ' +
    sign({ sub: actorId, role: 'STAFF' }, key.privateKey, {
      algorithm: 'RS256',
      issuer: 'csms-user-service',
      audience: 'csms-api',
      expiresIn: 1800,
    });

  beforeAll(async () => {
    server = createServer((incoming, response) => {
      const url = incoming.url ?? '';
      calls.push(url);
      incoming.resume();
      if (
        incoming.headers['x-service-name'] !== 'order' ||
        incoming.headers['x-service-token'] !== serviceToken
      ) {
        json(response, 403, {});
      } else if (url === '/internal/users/' + actorId + '/auth-status') {
        json(response, 200, { data: { id: actorId, role, status: account } });
      } else if (url === '/internal/products/' + productId) {
        json(response, 200, {
          data: {
            id: productId,
            name: 'Cà phê',
            sellingPrice,
            status: productAvailable ? 'AVAILABLE' : 'UNAVAILABLE',
          },
        });
      } else if (url === '/internal/tables/' + tableId + '/occupy') {
        if (tableOccupyStatus === 409) {
          json(response, 409, {
            error: {
              code: 'TABLE_OCCUPIED',
              message: 'Occupied',
              details: null,
            },
          });
        } else {
          json(response, 200, {
            data: { id: tableId, status: 'OCCUPIED', currentOrderId: orderId },
          });
        }
      } else if (url === '/internal/tables/' + tableId + '/release') {
        if (tableReleaseStatus === 503) json(response, 503, {});
        else
          json(response, 200, {
            data: { released: true, status: 'AVAILABLE', currentOrderId: null },
          });
      } else {
        json(response, 404, {});
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP address');
    const origin = 'http://127.0.0.1:' + address.port;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_ENABLED: 'true',
      DATABASE_URL: 'postgresql://example.invalid/neondb?sslmode=require',
      USER_SERVICE_URL: origin,
      MENU_SERVICE_URL: origin,
      TABLE_SERVICE_URL: origin,
      ORDER_SERVICE_TOKEN: serviceToken,
      JWT_PUBLIC_KEY: key.publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString(),
    });
    const module = await Test.createTestingModule({
      imports: [await AppModule.register()],
    })
      .overrideProvider(DataSource)
      .useValue({ isInitialized: false })
      .overrideProvider(TypeOrmOrderRepository)
      .useValue(repository)
      .compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
  });

  beforeEach(() => {
    calls = [];
    role = 'STAFF';
    account = 'ACTIVE';
    stored = null;
    sellingPrice = 30000;
    productAvailable = true;
    tableOccupyStatus = 200;
    tableReleaseStatus = 200;
    repository.findById.mockImplementation(async (id) =>
      stored?.id === id ? OrderMapper.toDomain(stored) : null,
    );
    repository.save.mockImplementation(async (order, expectedVersion) => {
      if (expectedVersion !== null && stored?.version !== expectedVersion) {
        throw new OrderRuleError('VERSION_CONFLICT');
      }
      stored = OrderMapper.toPersistence(order);
      if (expectedVersion !== null) stored.version = expectedVersion + 1;
      return OrderMapper.toDomain(stored);
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
      if (server?.listening) {
        const closed = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await closed;
      }
    } finally {
      process.env = originalEnv;
    }
  });

  function api() {
    return request(app.getHttpServer());
  }

  const itemsPath = '/api/orders/' + orderId + '/items';

  function create() {
    return api()
      .post('/api/orders')
      .set('Authorization', authorization)
      .send(createBody);
  }

  function add() {
    return api()
      .post(itemsPath)
      .set('Authorization', authorization)
      .send(addBody);
  }

  function cancel(expectedVersion: number) {
    return api()
      .post('/api/orders/' + orderId + '/cancel')
      .set('Authorization', authorization)
      .send({ expectedVersion });
  }

  it('creates once with 201, then returns the stored order with 200 without occupying twice', async () => {
    const first = await create().expect(201);
    expect(first.body.data).toMatchObject({
      id: orderId,
      tableId,
      staffId: actorId,
      status: OrderStatus.OPEN,
      version: 1,
    });
    const replay = await create().expect(200);
    expect(replay.body).toEqual(first.body);
    expect(calls.filter((url) => url.endsWith('/occupy'))).toHaveLength(1);
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it('adds at the current Menu price, rejects a price change on increase, then decreases and deletes', async () => {
    await create().expect(201);
    const added = await add().expect(200);
    expect(added.body.data).toMatchObject({
      version: 2,
      totalAmount: 60000,
      items: [{ unitPrice: 30000, quantity: 2 }],
    });
    const { id } = added.body.data.items[0] as { id: string };
    const path = itemsPath + '/' + id;
    sellingPrice = 35000;

    const changed = await api()
      .patch(path)
      .set('Authorization', authorization)
      .send({ quantity: 3, expectedVersion: 2 })
      .expect(409);
    expect(changed.body.error.code).toBe('PRODUCT_PRICE_CHANGED');

    const reduced = await api()
      .patch(path)
      .set('Authorization', authorization)
      .send({ quantity: 1, expectedVersion: 2 })
      .expect(200);
    expect(reduced.body.data).toMatchObject({
      version: 3,
      items: [{ unitPrice: 30000, quantity: 1 }],
    });

    const removed = await api()
      .delete(path + '?expectedVersion=3')
      .set('Authorization', authorization)
      .expect(200);
    expect(removed.body.data).toMatchObject({
      version: 4,
      status: OrderStatus.OPEN,
      items: [],
      totalAmount: 0,
    });
    expect(
      calls.filter((url) => url.startsWith('/internal/products/')),
    ).toHaveLength(2);
  });

  it('maps stale writes, unavailable products and missing items to contract codes', async () => {
    await create().expect(201);
    productAvailable = false;
    expect((await add().expect(409)).body.error.code).toBe(
      'PRODUCT_UNAVAILABLE',
    );
    const stale = await api()
      .post(itemsPath)
      .set('Authorization', authorization)
      .send({ ...addBody, expectedVersion: 2 })
      .expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    const missing = await api()
      .delete(itemsPath + '/' + unknownItemId + '?expectedVersion=1')
      .set('Authorization', authorization)
      .expect(404);
    expect(missing.body.error.code).toBe('ORDER_ITEM_NOT_FOUND');
    expect(repository.save).toHaveBeenCalledTimes(1);
  });

  it('reports a Table conflict without writing a new order', async () => {
    tableOccupyStatus = 409;
    expect((await create().expect(409)).body.error.code).toBe('TABLE_OCCUPIED');
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('keeps a cancelled order when Table fails and permits retry to release without writing again', async () => {
    await create().expect(201);
    tableReleaseStatus = 503;
    const failure = await cancel(1).expect(503);
    expect(failure.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: {
        orderId,
        dependency: 'table',
        manualReconciliationRequired: true,
      },
    });
    expect(stored).toMatchObject({ status: OrderStatus.CANCELLED, version: 2 });

    tableReleaseStatus = 200;
    const replay = await cancel(1).expect(200);
    expect(replay.body.data).toMatchObject({
      status: OrderStatus.CANCELLED,
      version: 2,
    });
    expect(repository.save).toHaveBeenCalledTimes(2);
    expect(calls.filter((url) => url.endsWith('/release'))).toHaveLength(2);
  });

  it('uses the current User role and status for writes despite a valid Staff claim', async () => {
    role = 'MANAGER';
    expect((await create().expect(403)).body.error.code).toBe('FORBIDDEN');
    role = 'STAFF';
    account = 'LOCKED';
    expect((await create().expect(403)).body.error.code).toBe('ACCOUNT_LOCKED');
    expect(repository.findById).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
    expect(calls.every((url) => url.endsWith('/auth-status'))).toBe(true);
  });

  it('rejects invalid or extra inputs and requires JWT before invoking a use case', async () => {
    await api().post('/api/orders').send(createBody).expect(401);
    await api()
      .post('/api/orders')
      .set('Authorization', authorization)
      .send({ ...createBody, staffId: actorId })
      .expect(400);
    await api()
      .post(itemsPath)
      .set('Authorization', authorization)
      .send({ ...addBody, quantity: '2' })
      .expect(400);
    await api()
      .post(itemsPath)
      .set('Authorization', authorization)
      .send({ ...addBody, unitPrice: 1 })
      .expect(400);
    await api()
      .delete(itemsPath + '/' + unknownItemId)
      .set('Authorization', authorization)
      .expect(400);
    await api()
      .delete(itemsPath + '/' + unknownItemId + '?expectedVersion=1e2')
      .set('Authorization', authorization)
      .expect(400);
    expect(calls).toHaveLength(0);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('documents all public write routes and both create response statuses', async () => {
    const { body } = await api().get('/docs-json').expect(200);
    expect(body.paths['/api/orders'].post.responses).toHaveProperty('201');
    expect(body.paths['/api/orders'].post.responses).toHaveProperty('200');
    expect(body.paths['/api/orders/{id}/items'].post).toBeDefined();
    expect(body.paths['/api/orders/{id}/items/{itemId}'].patch).toBeDefined();
    expect(
      body.paths['/api/orders/{id}/items/{itemId}'].delete.parameters,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'expectedVersion',
          in: 'query',
          required: true,
        }),
      ]),
    );
    expect(body.paths['/api/orders/{id}/cancel'].post.security).toEqual([
      { bearerAuth: [] },
    ]);
  });
});
