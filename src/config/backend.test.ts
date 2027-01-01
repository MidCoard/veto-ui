import { beforeEach, describe, expect, it } from 'vitest';
import { backendApiUrl, getBackendAddress, normalizeBackendAddress, setBackendAddress } from './backend';
import { getToken, setToken } from '../api/client';
describe('backend origins', () => {
  beforeEach(() => localStorage.clear());
  it('normalizes and persists remote HTTPS origins', () => {
    setBackendAddress('https://VETO.example:443/');
    expect(getBackendAddress()).toBe('https://veto.example');
    expect(backendApiUrl('/api/auth/status')).toBe('https://veto.example/api/auth/status');
  });
  it('rejects plaintext remote servers, credentials, paths and URL extras', () => {
    for (const value of ['http://example.com', 'https://u:p@example.com', 'https://example.com/path', 'https://example.com/?x=1', 'https://example.com/#x', 'file:///tmp'])
      expect(() => normalizeBackendAddress(value)).toThrow();
    expect(normalizeBackendAddress('http://127.0.0.1:8443')).toBe('http://127.0.0.1:8443');
    expect(() => backendApiUrl('//evil.example/api')).toThrow();
  });
  it('retains separate credentials when switching origins', () => {
    setBackendAddress('https://one.example'); setToken('one');
    setBackendAddress('https://two.example'); expect(getToken()).toBeNull(); setToken('two');
    setBackendAddress('https://one.example'); expect(getToken()).toBe('one');
    setToken(null); expect(getToken('https://two.example')).toBe('two');
  });
});
