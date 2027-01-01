import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '../test/render';
import { I18nProvider } from '../i18n/I18nContext';
import BackendAddressControl from './BackendAddressControl';
import { AuthProvider, useAuth } from '../state/AuthContext';
import LoginGate from './LoginGate';

const available = (setupNeeded = false, authenticated = false) =>
  new Response(
    JSON.stringify({
      setupNeeded,
      authenticated,
      userId: authenticated ? '00000000-0000-0000-0000-000000000001' : null,
      username: authenticated ? 'alice' : null,
      role: authenticated ? 'ADMIN' : null,
    }),
    { status: 200 },
  );
const fetchMock = vi.fn<typeof fetch>();
const mount = async () => {
  let view: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <I18nProvider>
        <AuthProvider>
          <LoginGate />
        </AuthProvider>
      </I18nProvider>,
    );
  });
  return view!;
};

describe('automatic backend entrance', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hides login offline and opens it on the next one-second check', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Connection refused'))
      .mockImplementation(async () => available());
    await mount();
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Apply/ })).not.toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Connected');
  });

  it('hides login again when the backend becomes unavailable', async () => {
    fetchMock.mockResolvedValueOnce(available()).mockRejectedValue(new TypeError('Offline'));
    await mount();
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  });

  it('does not probe invalid addresses or persist an unreachable address', async () => {
    fetchMock.mockImplementation(async () => available());
    await mount();
    await fireEvent.input(screen.getByLabelText('Backend address'), { target: { value: '70000' } });
    expect(screen.getByLabelText('Backend address')).toHaveAttribute('aria-invalid', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValue(new TypeError('Offline'));
    await act(async () => {
      await fireEvent.input(screen.getByLabelText('Backend address'), {
        target: { value: 'http://localhost:9443' },
      });
    });
    expect(localStorage.getItem('veto.backend.address')).toBe('http://localhost:8443');
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  });

  it('ignores an old probe after switching addresses and automatically saves the reachable address', async () => {
    let resolveOld!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockImplementation(async () => available());
    await mount();
    await act(async () => {
      await fireEvent.input(screen.getByLabelText('Backend address'), {
        target: { value: 'http://localhost:9443' },
      });
    });
    expect(String(fetchMock.mock.calls[1][0])).toContain(':9443/api/auth/status');
    await act(async () => {
      resolveOld(available(true));
    });
    expect(localStorage.getItem('veto.backend.address')).toBe('http://localhost:9443');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('rejects an accessible service that is not a Veto backend', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    await mount();
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Backend connection unavailable');
  });

  it('shows first-run setup only after a successful check', async () => {
    fetchMock.mockResolvedValue(available(true));
    await mount();
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('shows credential errors without treating them as an expired session', async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/login')
        ? new Response(JSON.stringify({ message: 'Invalid credentials' }), { status: 401 })
        : available(),
    );
    await mount();
    await fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'test' } });
    await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    await act(async () => {
      await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');
  });

  it('stops polling on unmount', async () => {
    fetchMock.mockImplementation(async () => available());
    const view = await mount();
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('forgets an expired token and recovers the login form on the next probe', async () => {
    localStorage.setItem('veto.session.token:http://localhost:8443', 'expired');
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockImplementation(async () => available());
    await mount();
    expect(localStorage.getItem('veto.session.token:http://localhost:8443')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetchMock.mock.calls[1][1]?.headers).toEqual({});
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });

  it('rejects blank credentials inline and focuses the first invalid field without an auth request', async () => {
    fetchMock.mockResolvedValue(available());
    await mount();
    await fireEvent.input(screen.getByLabelText('Username'), { target: { value: '   ' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Sign in' })));
    expect(screen.getByLabelText('Username')).toHaveFocus();
    expect(screen.getByLabelText('Username')).toHaveAccessibleDescription('Enter a username.');
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Enter a password.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'alice' } });
    expect(screen.getByLabelText('Username')).not.toHaveAttribute('aria-invalid');
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Sign in' })));
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('localizes setup length errors and clears them when changing backend', async () => {
    localStorage.setItem('veto.lang', 'zh-CN');
    fetchMock.mockImplementation(async () => available(true));
    const view = await mount();
    const username = view.container.querySelector<HTMLInputElement>('#veto-username')!;
    const password = view.container.querySelector<HTMLInputElement>('#veto-password')!;
    await fireEvent.input(username, { target: { value: 'alice' } });
    await fireEvent.input(password, { target: { value: 'short' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: '初始化保险库' })));
    expect(password).toHaveFocus();
    expect(password).toHaveAccessibleDescription('密码至少需要 8 个字符。');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const port = screen.getByRole('textbox', { name: '后端地址' });
    await fireEvent.input(port, { target: { value: 'http://localhost:8555' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(view.container.querySelector('#veto-password')).toHaveValue('');
    expect(screen.queryByText('密码至少需要 8 个字符。')).not.toBeInTheDocument();
  });

  it('preserves password whitespace and permits short existing passwords at sign in', async () => {
    fetchMock.mockResolvedValueOnce(available()).mockResolvedValue(
      new Response(
        JSON.stringify({
          token: 'test',
          userId: '00000000-0000-0000-0000-000000000001',
          username: 'alice',
          role: 'ADMIN',
        }),
        { status: 200 },
      ),
    );
    await mount();
    await fireEvent.input(screen.getByLabelText('Username'), { target: { value: ' alice ' } });
    await fireEvent.input(screen.getByLabelText('Password'), { target: { value: ' x ' } });
    await act(async () => {
      await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ username: 'alice', password: ' x ' });
  });

  it('restores an authenticated session and stops entrance polling', async () => {
    localStorage.setItem('veto.session.token:http://localhost:8443', 'test-token');
    fetchMock.mockResolvedValue(available(false, true));
    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ 'X-Veto-Session-Token': 'test-token' });
  });

  it('restores only the selected remote origin credential after changing servers', async () => {
    localStorage.setItem('veto.session.token:https://remote.example', 'remote-token');
    fetchMock.mockResolvedValueOnce(available()).mockResolvedValue(available(false, true));
    await mount();
    await act(async () => {
      await fireEvent.input(screen.getByLabelText('Backend address'), {
        target: { value: 'https://remote.example' },
      });
    });
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({});
    expect(fetchMock.mock.calls[1][0]).toBe('https://remote.example/api/auth/status');
    expect(fetchMock.mock.calls[1][1]?.headers).toEqual({ 'X-Veto-Session-Token': 'remote-token' });
    expect(fetchMock.mock.calls[1][1]?.redirect).toBe('error');
    expect(localStorage.getItem('veto.session.token:https://remote.example')).toBe('remote-token');
  });
  it('keeps signed-in preferences mounted while drafting and validates before explicitly connecting', async () => {
    localStorage.setItem('veto.session.token:http://localhost:8443', 'local-token');
    localStorage.setItem('veto.session.token:https://remote.example', 'remote-token');
    fetchMock.mockImplementation(async () => available(false, true));
    const Preferences = () => {
      const { status, role } = useAuth();
      return (
        <>
          <output data-testid="identity">
            {status}:{role}
          </output>
          <BackendAddressControl />
        </>
      );
    };
    await act(async () => {
      render(
        <I18nProvider>
          <AuthProvider>
            <Preferences />
          </AuthProvider>
        </I18nProvider>,
      );
    });
    expect(screen.getByTestId('identity')).toHaveTextContent('signedIn:ADMIN');
    const address = screen.getByLabelText('Backend address');
    await fireEvent.input(address, { target: { value: 'https://' } });
    expect(screen.getByTestId('identity')).toHaveTextContent('signedIn:ADMIN');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(address).toHaveAttribute('type', 'url');
    const connect = screen.getByRole('button', { name: 'Connect' });
    connect.focus();
    await act(() => fireEvent.click(connect));
    expect(address).toHaveFocus();
    expect(address).toHaveValue('https://');
    expect(address).toHaveAttribute('aria-invalid', 'true');
    expect(address).toHaveAccessibleDescription(/HTTPS/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('identity')).toHaveTextContent('signedIn:ADMIN');
    await fireEvent.input(address, { target: { value: 'https://remote.example' } });
    expect(address).not.toHaveAttribute('aria-describedby');
    await fireEvent.keyDown(address, { key: 'Enter', isComposing: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await fireEvent.keyDown(address, { key: 'Enter' });
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://remote.example/api/auth/status');
    expect(fetchMock.mock.calls[1][1]?.headers).toEqual({ 'X-Veto-Session-Token': 'remote-token' });
    expect(localStorage.getItem('veto.session.token:http://localhost:8443')).toBe('local-token');
    expect(screen.getByTestId('identity')).toHaveTextContent('signedIn:ADMIN');
  });
});
