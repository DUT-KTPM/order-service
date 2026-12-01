import { Order } from '../../domain/entities/order';
import {
  OrderRuleError,
  OrderValidationError,
} from '../../domain/errors/order-errors';
import { OrderItemValidationError } from '../../domain/errors/order-item-validation.error';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { OrderOutput, toOrderOutput } from '../dto/order.output';
import { OrderApplicationError } from '../errors/order-application.error';
import { IMenuGateway, MenuProduct } from '../ports/menu.gateway.interface';

export function validateUuid(value: string, field: string): void {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new OrderValidationError(field, field + ' must be a UUID');
  }
}

export function validateOrderCommand(
  orderId: string,
  expectedVersion: number,
  actorId: string,
): void {
  validateUuid(orderId, 'orderId');
  validateUuid(actorId, 'actorId');
  validateExpectedVersion(expectedVersion);
}

export function validateExpectedVersion(expectedVersion: number): void {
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
}

export function validateItemQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 2147483647) {
    throw new OrderItemValidationError(
      'quantity',
      'Quantity must be an integer from 1 to 2147483647',
    );
  }
}

export async function loadOrderForEdit(
  orders: IOrderRepository,
  orderId: string,
  expectedVersion: number,
): Promise<Order> {
  const order = await loadOrder(orders, orderId);
  if (order.version !== expectedVersion)
    throw new OrderRuleError('VERSION_CONFLICT');
  return order;
}

export async function loadOrder(
  orders: IOrderRepository,
  orderId: string,
): Promise<Order> {
  let order: Order | null;
  try {
    order = await orders.findById(orderId);
  } catch {
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      orderId,
      dependency: 'order-repository',
    });
  }
  if (order === null) throw new OrderApplicationError('ORDER_NOT_FOUND');
  return order;
}

export async function loadAvailableProduct(
  menu: IMenuGateway,
  productId: string,
): Promise<MenuProduct> {
  let product: MenuProduct | null;
  try {
    product = await menu.getProduct(productId);
  } catch {
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      dependency: 'menu',
    });
  }
  if (product === null) throw new OrderApplicationError('PRODUCT_NOT_FOUND');
  if (
    typeof product.id !== 'string' ||
    product.id.toLowerCase() !== productId.toLowerCase() ||
    typeof product.name !== 'string' ||
    Array.from(product.name).length < 1 ||
    Array.from(product.name).length > 150 ||
    !Number.isSafeInteger(product.sellingPrice) ||
    product.sellingPrice < 1 ||
    !['AVAILABLE', 'UNAVAILABLE'].includes(product.status)
  ) {
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      dependency: 'menu',
    });
  }
  if (product.status === 'UNAVAILABLE')
    throw new OrderApplicationError('PRODUCT_UNAVAILABLE');
  return product;
}

export async function saveEditedOrder(
  orders: IOrderRepository,
  order: Order,
  expectedVersion: number,
): Promise<OrderOutput> {
  let saved: Order;
  try {
    saved = await orders.save(order, expectedVersion);
  } catch (error) {
    if (error instanceof OrderRuleError && error.code === 'VERSION_CONFLICT')
      throw error;
    // Never retry a mutation automatically after an unresolved commit.
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      orderId: order.id,
      dependency: 'order-repository',
      manualReconciliationRequired: true,
    });
  }
  return toOrderOutput(saved);
}
