import { OrderApplicationError } from '../../application/errors/order-application.error';
import type { ITableGateway } from '../../application/ports/table.gateway.interface';
import type { InternalHttpOptions } from '../config/internal-http.config';
import {
  isServiceUuid,
  readServiceErrorCode,
} from '../external-dtos/internal-response';
import type { TableOwnershipRequestDto } from '../external-dtos/table-ownership.request.dto';
import {
  parseTableReleasedResponse,
  validateTableOccupiedResponse,
} from '../external-dtos/table-ownership.response.dto';
import { requestInternalJson } from './internal-http';

export class HttpTableGateway implements ITableGateway {
  constructor(private readonly options: InternalHttpOptions | null) {}

  async occupy(tableId: string, orderId: string): Promise<void> {
    const body = await this.changeOwnership('occupy', tableId, orderId);
    validateTableOccupiedResponse(body, tableId, orderId);
  }

  async release(tableId: string, orderId: string): Promise<boolean> {
    const body = await this.changeOwnership('release', tableId, orderId);
    return parseTableReleasedResponse(body, orderId);
  }

  private async changeOwnership(
    action: 'occupy' | 'release',
    tableId: string,
    orderId: string,
  ): Promise<unknown> {
    if (!isServiceUuid(tableId) || !isServiceUuid(orderId))
      throw new Error('Table ownership requires UUIDs');
    const request: TableOwnershipRequestDto = { orderId };
    const { status, body } = await requestInternalJson(
      this.options,
      `/internal/tables/${tableId}/${action}`,
      'Table ' + action,
      action === 'occupy' ? [200, 404, 409] : [200, 404],
      { method: 'POST', body: request },
    );
    if (status === 200) return body;

    const code = readServiceErrorCode(body);
    if (status === 404 && code === 'TABLE_NOT_FOUND')
      throw new OrderApplicationError(code);
    if (
      status === 409 &&
      (code === 'TABLE_INACTIVE' || code === 'TABLE_OCCUPIED')
    ) {
      throw new OrderApplicationError(code);
    }
    throw new Error('Table returned an unexpected ' + action + ' error');
  }
}
