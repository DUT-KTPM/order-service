import { Order } from '../entities/order';
import { OrderStatus } from '../enums/order-status';

export interface OrderListQuery {
  readonly tableId?: string;
  readonly status?: OrderStatus;
  readonly page: number;
  readonly limit: number;
}

export interface OrderPage {
  readonly orders: readonly Order[];
  /** Total matching orders before pagination; non-negative safe integer. */
  readonly total: number;
}

export interface IOrderRepository {
  /** Return a detached aggregate or null; UUID lookup is case-insensitive. */
  findById(id: string): Promise<Order | null>;

  /** OPEN includes checkout-locked orders. UUID lookup is case-insensitive. */
  findOpenByTableId(tableId: string): Promise<Order | null>;

  /** Filter before paging; createdAt DESC, id DESC breaks ties. Detached aggregates. */
  findPage(query: OrderListQuery): Promise<OrderPage>;

  /**
   * null: insert only; number: CAS update or throw OrderRuleError(VERSION_CONFLICT).
   * Persist Order/items atomically; increment changed updates and return the saved aggregate.
   */
  save(order: Order, expectedVersion: number | null): Promise<Order>;
}
