import type { KeyObject } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { verify } from 'jsonwebtoken';

export const JWT_PUBLIC_KEY = Symbol('JWT_PUBLIC_KEY');
const TOKEN_LIFETIME_SECONDS = 30 * 60;

export interface AuthenticatedRequest extends Request {
  actorId?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(JWT_PUBLIC_KEY) private readonly publicKey: KeyObject) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const bearer =
      typeof authorization === 'string'
        ? /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
            authorization,
          )
        : null;
    if (!bearer) throw new UnauthorizedException();

    const now = Math.floor(Date.now() / 1000);
    try {
      const claims = verify(bearer[1], this.publicKey, {
        algorithms: ['RS256'],
        issuer: 'csms-user-service',
        audience: 'csms-api',
        clockTimestamp: now,
      });
      if (
        typeof claims === 'string' ||
        typeof claims.exp !== 'number' ||
        !Number.isSafeInteger(claims.exp) ||
        claims.exp > now + TOKEN_LIFETIME_SECONDS ||
        (claims.iat !== undefined &&
          (!Number.isSafeInteger(claims.iat) ||
            claims.iat > now ||
            claims.exp <= claims.iat ||
            claims.exp - claims.iat > TOKEN_LIFETIME_SECONDS)) ||
        typeof claims.sub !== 'string' ||
        claims.sub.length !== 36 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          claims.sub,
        )
      ) {
        throw new UnauthorizedException();
      }

      request.actorId = claims.sub;
      return true;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
