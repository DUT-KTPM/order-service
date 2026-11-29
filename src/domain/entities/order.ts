import { OrderStatus } from '../enums/order-status';
import { OrderRuleError, OrderValidationError } from '../errors/order-errors';
import { OrderState } from '../states/order-state.interface';
import { restoreOrderState } from '../states/restore-order-state';
import { Money } from '../value-objects/money';
import { OrderItem } from './order-item';

export interface CreateOrderInput {
  readonly id: string;
  readonly tableId: string;
  readonly staffId: string;
}

export interface OrderProperties extends CreateOrderInput {
  readonly items: readonly OrderItem[];
  readonly status: OrderStatus;
  readonly checkoutId: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly closedAt: Date | null;
}

export class Order {
  #properties: Omit<OrderProperties, 'status' | 'items'>;
  #items: OrderItem[];
  #state: OrderState;

  private constructor(properties: OrderProperties) {
    for (const field of ['id', 'tableId', 'staffId'] as const) {
      Order.validateId(properties[field], field);
    }
    if (properties.checkoutId !== null) {
      Order.validateId(properties.checkoutId, 'checkoutId');
    }
    if (
      !Number.isInteger(properties.version) ||
      properties.version < 1 ||
      properties.version > 2147483647
    ) {
      throw new OrderValidationError('version', 'Order version is invalid');
    }
    for (const field of ['createdAt', 'updatedAt'] as const) {
      Order.validateDate(properties[field], field);
    }
    if (properties.closedAt !== null) {
      Order.validateDate(properties.closedAt, 'closedAt');
    }
    this.#state = restoreOrderState(properties.status);
    if (
      (properties.status === OrderStatus.OPEN) !==
      (properties.closedAt === null)
    ) {
      throw new OrderValidationError(
        'closedAt',
        'Closed time must match order status',
      );
    }
    if (
      (properties.status === OrderStatus.PAID &&
        properties.checkoutId === null) ||
      (properties.status === OrderStatus.CANCELLED &&
        properties.checkoutId !== null)
    ) {
      throw new OrderValidationError(
        'checkoutId',
        'Checkout lock must match order status',
      );
    }
    if (!Array.isArray(properties.items)) {
      throw new OrderValidationError('items', 'Order items must be an array');
    }
    const items = properties.items.map(Order.copyItem);
    const ids = new Set<string>();
    const productPrices = new Set<string>();
    for (const item of items) {
      const id = item.id.toLowerCase();
      const key = `${item.productId.toLowerCase()}:${item.unitPrice.amount}`;
      if (ids.has(id) || productPrices.has(key)) {
        throw new OrderValidationError(
          'items',
          'Duplicate order line identity or product/price',
        );
      }
      ids.add(id);
      productPrices.add(key);
    }
    Order.totalOf(items);
    if (properties.checkoutId !== null && items.length === 0) {
      throw new OrderValidationError(
        'items',
        'A locked or paid order must contain items',
      );
    }
    this.#items = items;
    this.#properties = {
      id: properties.id,
      tableId: properties.tableId,
      staffId: properties.staffId,
      checkoutId: properties.checkoutId,
      version: properties.version,
      createdAt: new Date(properties.createdAt.getTime()),
      updatedAt: new Date(properties.updatedAt.getTime()),
      closedAt:
        properties.closedAt === null
          ? null
          : new Date(properties.closedAt.getTime()),
    };
  }

  static create(input: CreateOrderInput, now = new Date()): Order {
    return new Order({
      id: input.id,
      tableId: input.tableId,
      staffId: input.staffId,
      status: OrderStatus.OPEN,
      items: [],
      checkoutId: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    });
  }

  static rehydrate(properties: OrderProperties): Order {
    return new Order(properties);
  }

  get id(): string {
    return this.#properties.id;
  }
  get tableId(): string {
    return this.#properties.tableId;
  }
  get staffId(): string {
    return this.#properties.staffId;
  }
  get status(): OrderStatus {
    return this.#state.status;
  }
  get checkoutId(): string | null {
    return this.#properties.checkoutId;
  }
  get isCheckingOut(): boolean {
    return this.status === OrderStatus.OPEN && this.checkoutId !== null;
  }
  // Persistence will use this loaded version for CAS and return a rehydrated saved Order.
  get version(): number {
    return this.#properties.version;
  }
  get createdAt(): Date {
    return new Date(this.#properties.createdAt.getTime());
  }
  get updatedAt(): Date {
    return new Date(this.#properties.updatedAt.getTime());
  }
  get closedAt(): Date | null {
    return this.#properties.closedAt === null
      ? null
      : new Date(this.#properties.closedAt.getTime());
  }
  get items(): readonly OrderItem[] {
    return this.#items.map(Order.copyItem);
  }

  addItem(item: OrderItem): void {
    this.#state.addItem();
    this.ensureNotCheckingOut();
    const incoming = Order.copyItem(item);
    if (
      this.#items.some(
        (existing) => existing.id.toLowerCase() === incoming.id.toLowerCase(),
      )
    ) {
      throw new OrderValidationError('items', 'Order line id already exists');
    }
    const next = this.#items.map(Order.copyItem);
    const existing = next.find(
      (line) =>
        line.productId.toLowerCase() === incoming.productId.toLowerCase() &&
        line.unitPrice.equals(incoming.unitPrice),
    );
    if (existing) {
      // Keep the existing line's identity and historical name when merging.
      existing.changeQuantity(existing.quantity + incoming.quantity);
    } else {
      next.push(incoming);
    }
    this.replaceItems(next);
  }

  updateItemQuantity(itemId: string, quantity: number): void {
    this.#state.updateItemQuantity();
    this.ensureNotCheckingOut();
    const next = this.#items.map(Order.copyItem);
    const item = next.find(
      (line) => line.id.toLowerCase() === itemId.toLowerCase(),
    );
    if (!item) throw new OrderRuleError('ORDER_ITEM_NOT_FOUND');
    if (item.quantity === quantity) return;
    item.changeQuantity(quantity);
    this.replaceItems(next);
  }

  removeItem(itemId: string): void {
    this.#state.removeItem();
    this.ensureNotCheckingOut();
    const next = this.#items.filter(
      (line) => line.id.toLowerCase() !== itemId.toLowerCase(),
    );
    if (next.length === this.#items.length)
      throw new OrderRuleError('ORDER_ITEM_NOT_FOUND');
    this.replaceItems(next);
  }

  calculateTotal(): Money {
    return Order.totalOf(this.#items);
  }

  cancel(): void {
    const nextState = this.#state.cancel();
    this.ensureNotCheckingOut();
    const now = new Date();
    this.#state = nextState;
    this.#properties = { ...this.#properties, updatedAt: now, closedAt: now };
  }

  prepareCheckout(checkoutId: string, expectedVersion: number): void {
    Order.validateCheckoutId(checkoutId);
    this.#state.prepareCheckout();
    // A retry must recognize the held key before comparing the old preview version.
    if (this.hasCheckoutId(checkoutId)) return;
    this.ensureNotCheckingOut();
    if (
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1 ||
      expectedVersion > 2147483647
    ) {
      throw new OrderValidationError(
        'expectedVersion',
        'Expected version must be an integer from 1 to 2147483647',
      );
    }
    if (this.version !== expectedVersion) {
      throw new OrderRuleError('VERSION_CONFLICT');
    }
    if (this.#items.length === 0) {
      throw new OrderRuleError('ORDER_IS_EMPTY');
    }
    this.#properties = {
      ...this.#properties,
      checkoutId: checkoutId.toLowerCase(),
      updatedAt: new Date(),
    };
  }

  /** Billing calls only after its invoice commit; Order cannot inspect that DB. */
  markAsPaid(checkoutId: string): void {
    Order.validateCheckoutId(checkoutId);
    if (this.status === OrderStatus.PAID && this.hasCheckoutId(checkoutId)) {
      return;
    }
    if (!this.hasCheckoutId(checkoutId)) {
      throw new OrderRuleError('INVALID_CHECKOUT_ID');
    }
    const nextState = this.#state.markAsPaid();
    const now = new Date();
    this.#state = nextState;
    // Retain checkoutId so a repeated confirmation is a no-op.
    this.#properties = { ...this.#properties, updatedAt: now, closedAt: now };
  }

  /** Billing must establish safe compensation before requesting this operation. */
  abortCheckout(checkoutId: string): boolean {
    Order.validateCheckoutId(checkoutId);
    this.#state.prepareCheckout();
    if (this.checkoutId === null) return false;
    if (!this.hasCheckoutId(checkoutId)) {
      throw new OrderRuleError('INVALID_CHECKOUT_ID');
    }
    this.#properties = {
      ...this.#properties,
      checkoutId: null,
      updatedAt: new Date(),
    };
    return true;
  }

  private hasCheckoutId(checkoutId: string): boolean {
    return this.checkoutId?.toLowerCase() === checkoutId.toLowerCase();
  }

  private static validateCheckoutId(checkoutId: string): void {
    if (!Order.isUuid(checkoutId)) {
      throw new OrderRuleError('INVALID_CHECKOUT_ID');
    }
  }

  private replaceItems(items: OrderItem[]): void {
    Order.totalOf(items);
    this.#items = items;
    this.#properties = { ...this.#properties, updatedAt: new Date() };
  }

  private ensureNotCheckingOut(): void {
    if (this.checkoutId !== null)
      throw new OrderRuleError('CHECKOUT_IN_PROGRESS');
  }

  private static copyItem(item: OrderItem): OrderItem {
    if (!(item instanceof OrderItem)) {
      throw new OrderValidationError('items', 'Expected an OrderItem');
    }
    return OrderItem.rehydrate({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    });
  }

  private static totalOf(items: readonly OrderItem[]): Money {
    return items.reduce(
      (total, item) => total.add(item.calculateSubtotal()),
      new Money(0),
    );
  }

  private static validateId(value: string, field: string): void {
    if (!Order.isUuid(value)) {
      throw new OrderValidationError(field, field + ' must be a UUID');
    }
  }

  private static isUuid(value: string): boolean {
    return (
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    );
  }

  private static validateDate(value: Date, field: string): void {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new OrderValidationError(field, field + ' must be a valid date');
    }
  }
}
