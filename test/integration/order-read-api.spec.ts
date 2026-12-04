import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sign, type JwtPayload, type SignOptions } from 'jsonwebtoken';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApplication } from '../../src/create-application';
import { TypeOrmOrderRepository } from '../../src/infrastructure/persistence/repositories/typeorm-order.repository';
import { Order } from '../../src/domain/entities/order';
import { OrderStatus } from '../../src/domain/enums/order-status';
import type { IOrderRepository } from '../../src/domain/repositories/order.repository.interface';

const actorId = 'abcdef00-0000-4000-8000-000000000001';
const orderId = 'abcdef00-0000-4000-8000-000000000002';
const tableId = 'abcdef00-0000-4000-8000-000000000003';
const stored = Order.create({ id: orderId, tableId, staffId: actorId });
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
const unrelatedKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceToken = 'test-only-order-token';

function jwt(payload: JwtPayload = {}, options: SignOptions = {}): string {
  return sign(
    { sub: actorId, exp: Math.floor(Date.now() / 1000) + 600, ...payload },
    key.privateKey,
    {
      algorithm: 'RS256',
      issuer: 'csms-user-service',
      audience: 'csms-api',
      ...options,
    },
  );
}

describe('Public Order read API', () => {
  let app: INestApplication;
  let userServer: Server;
  let userRequests: string[];
  let upstreamStatus: number;
  let upstreamBody: unknown;
  const originalEnv = { ...process.env };
  const repository: jest.Mocked<IOrderRepository> = {
    findById: jest.fn(),
    findOpenByTableId: jest.fn(),
    findPage: jest.fn(),
    save: jest.fn(),
  };

  beforeAll(async () => {
    userServer = createServer((incoming, outgoing) => {
      userRequests.push(incoming.url ?? '');
      if (
        incoming.headers['x-service-name'] !== 'order' ||
        incoming.headers['x-service-token'] !== serviceToken
      ) {
        outgoing.writeHead(403).end();
        return;
      }
      outgoing
        .writeHead(upstreamStatus, { 'content-type': 'application/json' })
        .end(JSON.stringify(upstreamBody));
    });
    userServer.listen(0, '127.0.0.1');
    await once(userServer, 'listening');
    const address = userServer.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP address');

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_ENABLED = 'true';
    delete process.env.MENU_SERVICE_URL;
    delete process.env.TABLE_SERVICE_URL;
    delete process.env.BILLING_SERVICE_TOKEN;
    process.env.DATABASE_URL =
      'postgresql://example.invalid/neondb?sslmode=require';
    process.env.USER_SERVICE_URL = 'http://127.0.0.1:' + address.port;
    process.env.ORDER_SERVICE_TOKEN = serviceToken;
    process.env.JWT_PUBLIC_KEY = key.publicKey
      .export({ type: 'spki', format: 'pem' })
      .toString()
      .replace(/\n/g, '\\n');

    const testModule = await Test.createTestingModule({
      imports: [await AppModule.register()],
    })
      .overrideProvider(DataSource)
      .useValue({ isInitialized: false })
      .overrideProvider(TypeOrmOrderRepository)
      .useValue(repository)
      .compile();
    app = testModule.createNestApplication();
    configureApplication(app);
    await app.init();
  });

  beforeEach(() => {
    userRequests = [];
    upstreamStatus = 200;
    upstreamBody = { data: { id: actorId, role: 'STAFF', status: 'ACTIVE' } };
    repository.findById.mockResolvedValue(stored);
    repository.findOpenByTableId.mockResolvedValue(stored);
    repository.findPage.mockResolvedValue({ orders: [stored], total: 21 });
  });

  afterAll(async () => {
    try {
      await app?.close();
      if (userServer?.listening) {
        const closed = once(userServer, 'close');
        userServer.close();
        userServer.closeAllConnections();
        await closed;
      }
    } finally {
      process.env = originalEnv;
    }
  });

  function get(path: string, token = jwt()) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', 'Bearer ' + token);
  }

  it('lists filtered orders using the verified subject, current User status and default limit', async () => {
    upstreamBody = { data: { id: actorId, role: 'MANAGER', status: 'ACTIVE' } };
    const response = await get(
      '/api/orders?tableId=' + tableId + '&status=OPEN&page=2',
      jwt({ role: 'STAFF' }),
    ).expect(200);

    expect(userRequests).toEqual([
      '/internal/users/' + actorId + '/auth-status',
    ]);
    expect(repository.findPage).toHaveBeenCalledWith({
      tableId,
      status: OrderStatus.OPEN,
      page: 2,
      limit: 20,
    });
    expect(response.body).toMatchObject({
      data: [{ id: orderId, items: [], totalAmount: 0 }],
      meta: { page: 2, limit: 20, total: 21 },
    });
    expect(response.body.data[0]).not.toHaveProperty('checkoutId');
  });

  it('looks up a detail and returns the contract error when the order is missing', async () => {
    const found = await get('/api/orders/' + orderId).expect(200);
    expect(found.body.data.id).toBe(orderId);
    repository.findById.mockResolvedValue(null);
    const missing = await get('/api/orders/' + orderId).expect(404);
    expect(missing.body.error.code).toBe('ORDER_NOT_FOUND');
  });

  it('takes the active route instead of treating active as an order ID', async () => {
    await get('/api/orders/active?tableId=' + tableId).expect(200);
    expect(repository.findOpenByTableId).toHaveBeenCalledWith(tableId);
    expect(repository.findById).not.toHaveBeenCalled();

    repository.findOpenByTableId.mockResolvedValue(null);
    const response = await get('/api/orders/active?tableId=' + tableId).expect(
      200,
    );
    expect(response.body).toEqual({ data: null });
  });

  it.each([
    '/api/orders?page=1e2',
    '/api/orders?page=1&page=2',
    '/api/orders?limit=101',
    '/api/orders?status=UNKNOWN',
    '/api/orders?actorId=' + actorId,
    '/api/orders/active',
    '/api/orders/not-a-uuid',
  ])(
    'rejects invalid input %s before calling User or PostgreSQL',
    async (path) => {
      const response = await get(path).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(userRequests).toEqual([]);
      expect(repository.findPage).not.toHaveBeenCalled();
      expect(repository.findOpenByTableId).not.toHaveBeenCalled();
      expect(repository.findById).not.toHaveBeenCalled();
    },
  );

  it('rejects an absent bearer token', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/orders')
      .expect(401);
    expect(response.headers['www-authenticate']).toBe('Bearer');
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(userRequests).toEqual([]);
  });

  const invalidTokens: [string, () => string][] = [
    ['malformed', () => 'not-a-jwt'],
    [
      'invalid signature',
      () =>
        sign({ sub: actorId }, unrelatedKey.privateKey, {
          algorithm: 'RS256',
          issuer: 'csms-user-service',
          audience: 'csms-api',
          expiresIn: '5m',
        }),
    ],
    [
      'unsupported algorithm',
      () =>
        sign({ sub: actorId }, 'test-only-secret', {
          algorithm: 'HS256',
          issuer: 'csms-user-service',
          audience: 'csms-api',
          expiresIn: '5m',
        }),
    ],
    ['wrong issuer', () => jwt({}, { issuer: 'other-user-service' })],
    ['wrong audience', () => jwt({}, { audience: 'different-api' })],
    ['expired', () => jwt({ exp: Math.floor(Date.now() / 1000) - 10 })],
    [
      'missing expiry',
      () =>
        sign({ sub: actorId }, key.privateKey, {
          algorithm: 'RS256',
          issuer: 'csms-user-service',
          audience: 'csms-api',
        }),
    ],
    ['long lifetime', () => jwt({ exp: Math.floor(Date.now() / 1000) + 3600 })],
    ['invalid subject', () => jwt({ sub: 'not-a-uuid' })],
  ];
  it.each(invalidTokens)(
    'rejects a %s token before calling User',
    async (_name, buildToken) => {
      const response = await get('/api/orders', buildToken()).expect(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
      expect(userRequests).toEqual([]);
      expect(repository.findPage).not.toHaveBeenCalled();
    },
  );

  it('denies a locked account even when its JWT is valid', async () => {
    upstreamBody = { data: { id: actorId, role: 'STAFF', status: 'LOCKED' } };
    const response = await get(
      '/api/orders',
      jwt({ status: 'ACTIVE', role: 'STAFF' }),
    ).expect(403);
    expect(response.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(repository.findPage).not.toHaveBeenCalled();
  });

  it('rejects a subject no longer found by User', async () => {
    upstreamStatus = 404;
    upstreamBody = {
      error: {
        code: 'USER_NOT_FOUND',
        message: 'User not found',
        details: null,
      },
    };
    const response = await get('/api/orders').expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(repository.findPage).not.toHaveBeenCalled();
  });

  it('reports dependency failures without exposing upstream or database diagnostics', async () => {
    upstreamStatus = 503;
    upstreamBody = {
      error: {
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'sensitive upstream detail',
      },
    };
    const unavailableUser = await get('/api/orders').expect(503);
    expect(unavailableUser.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'user' },
    });
    expect(JSON.stringify(unavailableUser.body)).not.toContain(
      'sensitive upstream detail',
    );
    expect(repository.findPage).not.toHaveBeenCalled();

    upstreamStatus = 200;
    upstreamBody = { data: { id: actorId, role: 'STAFF', status: 'ACTIVE' } };
    repository.findPage.mockRejectedValue(
      new Error('sensitive database detail'),
    );
    const unavailableRepo = await get('/api/orders').expect(503);
    expect(unavailableRepo.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'order-repository' },
    });
    expect(JSON.stringify(unavailableRepo.body)).not.toContain(
      'sensitive database detail',
    );
  });

  it('documents the enabled public routes with Bearer auth', async () => {
    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    expect(response.body.paths['/api/orders'].get.security).toEqual([
      { bearerAuth: [] },
    ]);
    expect(
      response.body.paths['/api/orders/active'].get.responses['200'],
    ).toBeDefined();
    expect(
      response.body.paths['/api/orders/{id}'].get.responses['404'],
    ).toBeDefined();
    expect(response.body.paths['/api/orders'].post).toBeDefined();
    expect(response.body.paths['/internal/orders/{id}']).toBeUndefined();
  });

  it('keeps reads available when Table is not configured and reports a dependency failure on create', async () => {
    repository.findById.mockResolvedValueOnce(null);
    const response = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', 'Bearer ' + jwt())
      .send({ orderId, tableId })
      .expect(503);
    expect(response.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'table' },
    });
    expect(repository.save).not.toHaveBeenCalled();
    await get('/api/orders').expect(200);
  });
});
