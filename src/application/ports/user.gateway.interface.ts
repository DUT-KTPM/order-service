export interface UserAuthStatus {
  readonly id: string;
  readonly role: 'MANAGER' | 'STAFF';
  readonly status: 'ACTIVE' | 'LOCKED';
}

export interface IUserGateway {
  getAuthStatus(userId: string): Promise<UserAuthStatus | null>;
}
