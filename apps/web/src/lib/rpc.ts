import { hc } from 'hono/client';
import type { AppType } from '@tournaments/server/rpc';
import { AppError, type ErrorCode } from '@tournaments/server/lib/errors';

export interface RpcClientOptions {
  /** Optional custom base URL or client fetch implementation */
  init?: RequestInit;
  /** Custom request ID generator (defaults to crypto.randomUUID) */
  generateRequestId?: () => string;
}

/**
 * Custom error thrown when an RPC call fails with an API error response.
 */
export class RpcError extends AppError {
  constructor(status: number, code: ErrorCode, field?: string) {
    super(status as ConstructorParameters<typeof AppError>[0], code, field);
    this.name = 'RpcError';
  }
}

/**
 * Wraps Hono's `hc<AppType>` client so that:
 * - Every mutation (POST, PUT, PATCH, DELETE) automatically injects an `X-Request-ID` header.
 * - The request ID is stored/reused on retries for idempotency (PLT-001 AC2).
 * - Non-2xx responses are parsed and thrown as typed `RpcError` carrying machine-readable error codes (PLT-001 AC5).
 */
export function createTypedApiClient(baseUrl = '', options: RpcClientOptions = {}) {
  const generateId = options.generateRequestId ?? (() => crypto.randomUUID());
  
  const requestIds = new Map<string, string>();

  const customFetch: typeof fetch = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);

    const headers = new Headers(init?.headers);
    let requestId: string | undefined;

    if (isMutation) {
      const urlKey = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestId = headers.get('X-Request-ID') || requestIds.get(urlKey);
      if (!requestId) {
        requestId = generateId();
        requestIds.set(urlKey, requestId);
      }
      headers.set('X-Request-ID', requestId);
    }

    const response = await fetch(input, {
      ...init,
      headers,
    });

    if (!response.ok) {
      let errorData: { code?: ErrorCode; field?: string } = {};
      try {
        errorData = await response.json();
      } catch {
        // ignore JSON parse failure
      }
      const code = errorData.code ?? ('INTERNAL_ERROR' as ErrorCode);
      throw new RpcError(response.status, code, errorData.field);
    }

    return response;
  };

  const client = hc<AppType>(baseUrl, {
    fetch: customFetch,
    ...(options.init ? { init: options.init } : {}),
  });

  return {
    client,
    getRequestId(urlKey: string) {
      return requestIds.get(urlKey);
    },
    clearRequestIds() {
      requestIds.clear();
    }
  };
}

export const api = createTypedApiClient().client;
