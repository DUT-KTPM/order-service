import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

export const BILLING_TOKEN_DIGEST = Symbol('BILLING_TOKEN_DIGEST');

export interface BillingRequest extends Request {
  billingCaller?: 'billing';
}

export class BillingUnauthorizedException extends UnauthorizedException {}

@Injectable()
export class BillingCallerGuard implements CanActivate {
  constructor(
    @Inject(BILLING_TOKEN_DIGEST) private readonly expected: Buffer,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<BillingRequest>();
    const name = request.headers['x-service-name'];
    const token = request.headers['x-service-token'];
    // Node may combine repeated headers into a single comma-separated value.
    if (
      typeof name !== 'string' ||
      !name ||
      name.includes(',') ||
      typeof token !== 'string' ||
      !token ||
      /[^!-~]|,/.test(token)
    ) {
      throw new BillingUnauthorizedException();
    }
    if (name !== 'billing') throw new ForbiddenException();
    const actual = createHash('sha256').update(token).digest();
    if (!timingSafeEqual(this.expected, actual)) {
      throw new BillingUnauthorizedException();
    }

    request.billingCaller = 'billing';
    return true;
  }
}
