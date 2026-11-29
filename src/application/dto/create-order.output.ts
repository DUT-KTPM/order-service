import { OrderOutput } from './order.output';

export interface CreateOrderOutput {
  readonly order: OrderOutput;
  /** Presentation will translate true/false to first-create/replay responses. */
  readonly created: boolean;
}
