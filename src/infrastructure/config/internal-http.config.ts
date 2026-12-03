export interface InternalHttpOptions {
  readonly origin: string;
  readonly serviceToken: string;
  readonly timeoutMs: number;
}

export function createInternalHttpOptions(
  url: unknown,
  token: unknown,
  urlField: 'USER_SERVICE_URL' | 'MENU_SERVICE_URL' | 'TABLE_SERVICE_URL',
): InternalHttpOptions {
  const invalidUrl = urlField + ' must be an HTTP(S) origin';
  if (typeof url !== 'string') throw new Error(invalidUrl);

  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error(invalidUrl);
  }
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.pathname !== '/' ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error(invalidUrl);
  }
  if (typeof token !== 'string' || token.length === 0 || /[^!-~]/.test(token)) {
    throw new Error(
      'ORDER_SERVICE_TOKEN must be a nonempty service token without whitespace',
    );
  }
  return { origin: endpoint.origin, serviceToken: token, timeoutMs: 2000 };
}
