import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { loadAvailableProduct } from '../../src/application/use-cases/order-helpers';
import {
  createMenuGatewayOptions,
  createTableGatewayOptions,
} from '../../src/infrastructure/config/menu-table-gateway.config';
import { HttpMenuGateway } from '../../src/infrastructure/gateways/http-menu.gateway';
import { HttpTableGateway } from '../../src/infrastructure/gateways/http-table.gateway';

const id = 'abcdef00-0000-4000-8000-000000000001';
const orderId = 'abcdef00-0000-4000-8000-000000000002';
const otherOrderId = 'abcdef00-0000-4000-8000-000000000003';
const token = 'test-only-order-token';
const product = {
  id,
  name: 'Cà phê',
  sellingPrice: 30_000,
  status: 'AVAILABLE',
};

function json(response: ServerResponse, status: number, body: unknown): void {
  response
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(body));
}

function failure(code: string) {
  return { error: { code, message: 'Stub service error', details: null } };
}

describe('Order HTTP gateways for Menu and Table', () => {
  let server: Server;
  let origin: string;
  let requests: { request: IncomingMessage; body: string }[];
  let respond: (response: ServerResponse) => void;

  beforeEach(async () => {
    requests = [];
    respond = (response) => json(response, 200, { data: product });
    server = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        requests.push({ request, body });
        respond(response);
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected a TCP address');
    origin = 'http://127.0.0.1:' + address.port;
  });

  afterEach(async () => {
    if (!server.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });

  function menu() {
    return new HttpMenuGateway(createMenuGatewayOptions(origin, token));
  }

  function table() {
    return new HttpTableGateway(createTableGatewayOptions(origin, token));
  }

  function expectCall(method: string, url: string, body = '') {
    expect(requests.at(-1)).toMatchObject({
      request: {
        method,
        url,
        headers: { 'x-service-name': 'order', 'x-service-token': token },
      },
      body,
    });
  }

  it('looks up a product using Order credentials and preserves the official price', async () => {
    await expect(menu().getProduct(id.toUpperCase())).resolves.toEqual(product);
    expectCall('GET', '/internal/products/' + id.toUpperCase());
    expect(requests[0].request.headers.authorization).toBeUndefined();
  });

  it('returns UNAVAILABLE to Application instead of treating the product as missing', async () => {
    const unavailable = { ...product, status: 'UNAVAILABLE' };
    respond = (response) => json(response, 200, { data: unavailable });
    await expect(menu().getProduct(id)).resolves.toEqual(unavailable);
    await expect(loadAvailableProduct(menu(), id)).rejects.toMatchObject({
      code: 'PRODUCT_UNAVAILABLE',
    });
  });

  it('distinguishes PRODUCT_NOT_FOUND from a missing upstream route', async () => {
    respond = (response) => json(response, 404, failure('PRODUCT_NOT_FOUND'));
    await expect(menu().getProduct(id)).resolves.toBeNull();
    respond = (response) => json(response, 404, failure('NOT_FOUND'));
    await expect(loadAvailableProduct(menu(), id)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      details: { dependency: 'menu' },
    });
  });

  it.each([
    { ...product, id: otherOrderId },
    { ...product, sellingPrice: '30000' },
    { ...product, sellingPrice: Number.MAX_SAFE_INTEGER + 1 },
    { ...product, name: '' },
  ])('rejects an invalid product snapshot', async (payload) => {
    respond = (response) => json(response, 200, { data: payload });
    await expect(menu().getProduct(id)).rejects.toThrow(
      'invalid internal product response',
    );
  });

  it('sends the order ID and confirms that the requested table is occupied by that order', async () => {
    respond = (response) =>
      json(response, 200, {
        data: { id, status: 'OCCUPIED', currentOrderId: orderId },
      });
    await expect(table().occupy(id, orderId)).resolves.toBeUndefined();
    expectCall(
      'POST',
      '/internal/tables/' + id + '/occupy',
      JSON.stringify({ orderId }),
    );
    expect(requests[0].request.headers['content-type']).toBe(
      'application/json',
    );
    expect(requests).toHaveLength(1);
  });

  it.each([
    [404, 'TABLE_NOT_FOUND'],
    [409, 'TABLE_INACTIVE'],
    [409, 'TABLE_OCCUPIED'],
  ] as const)(
    'preserves the Table occupy error %i %s',
    async (status, code) => {
      respond = (response) => json(response, status, failure(code));
      await expect(table().occupy(id, orderId)).rejects.toMatchObject({ code });
      expect(requests).toHaveLength(1);
    },
  );

  it('rejects an occupy response for the wrong owner', async () => {
    respond = (response) =>
      json(response, 200, {
        data: { id, status: 'OCCUPIED', currentOrderId: otherOrderId },
      });
    await expect(table().occupy(id, orderId)).rejects.toThrow(
      'invalid occupy response',
    );
    expect(requests).toHaveLength(1);
  });

  it.each([
    [true, 'AVAILABLE', null],
    [false, 'AVAILABLE', null],
    [false, 'INACTIVE', null],
    [false, 'OCCUPIED', otherOrderId],
  ] as const)(
    'returns released=%s for a valid %s result',
    async (released, status, currentOrderId) => {
      respond = (response) =>
        json(response, 200, { data: { released, status, currentOrderId } });
      await expect(table().release(id, orderId)).resolves.toBe(released);
      expectCall(
        'POST',
        '/internal/tables/' + id + '/release',
        JSON.stringify({ orderId }),
      );
    },
  );

  it.each([
    { released: true, status: 'OCCUPIED', currentOrderId: otherOrderId },
    { released: false, status: 'OCCUPIED', currentOrderId: orderId },
    { released: false, status: 'AVAILABLE', currentOrderId: otherOrderId },
  ])('rejects an inconsistent release result', async (payload) => {
    respond = (response) => json(response, 200, { data: payload });
    await expect(table().release(id, orderId)).rejects.toThrow(
      'invalid release response',
    );
  });

  it('preserves TABLE_NOT_FOUND on release', async () => {
    respond = (response) => json(response, 404, failure('TABLE_NOT_FOUND'));
    await expect(table().release(id, orderId)).rejects.toMatchObject({
      code: 'TABLE_NOT_FOUND',
    });
  });

  it('rejects a redirect without following it with Order credentials', async () => {
    respond = (response) =>
      response.writeHead(302, { location: '/redirect' }).end();
    await expect(table().occupy(id, orderId)).rejects.toThrow(
      'Table occupy request failed',
    );
    expect(requests.map(({ request }) => request.url)).toEqual([
      '/internal/tables/' + id + '/occupy',
    ]);
  });

  it('bounds an uncertain Table write by a timeout and makes just one attempt', async () => {
    respond = (response) => response.writeHead(200).write('{"data":');
    const adapter = new HttpTableGateway({
      ...createTableGatewayOptions(origin, token),
      timeoutMs: 250,
    });
    await expect(adapter.occupy(id, orderId)).rejects.toThrow(
      'Table occupy timed out',
    );
    expect(requests).toHaveLength(1);
  });

  it('rejects an upstream error without exposing the body', async () => {
    respond = (response) =>
      json(response, 503, failure('upstream-only-detail'));
    await expect(menu().getProduct(id)).rejects.toThrow(
      'Menu product lookup returned HTTP 503',
    );
    expect(requests).toHaveLength(1);
  });
});
