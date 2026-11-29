export class OpenOrderConflictError extends Error {
  constructor() {
    super('Another OPEN order exists for this table');
    this.name = 'OpenOrderConflictError';
  }
}
