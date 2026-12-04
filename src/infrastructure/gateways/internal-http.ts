import type { InternalHttpOptions } from '../config/internal-http.config';

type InternalRequest =
  | { readonly method: 'GET' }
  | { readonly method: 'POST'; readonly body: object };

export async function requestInternalJson(
  options: InternalHttpOptions | null,
  path: string,
  operation: string,
  allowedStatuses: readonly number[],
  request: InternalRequest,
): Promise<{ status: number; body: unknown }> {
  if (!options) throw new Error(operation + ' service URL is not configured');
  const signal = AbortSignal.timeout(options.timeoutMs);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Service-Name': 'order',
    'X-Service-Token': options.serviceToken,
  };
  if (request.method === 'POST') headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(new URL(path, options.origin), {
      method: request.method,
      headers,
      body:
        request.method === 'POST' ? JSON.stringify(request.body) : undefined,
      redirect: 'error',
      signal,
    });
  } catch {
    throw new Error(
      signal.aborted ? operation + ' timed out' : operation + ' request failed',
    );
  }

  if (!allowedStatuses.includes(response.status)) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(operation + ' returned HTTP ' + response.status);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(
      signal.aborted
        ? operation + ' timed out'
        : operation + ' returned invalid JSON',
    );
  }
  return { status: response.status, body };
}
