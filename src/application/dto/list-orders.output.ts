import { OrderOutput } from './order.output';

export interface ListOrdersOutput {
  readonly orders: readonly OrderOutput[];
  readonly page: number;
  readonly limit: number;
  readonly total: number;
}
