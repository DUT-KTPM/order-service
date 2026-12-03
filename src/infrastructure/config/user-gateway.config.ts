export interface UserGatewayOptions {
  readonly origin: string;
  readonly serviceToken: string;
  readonly timeoutMs: number;
}

export function createUserGatewayOptions(
  url: unknown,
  token: unknown,
): UserGatewayOptions {
  if (typeof url !== 'string') {
    throw new Error('USER_SERVICE_URL must be an HTTP(S) origin');
  }
  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error('USER_SERVICE_URL must be an HTTP(S) origin');
  }
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error('USER_SERVICE_URL must be an HTTP(S) origin');
  }
  if (typeof token !== 'string' || token.length === 0 || /[^!-~]/.test(token)) {
    throw new Error(
      'ORDER_SERVICE_TOKEN must be a nonempty service token without whitespace',
    );
  }
  return { origin: endpoint.origin, serviceToken: token, timeoutMs: 2000 };
}
