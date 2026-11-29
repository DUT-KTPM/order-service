import { OrderStatus } from '../../src/domain/enums/order-status';
import { OrderValidationError } from '../../src/domain/errors/order-errors';
import { CancelledState } from '../../src/domain/states/cancelled.state';
import { OpenState } from '../../src/domain/states/open.state';
import { PaidState } from '../../src/domain/states/paid.state';
import { restoreOrderState } from '../../src/domain/states/restore-order-state';

describe('Order State Pattern', () => {
  it('allows item operations in OPEN and returns the next state', () => {
    const state = new OpenState();
    expect(state.status).toBe(OrderStatus.OPEN);
    expect(() => state.addItem()).not.toThrow();
    expect(() => state.updateItemQuantity()).not.toThrow();
    expect(() => state.removeItem()).not.toThrow();
    expect(() => state.prepareCheckout()).not.toThrow();
    expect(state.cancel()).toBeInstanceOf(CancelledState);
    expect(state.markAsPaid()).toBeInstanceOf(PaidState);
    // Concrete states return a replacement; they do not change Order themselves.
    expect(state.status).toBe(OrderStatus.OPEN);
  });

  it.each([
    [new PaidState(), 'ORDER_ALREADY_PAID'],
    [new CancelledState(), 'ORDER_ALREADY_CANCELLED'],
  ] as const)('rejects every mutation in %s', (state, code) => {
    for (const operation of [
      'addItem',
      'updateItemQuantity',
      'removeItem',
      'prepareCheckout',
      'markAsPaid',
      'cancel',
    ] as const) {
      expect(() => state[operation]()).toThrow(
        expect.objectContaining({ code }),
      );
    }
  });

  it.each([
    [OrderStatus.OPEN, OpenState],
    [OrderStatus.PAID, PaidState],
    [OrderStatus.CANCELLED, CancelledState],
  ] as const)(
    'restores behavior for stored status %s',
    (status, StateClass) => {
      expect(restoreOrderState(status)).toBeInstanceOf(StateClass);
      expect(restoreOrderState(status).status).toBe(status);
    },
  );

  it('rejects an unknown persisted state instead of defaulting to OPEN', () => {
    expect(() => restoreOrderState('OTHER' as OrderStatus)).toThrow(
      OrderValidationError,
    );
  });
});
