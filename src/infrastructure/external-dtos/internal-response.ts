function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isServiceUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function readServiceData(
  response: unknown,
  fieldCount: number,
): Record<string, unknown> | null {
  if (
    !isRecord(response) ||
    Object.keys(response).length !== 1 ||
    !isRecord(response.data) ||
    Object.keys(response.data).length !== fieldCount
  ) {
    return null;
  }
  return response.data;
}

export function readServiceErrorCode(response: unknown): string | null {
  if (!isRecord(response) || !isRecord(response.error)) return null;
  const { code, message, details } = response.error;
  return typeof code === 'string' &&
    typeof message === 'string' &&
    (details === null || isRecord(details))
    ? code
    : null;
}
