import type {
  IMenuGateway,
  MenuProduct,
} from '../../application/ports/menu.gateway.interface';
import type { InternalHttpOptions } from '../config/internal-http.config';
import {
  isServiceUuid,
  readServiceErrorCode,
} from '../external-dtos/internal-response';
import { parseMenuProductResponse } from '../external-dtos/menu-product.response.dto';
import { requestInternalJson } from './internal-http';

export class HttpMenuGateway implements IMenuGateway {
  constructor(private readonly options: InternalHttpOptions | null) {}

  async getProduct(productId: string): Promise<MenuProduct | null> {
    if (!isServiceUuid(productId))
      throw new Error('Menu product lookup requires a UUID');
    const { status, body } = await requestInternalJson(
      this.options,
      `/internal/products/${productId}`,
      'Menu product lookup',
      [200, 404],
      { method: 'GET' },
    );
    if (status === 200) return parseMenuProductResponse(body, productId);
    if (readServiceErrorCode(body) === 'PRODUCT_NOT_FOUND') return null;
    throw new Error('Menu returned an unexpected product lookup 404');
  }
}
