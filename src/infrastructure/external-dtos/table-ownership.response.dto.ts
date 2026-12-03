import { isServiceUuid, readServiceData } from './internal-response';

export function validateTableOccupiedResponse(
  response: unknown,
  tableId: string,
  orderId: string,
): void {
  const data = readServiceData(response, 3);
  if (
    data?.status !== 'OCCUPIED' ||
    typeof data.id !== 'string' ||
    data.id.toLowerCase() !== tableId.toLowerCase() ||
    typeof data.currentOrderId !== 'string' ||
    data.currentOrderId.toLowerCase() !== orderId.toLowerCase()
  ) {
    throw new Error('Table returned an invalid occupy response');
  }
}

export function parseTableReleasedResponse(
  response: unknown,
  orderId: string,
): boolean {
  const data = readServiceData(response, 3);
  if (data) {
    const { released, status, currentOrderId } = data;
    if (released === true && status === 'AVAILABLE' && currentOrderId === null)
      return true;
    if (
      released === false &&
      (((status === 'AVAILABLE' || status === 'INACTIVE') &&
        currentOrderId === null) ||
        (status === 'OCCUPIED' &&
          isServiceUuid(currentOrderId) &&
          currentOrderId.toLowerCase() !== orderId.toLowerCase()))
    )
      return false;
  }
  throw new Error('Table returned an invalid release response');
}
