import { OrderApplicationError } from '../errors/order-application.error';

/** caller must come from verified service authentication, never a raw request header. */
export function requireBillingCaller(caller: string): void {
  if (caller !== 'billing') throw new OrderApplicationError('FORBIDDEN');
}
