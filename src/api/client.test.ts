import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  ApiError,
  apiRequest,
  errorMessageFromBody,
  getToken,
  onUnauthorized,
  setHttpErrorLocalizer,
  setToken,
} from './client';
import { setBackendAddress } from '../config/backend';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('errorMessageFromBody', () => {
  it('prefers the message field (auth/tasks/veto and Spring default shapes)', () => {
    expect(errorMessageFromBody({ status: 'error', message: 'Invalid username or password' }, 'x'))
      .toBe('Invalid username or password');
    expect(
      errorMessageFromBody(
        { timestamp: '2026-08-10T00:00:00Z', status: 500, error: 'Internal Server Error', message: 'Not logged in', path: '/api/sessions' },
        'x',
      ),
    ).toBe('Not logged in');
  });

  it('falls back to the error field (plain error response)', () => {
    expect(errorMessageFromBody({ error: 'Invalid input' }, 'x')).toBe('Invalid input');
  });

  it('uses the fallback for unrecognized bodies', () => {
    expect(errorMessageFromBody(null, 'Request failed (HTTP 500)')).toBe('Request failed (HTTP 500)');
    expect(errorMessageFromBody({}, 'fallback')).toBe('fallback');
  });
});

describe('apiRequest', () => {
  it('preserves safe error codes for protected-input recovery', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(422, {
      code: 'PROTECTED_INPUT_UNAVAILABLE', error: 'Input rejected',
    })));
    await expect(apiRequest('/api/sessions')).rejects.toMatchObject({
      status: 422, code: 'PROTECTED_INPUT_UNAVAILABLE', message: 'Input rejected',
    });
  });
  beforeEach(() => {
    localStorage.clear();
    onUnauthorized(null);
    setHttpErrorLocalizer(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function delayedBody(): { bodyStarted: Promise<void> } {
    let started!: () => void;
    const bodyStarted = new Promise<void>((resolve) => { started = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => ({
      status: 200,
      ok: true,
      text: () => new Promise<string>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        started();
      }),
    })));
    return { bodyStarted };
  }

  it('cancels while the response body is still downloading', async () => {
    const { bodyStarted } = delayedBody();
    const caller = new AbortController();
    const pending = apiRequest('/api/sessions', { signal: caller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await bodyStarted;
    caller.abort();
    await rejected;
  });

  it('keeps the timeout active until the response body finishes', async () => {
    vi.useFakeTimers();
    const { bodyStarted } = delayedBody();
    const pending = apiRequest('/api/sessions', { timeoutMs: 100 });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await bodyStarted;
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sends the stored token as X-Veto-Session-Token', async () => {
    setToken('tok-123');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/status');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Veto-Session-Token']).toBe('tok-123');
  });

  it('sends requests to the configured backend port', async () => {
    setBackendAddress('http://localhost:9443');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/status');

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:9443/api/auth/status');
  });

  it('omits the token header when no token is stored', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/status');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Veto-Session-Token']).toBeUndefined();
  });

  it('sends the stored UI language as Accept-Language', async () => {
    localStorage.setItem('veto.lang', 'zh-CN');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/status');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Accept-Language']).toBe('zh-CN');
  });

  it('serializes the body as JSON with a content-type header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { status: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await apiRequest('/api/auth/login', { method: 'POST', body: { username: 'u', password: 'p' } });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe('{"username":"u","password":"p"}');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('throws ApiError with the normalized message on failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(404, { error: "Session 'x' not found for user 'u'" }));
    vi.stubGlobal('fetch', fetchMock);

    const promise = apiRequest('/api/sessions', { method: 'POST', body: { name: 'example' } });
    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({ status: 404, message: "Session 'x' not found for user 'u'" });
  });

  it('does not clear a new backend session when an old request returns 401', async () => {
    setToken('old-token');
    const handler = vi.fn();
    onUnauthorized(handler);
    let resolve!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(done => { resolve = done; })));
    const pending = apiRequest('/api/sessions');
    const rejected = expect(pending).rejects.toBeInstanceOf(ApiError);
    setBackendAddress('http://localhost:9443');
    setToken('new-token');
    resolve(jsonResponse(401, { message: 'Expired' }));
    await rejected;
    expect(getToken()).toBe('new-token');
    expect(handler).not.toHaveBeenCalled();
  });

  it('clears the token and notifies on 401', async () => {
    setToken('dead-token');
    const handler = vi.fn();
    onUnauthorized(handler);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(401, { status: 'error', message: 'Invalid or expired session' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/auth/logout', { method: 'POST' })).rejects.toBeInstanceOf(ApiError);

    expect(getToken()).toBeNull();
    expect(handler).toHaveBeenCalledOnce();
  });

  it('returns undefined for 204 No Content', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/sessions/x', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('handles non-JSON error bodies gracefully', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('boom', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/sessions')).rejects.toMatchObject({
      status: 502,
      message: 'Request failed (HTTP 502)',
    });
  });

  it('uses the registered localizer for the transport fallback message', async () => {
    setHttpErrorLocalizer((status) => `localized failure ${status}`);
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/sessions')).rejects.toMatchObject({
      status: 503,
      message: 'localized failure 503',
    });
  });

  it('restores the default fallback when the localizer is cleared', async () => {
    setHttpErrorLocalizer((status) => `localized failure ${status}`);
    setHttpErrorLocalizer(null);
    const fetchMock = vi.fn().mockResolvedValue(new Response('', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiRequest('/api/sessions')).rejects.toMatchObject({
      message: 'Request failed (HTTP 500)',
    });
  });
});
