import { OrderStatus } from '../../domain/enums/order-status';

export interface ListOrdersInput {
  readonly tableId?: string;
  readonly status?: OrderStatus;
  readonly page?: number;
  readonly limit?: number;
}
