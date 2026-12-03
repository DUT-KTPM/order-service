import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { requireActiveStaff } from '../../src/application/authorization/require-active-staff';
import { requireActiveUser } from '../../src/application/authorization/require-active-user';
import { createUserGatewayOptions } from '../../src/infrastructure/config/user-gateway.config';
import { HttpUserGateway } from '../../src/infrastructure/gateways/http-user.gateway';

const userId = 'abcdef00-0000-4000-8000-000000000001';
const otherId = 'abcdef00-0000-4000-8000-000000000002';
const token = 'test-only-order-token';

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

describe('HTTP User gateway', () => {
  let server: Server;
  let origin: string;
  let respond: (request: IncomingMessage, response: ServerResponse) => void;
  let requests: IncomingMessage[];

  beforeEach(async () => {
    requests = [];
    respond = (_request, response) => {
      json(response, 200, {
        data: { id: userId, role: 'STAFF', status: 'ACTIVE' },
      });
    };
    server = createServer((request, response) => {
      requests.push(request);
      respond(request, response);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected TCP address');
    origin = 'http://127.0.0.1:' + address.port;
  });

  afterEach(async () => {
    if (!server.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  });

  function gateway(): HttpUserGateway {
    return new HttpUserGateway(createUserGatewayOptions(origin, token));
  }

  it('sends only the Order service identity and reads current User data', async () => {
    const actor = await requireActiveUser(gateway(), userId.toUpperCase());

    expect(actor).toEqual({ id: userId, role: 'STAFF', status: 'ACTIVE' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'GET',
      url: '/internal/users/' + userId.toUpperCase() + '/auth-status',
      headers: {
        accept: 'application/json',
        'x-service-name': 'order',
        'x-service-token': token,
      },
    });
    expect(requests[0].headers.authorization).toBeUndefined();
  });

  it('lets Application distinguish a locked account from a different active role', async () => {
    respond = (_request, response) =>
      json(response, 200, {
        data: { id: userId, role: 'STAFF', status: 'LOCKED' },
      });
    await expect(requireActiveUser(gateway(), userId)).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
    respond = (_request, response) =>
      json(response, 200, {
        data: { id: userId, role: 'MANAGER', status: 'ACTIVE' },
      });
    await expect(requireActiveStaff(gateway(), userId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('returns null only for the contract USER_NOT_FOUND response', async () => {
    respond = (_request, response) =>
      json(response, 404, {
        error: {
          code: 'USER_NOT_FOUND',
          message: 'User not found',
          details: null,
        },
      });
    const adapter = gateway();
    await expect(adapter.getAuthStatus(userId)).resolves.toBeNull();
    await expect(requireActiveUser(adapter, userId)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it.each([
    [401, { error: { code: 'UNAUTHORIZED' } }],
    [403, { error: { code: 'FORBIDDEN' } }],
    [
      404,
      {
        error: { code: 'NOT_FOUND', message: 'Route not found', details: null },
      },
    ],
    [500, { error: { message: 'upstream-only detail' } }],
    [503, { error: { code: 'DEPENDENCY_UNAVAILABLE' } }],
    [200, { data: { id: otherId, role: 'STAFF', status: 'ACTIVE' } }],
    [200, { data: { id: userId, role: 'ADMIN', status: 'ACTIVE' } }],
    [200, { data: { id: userId, role: 'STAFF', status: 'UNKNOWN' } }],
    [
      200,
      { data: { id: userId, role: 'STAFF', status: 'ACTIVE', extra: true } },
    ],
  ] as const)(
    'fails closed on HTTP %i with an unusable auth-status result',
    async (status, body) => {
      respond = (_request, response) => json(response, status, body);
      await expect(requireActiveUser(gateway(), userId)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
        details: { dependency: 'user' },
      });
      expect(requests).toHaveLength(1);
    },
  );

  it('does not expose malformed response text', async () => {
    respond = (_request, response) => response.end('upstream-only detail');
    await expect(gateway().getAuthStatus(userId)).rejects.toThrow(
      'User service returned invalid auth-status JSON',
    );
  });

  it('does not send the token to a redirect target', async () => {
    respond = (_request, response) =>
      response.writeHead(302, { location: '/redirect-target' }).end();
    await expect(requireActiveUser(gateway(), userId)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
    expect(requests.map((request) => request.url)).toEqual([
      '/internal/users/' + userId + '/auth-status',
    ]);
  });

  it('times out even if User sends headers but never completes its response body', async () => {
    respond = (_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"data":');
    };
    const adapter = new HttpUserGateway({
      ...createUserGatewayOptions(origin, token),
      timeoutMs: 250,
    });
    await expect(adapter.getAuthStatus(userId)).rejects.toThrow(
      'User auth-status timed out',
    );
    expect(requests).toHaveLength(1);
  });

  it('rejects invalid IDs before making an HTTP request', async () => {
    await expect(gateway().getAuthStatus('../different-path')).rejects.toThrow(
      'User auth-status requires a UUID',
    );
    expect(requests).toHaveLength(0);
  });
});
