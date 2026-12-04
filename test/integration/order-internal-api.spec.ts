import { generateKeyPairSync } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApplication } from '../../src/create-application';
import { OrderItem } from '../../src/domain/entities/order-item';
import { Order } from '../../src/domain/entities/order';
import { OrderRuleError } from '../../src/domain/errors/order-errors';
import type { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';
import { Money } from '../../src/domain/value-objects/money';
import { createBillingTokenDigest } from '../../src/infrastructure/config/billing-auth.config';
import { OrderMapper } from '../../src/infrastructure/persistence/mappers/order.mapper';
import { TypeOrmOrderRepository } from '../../src/infrastructure/persistence/repositories/typeorm-order.repository';

const id = '00000000-0000-4000-8000-000000000001';
const tableId = '00000000-0000-4000-8000-000000000002';
const actorId = '00000000-0000-4000-8000-000000000003';
const checkoutId = '00000000-0000-4000-8000-000000000004';
const otherCheckoutId = '00000000-0000-4000-8000-000000000005';
const token = 'billing-token-only-for-http-tests-123';
const orderToken = 'outbound-order-token-only-for-tests-456';
const path = '/internal/orders/' + id;

function createOrder(withItem = true): Order {
  const order = Order.create({ id, tableId, staffId: actorId });
  if (withItem) {
    order.addItem(
      OrderItem.create({
        id: '00000000-0000-4000-8000-000000000006',
        productId: '00000000-0000-4000-8000-000000000007',
        productName: 'Coffee',
        unitPrice: new Money(30000),
        quantity: 2,
      }),
    );
  }
  return order;
}

describe('Order internal Billing API', () => {
  let app: INestApplication;
  let stored: ReturnType<typeof OrderMapper.toPersistence>;
  let jwt: string;
  const originalEnv = { ...process.env };
  const repository: jest.Mocked<IOrderRepository> = {
    findById: jest.fn(),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest.fn(),
  };

  beforeAll(async () => {
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
    jwt = sign({ sub: actorId }, key.privateKey, {
      algorithm: 'RS256',
      issuer: 'csms-user-service',
      audience: 'csms-api',
      expiresIn: 1800,
    });
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_ENABLED: 'true',
      DATABASE_URL: 'postgresql://example.invalid/neondb?sslmode=require',
      USER_SERVICE_URL: 'http://127.0.0.1:1',
      ORDER_SERVICE_TOKEN: orderToken,
      BILLING_SERVICE_TOKEN: token,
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
    stored = OrderMapper.toPersistence(createOrder());
    repository.findById.mockImplementation(async (orderId) =>
      orderId === id ? OrderMapper.toDomain(stored) : null,
    );
    repository.save.mockImplementation(async (order, expectedVersion) => {
      if (expectedVersion !== stored.version)
        throw new OrderRuleError('VERSION_CONFLICT');
      stored = OrderMapper.toPersistence(order);
      stored.version += 1;
      return OrderMapper.toDomain(stored);
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      process.env = originalEnv;
    }
  });

  const billing = { 'X-Service-Name': 'billing', 'X-Service-Token': token };
  const api = () => request(app.getHttpServer());
  const get = () => api().get(path).set(billing);
  const post = (action: string, body: object) =>
    api()
      .post(path + '/' + action)
      .set(billing)
      .send(body);
  const prepare = () =>
    post('prepare-checkout', { checkoutId, expectedVersion: 1 });

  it('rejects requests without service credentials on all four routes, even with a user JWT', async () => {
    const auth = 'Bearer ' + jwt;
    const response = await api()
      .get(path)
      .set('Authorization', auth)
      .expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(response.headers['www-authenticate']).toBeUndefined();
    for (const action of ['prepare-checkout', 'mark-paid', 'abort-checkout']) {
      await api()
        .post(path + '/' + action)
        .set('Authorization', auth)
        .send({ checkoutId })
        .expect(401);
    }
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it.each([
    ['billing', orderToken, 401, 'UNAUTHORIZED'],
    ['billing', 'invalid-token', 401, 'UNAUTHORIZED'],
    ['billing', token + ',other-token', 401, 'UNAUTHORIZED'],
    ['billing,billing', token, 401, 'UNAUTHORIZED'],
    ['order', token, 403, 'FORBIDDEN'],
  ] as const)(
    'rejects invalid credentials claiming caller %s',
    async (name, supplied, status, code) => {
      const result = await api()
        .get(path)
        .set({ 'X-Service-Name': name, 'X-Service-Token': supplied })
        .expect(status);
      expect(result.body.error).toMatchObject({ code, details: null });
      expect(JSON.stringify(result.body)).not.toContain(supplied);
      expect(repository.findById).not.toHaveBeenCalled();
    },
  );

  it('rejects reuse of the outbound Order token in inbound configuration', () => {
    expect(() => createBillingTokenDigest(orderToken, orderToken)).toThrow(
      'BILLING_SERVICE_TOKEN',
    );
  });

  it('reads the snapshot and prepares once, then marks paid and repeats safely', async () => {
    expect((await get().expect(200)).body.data.checkoutId).toBeNull();
    const locked = await prepare().expect(200);
    expect(locked.body.data).toEqual({
      orderId: id,
      tableId,
      checkoutId,
      status: 'OPEN',
      version: 2,
      items: [{ productName: 'Coffee', unitPrice: 30000, quantity: 2 }],
      totalAmount: 60000,
    });
    expect((await prepare().expect(200)).body).toEqual(locked.body);
    const paid = await post('mark-paid', { checkoutId }).expect(200);
    expect(paid.body.data).toMatchObject({
      orderId: id,
      status: 'PAID',
      version: 3,
    });
    expect(paid.body.data.closedAt).toEqual(expect.any(String));
    expect((await post('mark-paid', { checkoutId }).expect(200)).body).toEqual(
      paid.body,
    );
    expect((await get().expect(200)).body.data).toMatchObject({
      checkoutId,
      isCheckingOut: false,
    });
    expect(repository.save).toHaveBeenCalledTimes(2);
  });

  it('rejects abort with a different key and lets Billing abort the matching lock once', async () => {
    await prepare().expect(200);
    const wrongKey = await post('abort-checkout', {
      checkoutId: otherCheckoutId,
    }).expect(409);
    expect(wrongKey.body.error.code).toBe('INVALID_CHECKOUT_ID');
    const aborted = await post('abort-checkout', { checkoutId }).expect(200);
    expect(aborted.body.data).toEqual({
      orderId: id,
      aborted: true,
      version: 3,
      isCheckingOut: false,
    });
    const replay = await post('abort-checkout', { checkoutId }).expect(200);
    expect(replay.body.data).toEqual({ ...aborted.body.data, aborted: false });
    expect((await get().expect(200)).body.data).toMatchObject({
      status: 'OPEN',
      checkoutId: null,
    });
    expect(repository.save).toHaveBeenCalledTimes(2);
  });

  it('reports an empty order, a stale version and a missing order using the contract statuses', async () => {
    stored = OrderMapper.toPersistence(createOrder(false));
    expect((await prepare().expect(422)).body.error.code).toBe(
      'ORDER_IS_EMPTY',
    );

    const stale = await post('prepare-checkout', {
      checkoutId,
      expectedVersion: 2,
    }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    repository.findById.mockResolvedValueOnce(null);
    expect((await get().expect(404)).body.error.code).toBe('ORDER_NOT_FOUND');
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('validates checkout bodies and path parameters before loading an order', async () => {
    await post('prepare-checkout', { checkoutId, expectedVersion: '1' }).expect(
      400,
    );
    await post('mark-paid', { checkoutId: 'not-uuid' }).expect(400);
    await post('abort-checkout', { checkoutId, caller: 'billing' }).expect(400);
    await api().get('/internal/orders/not-uuid').set(billing).expect(400);
    expect(repository.findById).not.toHaveBeenCalled();
  });

  it('reports repository unavailability without returning a storage error', async () => {
    repository.save.mockRejectedValueOnce(new Error('private-storage-details'));
    const unavailable = await prepare().expect(503);
    expect(unavailable.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: {
        orderId: id,
        checkoutId,
        dependency: 'order-repository',
        manualReconciliationRequired: true,
      },
    });
    expect(JSON.stringify(unavailable.body)).not.toContain(
      'private-storage-details',
    );
  });

  it('requires both named headers in the documented internal security scheme', async () => {
    const { body } = await api().get('/docs-json').expect(200);
    expect(body.paths['/internal/orders/{id}'].get.security).toEqual([
      { serviceName: [], serviceToken: [] },
    ]);
    expect(
      body.paths['/internal/orders/{id}/prepare-checkout'].post.responses,
    ).toHaveProperty('422');
    expect(body.components.securitySchemes.serviceToken.name).toBe(
      'X-Service-Token',
    );
  });
});
