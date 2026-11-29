export interface IIdGenerator {
  /** Generate a fresh UUID for a new order line, not for create-order retries. */
  nextId(): string;
}
