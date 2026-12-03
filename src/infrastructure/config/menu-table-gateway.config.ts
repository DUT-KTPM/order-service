import {
  createInternalHttpOptions,
  type InternalHttpOptions,
} from './internal-http.config';

export function createMenuGatewayOptions(
  url: unknown,
  token: unknown,
): InternalHttpOptions {
  return createInternalHttpOptions(url, token, 'MENU_SERVICE_URL');
}

export function createTableGatewayOptions(
  url: unknown,
  token: unknown,
): InternalHttpOptions {
  return createInternalHttpOptions(url, token, 'TABLE_SERVICE_URL');
}
