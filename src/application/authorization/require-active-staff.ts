import { OrderApplicationError } from '../errors/order-application.error';
import { IUserGateway } from '../ports/user.gateway.interface';
import { requireActiveUser } from './require-active-user';

export async function requireActiveStaff(
  users: IUserGateway,
  actorId: string,
): Promise<void> {
  const account = await requireActiveUser(users, actorId);
  if (account.role !== 'STAFF') throw new OrderApplicationError('FORBIDDEN');
}
