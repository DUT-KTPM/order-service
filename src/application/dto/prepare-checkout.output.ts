import { Order } from '../../domain/entities/order';
import { OrderStatus } from '../../domain/enums/order-status';

export interface PrepareCheckoutOutput {
  readonly orderId: string;
  readonly tableId: string;
  readonly checkoutId: string;
  readonly status: OrderStatus.OPEN;
  readonly version: number;
  readonly items: readonly {
    readonly productName: string;
    readonly unitPrice: number;
    readonly quantity: number;
  }[];
  readonly totalAmount: number;
}

/** Build from the confirmed stored lock, including its persisted version. */
export function toPrepareCheckoutOutput(order: Order): PrepareCheckoutOutput {
  if (order.status !== OrderStatus.OPEN || order.checkoutId === null) {
    throw new Error('Expected a checkout-locked OPEN order');
  }
  return {
    orderId: order.id,
    tableId: order.tableId,
    checkoutId: order.checkoutId,
    status: order.status,
    version: order.version,
    items: order.items.map((item) => ({
      productName: item.productName,
      unitPrice: item.unitPrice.amount,
      quantity: item.quantity,
    })),
    totalAmount: order.calculateTotal().amount,
  };
}
