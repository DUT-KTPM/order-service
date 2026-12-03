import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../guards/jwt-auth.guard';

export const ActorId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const { actorId } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (!actorId) throw new UnauthorizedException();
    return actorId;
  },
);
