import { Order } from '../../domain/entities/order';
import { OrderStatus } from '../../domain/enums/order-status';

export interface MarkOrderPaidOutput {
  readonly orderId: string;
  readonly status: OrderStatus.PAID;
  readonly version: number;
  readonly closedAt: string;
}

export function toMarkOrderPaidOutput(order: Order): MarkOrderPaidOutput {
  if (order.status !== OrderStatus.PAID || order.closedAt === null) {
    throw new Error('Expected a PAID order with a close time');
  }
  return {
    orderId: order.id,
    status: order.status,
    version: order.version,
    closedAt: order.closedAt.toISOString(),
  };
}
