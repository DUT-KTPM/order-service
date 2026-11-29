import { Order } from '../../domain/entities/order';
import { OpenOrderConflictError } from '../../domain/errors/open-order-conflict.error';
import { OrderIdentityConflictError } from '../../domain/errors/order-identity-conflict.error';
import { IOrderRepository } from '../../domain/repositories/order.repository.interface';
import { CreateOrderInput } from '../dto/create-order.input';
import { CreateOrderOutput } from '../dto/create-order.output';
import { toOrderOutput } from '../dto/order.output';
import { OrderApplicationError } from '../errors/order-application.error';
import { ITableGateway } from '../ports/table.gateway.interface';
import { IUserGateway, UserAuthStatus } from '../ports/user.gateway.interface';

export class CreateOrderUseCase {
  constructor(
    private readonly orders: IOrderRepository,
    private readonly tables: ITableGateway,
    private readonly users: IUserGateway,
  ) {}

  /** actorId comes from verified authentication, never from the request body. */
  async execute(
    input: CreateOrderInput,
    actorId: string,
  ): Promise<CreateOrderOutput> {
    // Validate the candidate before any external side effect, including table occupation.
    const candidate = Order.create({
      id: input.orderId,
      tableId: input.tableId,
      staffId: actorId,
    });
    await this.requireActiveStaff(actorId);

    let existing: Order | null;
    try {
      existing = await this.orders.findById(candidate.id);
    } catch {
      throw this.unavailable(candidate.id, 'order-repository');
    }
    if (existing) return this.replay(existing, candidate);

    try {
      await this.tables.occupy(candidate.tableId, candidate.id);
    } catch (error) {
      if (
        error instanceof OrderApplicationError &&
        ['TABLE_NOT_FOUND', 'TABLE_INACTIVE', 'TABLE_OCCUPIED'].includes(
          error.code,
        )
      ) {
        throw new OrderApplicationError(error.code);
      }
      // A timed-out occupy may have succeeded. Keep the same orderId for retry.
      throw this.unavailable(candidate.id, 'table', true);
    }

    let saved: Order;
    try {
      saved = await this.orders.save(candidate, null);
    } catch (error) {
      if (error instanceof OrderIdentityConflictError) {
        // A competing insert may have won. Read its committed aggregate, never overwrite it.
        let winner: Order | null;
        try {
          winner = await this.orders.findById(candidate.id);
        } catch {
          throw this.unavailable(candidate.id, 'order-repository', true);
        }
        if (winner) return this.replay(winner, candidate);
      }
      if (error instanceof OpenOrderConflictError) {
        throw new OrderApplicationError('TABLE_OCCUPIED', {
          orderId: candidate.id,
          manualReconciliationRequired: true,
        });
      }
      // Do not release on failed/ambiguous save: another request or commit may be unresolved.
      throw this.unavailable(candidate.id, 'order-repository', true);
    }
    return { order: toOrderOutput(saved), created: true };
  }

  private async requireActiveStaff(actorId: string): Promise<void> {
    let account: UserAuthStatus | null;
    try {
      account = await this.users.getAuthStatus(actorId);
    } catch {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        dependency: 'user',
      });
    }
    if (account === null) throw new OrderApplicationError('UNAUTHORIZED');
    if (account.id.toLowerCase() !== actorId.toLowerCase()) {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        dependency: 'user',
      });
    }
    if (account.status === 'LOCKED')
      throw new OrderApplicationError('ACCOUNT_LOCKED');
    if (account.status !== 'ACTIVE') {
      throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
        dependency: 'user',
      });
    }
    if (account.role !== 'STAFF') throw new OrderApplicationError('FORBIDDEN');
  }

  private replay(existing: Order, candidate: Order): CreateOrderOutput {
    if (
      existing.tableId.toLowerCase() !== candidate.tableId.toLowerCase() ||
      existing.staffId.toLowerCase() !== candidate.staffId.toLowerCase()
    ) {
      throw new OrderApplicationError('IDEMPOTENCY_KEY_REUSED');
    }
    return { order: toOrderOutput(existing), created: false };
  }

  private unavailable(
    orderId: string,
    dependency: string,
    reconcile = false,
  ): OrderApplicationError {
    return new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      orderId,
      dependency,
      ...(reconcile ? { manualReconciliationRequired: true } : {}),
    });
  }
}
