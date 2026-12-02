export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ClientOptions {
  /** HTTPS origin. Use an HTTP loopback origin for local development. */
  origin?: string;
  /** Per-request deadline in milliseconds. Defaults to 30 seconds. */
  timeoutMs?: number;
}

interface Operation extends RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: object;
  idempotencyKey?: string;
}

export class InboxItError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'InboxItError';
  }
}

export function routeId(value: string, name: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError(`${name} must be a valid InboxIt identifier.`);
  }
  return value;
}

export function idempotencyKey(value: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) {
    throw new TypeError('Provide an idempotency key of 1–100 letters, digits, hyphens or underscores.');
  }
  return value;
}

function apiOrigin(value: string): string {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
  if (!allowed || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('Use an HTTPS origin or an HTTP loopback origin.');
  }
  return url.origin;
}

export function transport(
  token: string,
  origin: string,
  timeoutMs = 30_000,
  workspaceId?: string,
) {
  if (typeof token !== 'string' || !/^[\x21-\x7e]+$/.test(token)) {
    throw new TypeError('An InboxIt credential is required.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new TypeError('timeoutMs must be a positive integer within the Node.js timer range.');
  }
  const base = apiOrigin(origin);
  return async <T>(path: string, options: Operation = {}): Promise<T> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (workspaceId !== undefined) headers['X-Workspace-Id'] = workspaceId;
    if (options.idempotencyKey !== undefined) headers['Idempotency-Key'] = options.idempotencyKey;
    if (options.body) headers['Content-Type'] = 'application/json';

    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    let response: Response;
    try {
      response = await fetch(new URL('/api/v2' + path, base), {
        method: options.method ?? 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        redirect: 'manual',
        signal,
      });
    } catch {
      if (options.signal?.aborted) throw new InboxItError('InboxIt request cancelled.', undefined, 'aborted');
      if (deadline.aborted) throw new InboxItError('InboxIt request timed out.', undefined, 'timeout');
      throw new InboxItError('Could not reach the InboxIt API.', undefined, 'network_error');
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new InboxItError('Unexpected redirect from the InboxIt API.', response.status, 'redirect');
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      if (options.signal?.aborted) throw new InboxItError('InboxIt request cancelled.', undefined, 'aborted');
      if (deadline.aborted) throw new InboxItError('InboxIt request timed out.', undefined, 'timeout');
    }
    if (!response.ok) {
      const apiError = data as { code?: unknown } | null | undefined;
      const code = typeof apiError?.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(apiError.code)
        ? apiError.code
        : undefined;
      const retryAfter = response.headers.get('retry-after') ?? undefined;
      throw new InboxItError(`InboxIt API returned HTTP ${response.status}.`, response.status, code, retryAfter);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new InboxItError('Unexpected response from the InboxIt API.', response.status, 'invalid_response');
    }
    return data as T;
  };
}
