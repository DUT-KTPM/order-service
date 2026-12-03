import type {
  IUserGateway,
  UserAuthStatus,
} from '../../application/ports/user.gateway.interface';
import type { UserGatewayOptions } from '../config/user-gateway.config';
import {
  isUserNotFoundResponse,
  parseUserAuthStatus,
} from '../external-dtos/user-auth-status.response.dto';

export class HttpUserGateway implements IUserGateway {
  constructor(private readonly options: UserGatewayOptions) {}

  async getAuthStatus(userId: string): Promise<UserAuthStatus | null> {
    if (
      typeof userId !== 'string' ||
      userId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        userId,
      )
    ) {
      throw new Error('User auth-status requires a UUID');
    }

    const url = new URL(
      `/internal/users/${userId}/auth-status`,
      this.options.origin,
    );
    const signal = AbortSignal.timeout(this.options.timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Service-Name': 'order',
          'X-Service-Token': this.options.serviceToken,
        },
        redirect: 'error',
        signal,
      });
    } catch {
      throw new Error(
        signal.aborted
          ? 'User auth-status timed out'
          : 'User auth-status request failed',
      );
    }

    if (response.status !== 200 && response.status !== 404) {
      // Discard unexpected error bodies rather than trusting or exposing them.
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`User auth-status returned HTTP ${response.status}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        signal.aborted
          ? 'User auth-status timed out'
          : 'User service returned invalid auth-status JSON',
      );
    }

    if (response.status === 200) return parseUserAuthStatus(body, userId);
    if (isUserNotFoundResponse(body)) return null;
    throw new Error('User service returned an unexpected auth-status 404');
  }
}
