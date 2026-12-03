import { readServiceData } from './internal-response';

export interface MenuProductResponseDto {
  readonly id: string;
  readonly name: string;
  readonly sellingPrice: number;
  readonly status: 'AVAILABLE' | 'UNAVAILABLE';
}

export function parseMenuProductResponse(
  response: unknown,
  productId: string,
): MenuProductResponseDto {
  const data = readServiceData(response, 4);
  if (data) {
    const { id, name, sellingPrice, status } = data;
    if (
      typeof id === 'string' &&
      id.toLowerCase() === productId.toLowerCase() &&
      typeof name === 'string' &&
      Array.from(name).length >= 1 &&
      Array.from(name).length <= 150 &&
      typeof sellingPrice === 'number' &&
      Number.isSafeInteger(sellingPrice) &&
      sellingPrice >= 1 &&
      (status === 'AVAILABLE' || status === 'UNAVAILABLE')
    ) {
      return { id, name, sellingPrice, status };
    }
  }
  throw new Error('Menu returned an invalid internal product response');
}
