interface UserAuthStatusPayload {
  readonly id: string;
  readonly role: 'MANAGER' | 'STAFF';
  readonly status: 'ACTIVE' | 'LOCKED';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseUserAuthStatus(
  response: unknown,
  requestedId: string,
): UserAuthStatusPayload {
  if (
    isRecord(response) &&
    Object.keys(response).length === 1 &&
    isRecord(response.data)
  ) {
    const data = response.data;
    const { id, role, status } = data;
    if (
      Object.keys(data).length === 3 &&
      typeof id === 'string' &&
      id.toLowerCase() === requestedId.toLowerCase() &&
      (role === 'MANAGER' || role === 'STAFF') &&
      (status === 'ACTIVE' || status === 'LOCKED')
    ) {
      return { id, role, status };
    }
  }
  throw new Error('User service returned an invalid auth-status response');
}

export function isUserNotFoundResponse(response: unknown): boolean {
  if (!isRecord(response) || !isRecord(response.error)) return false;
  const { code, message, details } = response.error;
  return (
    code === 'USER_NOT_FOUND' &&
    typeof message === 'string' &&
    (details === null || isRecord(details))
  );
}
