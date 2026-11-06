/** One server origin owns HTTP/WebSocket routing and its credentials. */
export const BACKEND_ADDRESS_KEY = 'veto.backend.address';
export function normalizeBackendAddress(value: string): string {
  const url = new URL(value.trim());
  const local = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('Use an HTTPS server origin, or HTTP on loopback.');
  return url.origin;
}
export function getBackendAddress(): string {
  const stored = localStorage.getItem(BACKEND_ADDRESS_KEY);
  if (stored !== null) {
    try { return normalizeBackendAddress(stored); } catch { /* Invalid saved input is not a destination. */ }
  }
  const url = new URL(window.location.origin);
  url.port = '8443';
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) url.protocol = 'https:';
  return url.origin;
}
export function setBackendAddress(value: string): void {
  localStorage.setItem(BACKEND_ADDRESS_KEY, normalizeBackendAddress(value));
}
export function backendApiUrl(path: string, origin = getBackendAddress()): string {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Expected an absolute API path');
  return normalizeBackendAddress(origin) + path;
}
