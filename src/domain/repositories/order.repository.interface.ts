import { Order } from '../entities/order';

export interface IOrderRepository {
  /** Return a detached aggregate or null; UUID lookup is case-insensitive. */
  findById(id: string): Promise<Order | null>;

  /**
   * null: insert only; number: CAS update or throw OrderRuleError(VERSION_CONFLICT).
   * Persist Order/items atomically; increment changed updates and return the saved aggregate.
   */
  save(order: Order, expectedVersion: number | null): Promise<Order>;
}
