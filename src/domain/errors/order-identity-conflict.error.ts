export class OrderIdentityConflictError extends Error {
  constructor() {
    super('Order identity already exists');
    this.name = 'OrderIdentityConflictError';
  }
}
