import { Order } from '../entities/order';

export interface IOrderRepository {
  /** Return the aggregate or null; UUID lookup is case-insensitive. */
  findById(id: string): Promise<Order | null>;

  save(order: Order, expectedVersion: number | null): Promise<Order>;
}
