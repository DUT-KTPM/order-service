import { Order } from '../../domain/entities/order';
import { OrderStatus } from '../../domain/enums/order-status';

export interface OrderItemOutput {
  readonly id: string;
  readonly productId: string;
  readonly productName: string;
  readonly unitPrice: number;
  readonly quantity: number;
  readonly subtotal: number;
}

export interface OrderOutput {
  readonly id: string;
  readonly tableId: string;
  readonly staffId: string;
  readonly status: OrderStatus;
  readonly version: number;
  readonly isCheckingOut: boolean;
  readonly items: readonly OrderItemOutput[];
  readonly totalAmount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
}

/** A plain Application result, without an HTTP envelope or mutable Domain objects. */
export function toOrderOutput(order: Order): OrderOutput {
  return {
    id: order.id,
    tableId: order.tableId,
    staffId: order.staffId,
    status: order.status,
    version: order.version,
    isCheckingOut: order.isCheckingOut,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice.amount,
      quantity: item.quantity,
      subtotal: item.calculateSubtotal().amount,
    })),
    totalAmount: order.calculateTotal().amount,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    closedAt: order.closedAt?.toISOString() ?? null,
  };
}
