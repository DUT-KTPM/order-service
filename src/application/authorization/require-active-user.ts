import { OrderApplicationError } from '../errors/order-application.error';
import { IUserGateway, UserAuthStatus } from '../ports/user.gateway.interface';

/** Check the current account rather than a previously issued token's role. */
export async function requireActiveUser(
  users: IUserGateway,
  actorId: string,
): Promise<UserAuthStatus> {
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
  if (!['MANAGER', 'STAFF'].includes(account.role))
    throw new OrderApplicationError('FORBIDDEN');
  return account;
}
