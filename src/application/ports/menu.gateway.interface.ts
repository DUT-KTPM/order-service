export interface MenuProduct {
  readonly id: string;
  readonly name: string;
  readonly sellingPrice: number;
  readonly status: 'AVAILABLE' | 'UNAVAILABLE';
}

export interface IMenuGateway {
  /** Current product data, including unavailable products; null only when absent. */
  getProduct(productId: string): Promise<MenuProduct | null>;
}
