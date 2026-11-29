export interface ITableGateway {
  occupy(tableId: string, orderId: string): Promise<void>;
}
