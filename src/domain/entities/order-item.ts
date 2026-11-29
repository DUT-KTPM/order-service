import { OrderItemValidationError } from '../errors/order-item-validation.error';
import { Money } from '../value-objects/money';

export interface OrderItemProperties {
  readonly id: string;
  readonly productId: string;
  readonly productName: string;
  readonly unitPrice: Money;
  readonly quantity: number;
}

/** A line owned by Order, with the name and price recorded when added. */
export class OrderItem {
  #properties: OrderItemProperties;

  private constructor(properties: OrderItemProperties) {
    for (const field of ['id', 'productId'] as const) {
      const value = properties[field];
      if (
        typeof value !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          value,
        )
      ) {
        throw new OrderItemValidationError(field, field + ' must be a UUID');
      }
    }

    const nameLength =
      typeof properties.productName === 'string'
        ? Array.from(properties.productName).length
        : 0;
    if (nameLength < 1 || nameLength > 150) {
      throw new OrderItemValidationError(
        'productName',
        'Product name must contain 1 to 150 characters',
      );
    }
    if (
      !(properties.unitPrice instanceof Money) ||
      properties.unitPrice.amount < 1
    ) {
      throw new OrderItemValidationError(
        'unitPrice',
        'Unit price must be a positive Money amount',
      );
    }
    OrderItem.validateQuantity(properties.quantity);
    // Reject a line whose subtotal cannot be represented safely.
    properties.unitPrice.multiply(properties.quantity);
    this.#properties = { ...properties };
  }

  static create(properties: OrderItemProperties): OrderItem {
    return new OrderItem(properties);
  }

  static rehydrate(properties: OrderItemProperties): OrderItem {
    return new OrderItem(properties);
  }

  get id(): string {
    return this.#properties.id;
  }

  get productId(): string {
    return this.#properties.productId;
  }

  get productName(): string {
    return this.#properties.productName;
  }

  get unitPrice(): Money {
    return this.#properties.unitPrice;
  }

  get quantity(): number {
    return this.#properties.quantity;
  }

  /** Order calls this after checking its state/lock and any required Menu data. */
  changeQuantity(quantity: number): void {
    OrderItem.validateQuantity(quantity);
    this.unitPrice.multiply(quantity);
    this.#properties = { ...this.#properties, quantity };
  }

  calculateSubtotal(): Money {
    return this.unitPrice.multiply(this.quantity);
  }

  private static validateQuantity(quantity: number): void {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) {
      throw new OrderItemValidationError(
        'quantity',
        'Quantity must be an integer from 1 to 2147483647',
      );
    }
  }
}
