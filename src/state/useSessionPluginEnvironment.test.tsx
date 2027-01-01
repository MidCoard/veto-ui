import { act, renderHook, waitFor } from '../test/render';
import { beforeEach, expect, it, vi } from 'vitest';
import { publishSessionAction } from './sessionActions';
import { apiRequest } from '../api/client';
import { useSessionPluginEnvironment } from './useSessionPluginEnvironment';

vi.mock('../api/client', () => ({ apiRequest: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

it('scopes continuation to the session and exact unavailable environment snapshot', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce([
      { id: 'one', name: 'one', tools: [], version: '1', revision: 'a', available: false, availability: 'ABSENT' },
    ])
    .mockResolvedValueOnce([
      {
        id: 'one',
        name: 'one',
        tools: [],
        version: '1',
        revision: 'b',
        available: false,
        availability: 'REVISION_MISMATCH',
      },
    ]);
  const { result, rerender } = renderHook(
    () => {
      const read = useSessionPluginEnvironment();
      return ({ name }) => read(name);
    },
    { initialProps: { name: 'alpha' as string | null } },
  );
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.acknowledged).toBe(false);
  await act(() => result.current.acknowledge());
  expect(result.current.acknowledged).toBe(true);

  await rerender({ name: 'beta' });
  await waitFor(() => expect(result.current.missing[0]?.revision).toBe('b'));
  expect(result.current.acknowledged).toBe(false);
});

it('requires a fresh continuation choice after leaving and returning to a session', async () => {
  vi.mocked(apiRequest).mockResolvedValue([
    { id: 'one', name: 'one', tools: [], version: '1', revision: 'a', available: false, availability: 'ABSENT' },
  ]);
  const { result, rerender } = renderHook(
    () => {
      const read = useSessionPluginEnvironment();
      return ({ name }) => read(name);
    },
    { initialProps: { name: 'alpha' as string | null } },
  );
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(() => result.current.acknowledge());
  expect(result.current.acknowledged).toBe(true);

  await rerender({ name: null });
  await rerender({ name: 'alpha' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.acknowledged).toBe(false);
});

it('expires continuation on reconnect and explicit revalidation with the same missing plugins', async () => {
  vi.mocked(apiRequest).mockResolvedValue([
    { id: 'one', name: 'one', tools: [], version: '1', revision: 'a', available: false, availability: 'ABSENT' },
  ]);
  const { result, rerender } = renderHook(
    () => {
      const read = useSessionPluginEnvironment();
      return ({ epoch }) => read('alpha', epoch);
    },
    { initialProps: { epoch: 'connected' } },
  );
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(() => result.current.acknowledge());
  expect(result.current.acknowledged).toBe(true);

  await rerender({ epoch: 'disconnected' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  await rerender({ epoch: 'connected' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.acknowledged).toBe(false);

  await act(() => result.current.acknowledge());
  expect(result.current.acknowledged).toBe(true);
  await act(() => result.current.retry());
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.acknowledged).toBe(false);
});

it('reloads persisted binding availability on a core plugin Action', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce([
      { id: 'provider', name: 'provider', tools: [], version: '1', revision: 'p', available: true },
    ])
    .mockResolvedValueOnce([
      {
        id: 'provider',
        name: 'provider',
        tools: [],
        version: '1',
        revision: 'p',
        available: false,
        availability: 'INACTIVE',
      },
    ]);
  const { result } = renderHook(() => {
    const read = useSessionPluginEnvironment();
    return () => read('alpha');
  });
  await waitFor(() => expect(result.current.plugins?.[0].available).toBe(true));
  await act(() => publishSessionAction('alpha', ['plugin-frontend']));
  await waitFor(() => expect(result.current.plugins?.[0].available).toBe(false));
  expect(result.current.missing[0].id).toBe('provider');
});
