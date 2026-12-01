import { Order } from '../../domain/entities/order';
import { OrderOutput, toOrderOutput } from './order.output';

export interface InternalOrderOutput extends OrderOutput {
  readonly checkoutId: string | null;
}

export function toInternalOrderOutput(order: Order): InternalOrderOutput {
  return { ...toOrderOutput(order), checkoutId: order.checkoutId };
}
