export interface ITableGateway {
  occupy(tableId: string, orderId: string): Promise<void>;

  /** Atomic matching-owner release. false is a successful no-op, including another owner. */
  release(tableId: string, orderId: string): Promise<boolean>;
}
