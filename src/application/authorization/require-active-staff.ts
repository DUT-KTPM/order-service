import { OrderApplicationError } from '../errors/order-application.error';
import { IUserGateway, UserAuthStatus } from '../ports/user.gateway.interface';

export async function requireActiveStaff(
  users: IUserGateway,
  actorId: string,
): Promise<void> {
  let account: UserAuthStatus | null;
  try {
    account = await users.getAuthStatus(actorId);
  } catch {
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      dependency: 'user',
    });
  }
  if (account === null) throw new OrderApplicationError('UNAUTHORIZED');
  if (
    typeof account.id !== 'string' ||
    account.id.toLowerCase() !== actorId.toLowerCase() ||
    !['ACTIVE', 'LOCKED'].includes(account.status)
  ) {
    throw new OrderApplicationError('DEPENDENCY_UNAVAILABLE', {
      dependency: 'user',
    });
  }
  if (account.status === 'LOCKED')
    throw new OrderApplicationError('ACCOUNT_LOCKED');
  if (account.role !== 'STAFF') throw new OrderApplicationError('FORBIDDEN');
}
