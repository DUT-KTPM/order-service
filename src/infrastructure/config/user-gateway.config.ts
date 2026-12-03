import {
  createInternalHttpOptions,
  type InternalHttpOptions,
} from './internal-http.config';

export type UserGatewayOptions = InternalHttpOptions;

export function createUserGatewayOptions(
  url: unknown,
  token: unknown,
): UserGatewayOptions {
  return createInternalHttpOptions(url, token, 'USER_SERVICE_URL');
}
