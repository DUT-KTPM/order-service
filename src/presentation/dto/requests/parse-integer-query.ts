export function parseIntegerQuery({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && value.length > 0 && !/[^0-9]/.test(value)
    ? Number(value)
    : value;
}
