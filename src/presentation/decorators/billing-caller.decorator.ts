import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import {
  BillingUnauthorizedException,
  type BillingRequest,
} from '../guards/billing-caller.guard';

export const VerifiedBillingCaller = createParamDecorator(
  (_data: unknown, context: ExecutionContext): 'billing' => {
    const { billingCaller } = context
      .switchToHttp()
      .getRequest<BillingRequest>();
    if (!billingCaller) throw new BillingUnauthorizedException();
    return billingCaller;
  },
);
