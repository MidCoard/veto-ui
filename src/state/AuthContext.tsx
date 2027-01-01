import type { VNodeChild } from 'vue';
import { memoize, useSubscription, createScope, readScope } from './vue';
import { shallowRef, defineComponent } from 'vue';

import { ApiError, getToken, onUnauthorized, setToken } from '../api/client';
import { login, logout, setup } from '../api/endpoints';
import { useI18n } from '../i18n/I18nContext';
import type { Translate } from '../i18n/I18nContext';
import {
  BACKEND_ADDRESS_KEY,
  backendApiUrl,
  getBackendAddress,
  normalizeBackendAddress,
  setBackendAddress,
} from '../config/backend';

/**
 * AuthContext — boot flow and session-token lifecycle.
 *
 * Boot: read the stored token, then GET /api/auth/status:
 *   - setupNeeded                    → 'setup'      (first-run vault init)
 *   - token present && authenticated → 'signedIn'
 *   - otherwise                      → 'signedOut'
 * Tokens live in-memory server-side, so any 401 (e.g. after a backend restart)
 * routes back to 'signedOut' with an explanatory message.
 */

export type ConnectionState = 'checking' | 'online' | 'offline' | 'invalid';

export type AuthState = 'loading' | 'setup' | 'signedOut' | 'signedIn';

interface AuthContextValue {
  status: AuthState;
  connection: ConnectionState;
  addressInput: string;
  changeAddress: (value: string) => void;
  userId: string | null;
  username: string | null;
  role: string | null;
  authError: string | null;
  signIn: (username: string, password: string) => Promise<boolean>;
  firstRunSetup: (username: string, password: string) => Promise<boolean>;
  signOut: () => void;
}

const AuthContext = createScope<AuthContextValue | null>(null);

const MIN_PASSWORD_LENGTH = 8;

export const AuthProvider = defineComponent(
  (_: { children?: VNodeChild }, { slots }) => {
    let translateLatest: Translate = useI18n().t;
    const statusState = shallowRef<AuthState>('loading');
    const userIdState = shallowRef<string | null>(null);
    const usernameState = shallowRef<string | null>(null);
    const roleState = shallowRef<string | null>(null);
    const authErrorState = shallowRef<string | null>(null);
    const addressInputState = shallowRef(String(getBackendAddress()));
    const connectionState = shallowRef<ConnectionState>('checking');
    let authEpoch = 0;
    const observeStorage = useSubscription();
    const checkConnection = useSubscription();
    const handleUnauthorized = useSubscription();
    const cacheValue = memoize();

    const changeAddress = (value: string): void => {
      authEpoch += 1;
      userIdState.value = null;
      usernameState.value = null;
      roleState.value = null;
      authErrorState.value = null;
      statusState.value = 'signedOut';
      connectionState.value = 'checking';
      addressInputState.value = value;
    };

    const signIn = async (user: string, password: string): Promise<boolean> => {
      if (connectionState.value !== 'online') return false;
      const epoch = ++authEpoch;
      authErrorState.value = null;
      try {
        const response = await login({ username: user, password });
        if (epoch !== authEpoch) return false;
        authEpoch += 1;
        setToken(response.token);
        userIdState.value = response.userId;
        usernameState.value = response.username;
        roleState.value = response.role;
        statusState.value = 'signedIn';
        return true;
      } catch (error) {
        if (epoch !== authEpoch) return false;
        authErrorState.value =
          error instanceof ApiError
            ? error.message
            : translateLatest('error.backendUnreachable', { address: getBackendAddress() });
        return false;
      }
    };

    const firstRunSetup = async (user: string, password: string): Promise<boolean> => {
      if (connectionState.value !== 'online') return false;
      const epoch = ++authEpoch;
      authErrorState.value = null;
      if (password.length < MIN_PASSWORD_LENGTH) {
        authErrorState.value = translateLatest('error.passwordTooShort', { min: MIN_PASSWORD_LENGTH });
        return false;
      }
      try {
        const response = await setup({ username: user, password });
        if (epoch !== authEpoch) return false;
        authEpoch += 1;
        setToken(response.token);
        userIdState.value = response.userId;
        usernameState.value = response.username;
        roleState.value = response.role;
        statusState.value = 'signedIn';
        return true;
      } catch (error) {
        if (epoch !== authEpoch) return false;
        authErrorState.value =
          error instanceof ApiError
            ? error.message
            : translateLatest('error.backendUnreachable', { address: getBackendAddress() });
        return false;
      }
    };

    const signOut = (): void => {
      authEpoch += 1;
      void logout().catch(() => {
        // Best-effort: the token may already be dead server-side.
      });
      setToken(null);
      userIdState.value = null;
      usernameState.value = null;
      roleState.value = null;
      authErrorState.value = null;
      statusState.value = 'signedOut';
    };

    return () => {
      const children = slots.default?.();

      const { t } = useI18n();
      // Long-lived requests report errors in the currently selected language.
      translateLatest = t;

      const status = statusState.value;
      const userId = userIdState.value;
      const username = usernameState.value;
      const role = roleState.value;
      const authError = authErrorState.value;

      const addressInput = addressInputState.value;
      const connection = connectionState.value;

      const signedIn = status === 'signedIn';

      observeStorage(() => {
        const changed = (event: StorageEvent): void => {
          if (event.storageArea === localStorage && (event.key === BACKEND_ADDRESS_KEY || event.key === null)) {
            changeAddress(getBackendAddress());
          }
        };
        window.addEventListener('storage', changed);
        return () => window.removeEventListener('storage', changed);
      }, [changeAddress]);

      checkConnection(() => {
        if (signedIn) return;
        let address: string;
        try {
          address = normalizeBackendAddress(addressInput);
        } catch {
          connectionState.value = 'invalid';
          statusState.value = 'signedOut';
          return;
        }
        let cancelled = false;
        let active: AbortController | null = null;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const check = async (): Promise<void> => {
          if (active !== null) return;
          const controller = new AbortController();
          active = controller;
          const epoch = authEpoch;
          timeout = setTimeout(() => controller.abort(), 5_000);
          const url = new URL(backendApiUrl('/api/auth/status', address));
          const token = getToken(address);
          try {
            const response = await fetch(url.toString(), {
              signal: controller.signal,
              redirect: 'error',
              cache: 'no-store',
              headers: token === null ? {} : { 'X-Veto-Session-Token': token },
            });
            if (cancelled || controller.signal.aborted || epoch !== authEpoch) return;
            if (response.status === 401 && token !== null && token === getToken(address)) {
              setToken(null, address);
            }
            if (!response.ok) throw new Error('Backend unavailable');
            const data = await response.json();
            if (typeof data?.setupNeeded !== 'boolean' || typeof data?.authenticated !== 'boolean') {
              throw new Error('Not a Veto backend');
            }
            if (cancelled || controller.signal.aborted || epoch !== authEpoch) return;
            setBackendAddress(address);
            connectionState.value = 'online';
            if (token !== null && data.authenticated) {
              if (typeof data.userId !== 'string' || typeof data.username !== 'string') {
                throw new Error('Invalid authenticated user');
              }
              userIdState.value = data.userId;
              usernameState.value = data.username;
              roleState.value = typeof data.role === 'string' ? data.role : null;
              statusState.value = 'signedIn';
            } else {
              if (token !== null) setToken(null, address);
              userIdState.value = null;
              usernameState.value = null;
              roleState.value = null;
              statusState.value = data.setupNeeded ? 'setup' : 'signedOut';
            }
          } catch {
            if (cancelled || epoch !== authEpoch) return;
            userIdState.value = null;
            usernameState.value = null;
            roleState.value = null;
            connectionState.value = 'offline';
            statusState.value = 'signedOut';
          } finally {
            clearTimeout(timeout);
            active = null;
          }
        };
        void check();
        const timer = setInterval(() => void check(), 1000);
        return () => {
          cancelled = true;
          clearInterval(timer);
          clearTimeout(timeout);
          active?.abort();
        };
      }, [addressInput, signedIn]);

      handleUnauthorized(() => {
        onUnauthorized(() => {
          authEpoch += 1;
          userIdState.value = null;
          usernameState.value = null;
          roleState.value = null;
          statusState.value = 'signedOut';
          authErrorState.value = translateLatest('error.backendRestarted');
        });
        return () => onUnauthorized(null);
      }, []);

      const value = cacheValue<AuthContextValue>(
        () => ({
          status,
          connection,
          addressInput,
          changeAddress,
          userId,
          username,
          role,
          authError,
          signIn,
          firstRunSetup,
          signOut,
        }),
        [
          status,
          connection,
          addressInput,
          changeAddress,
          userId,
          username,
          role,
          authError,
          signIn,
          firstRunSetup,
          signOut,
        ],
      );

      return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
    };
  },
  { name: 'AuthProvider', inheritAttrs: false },
);

export function useAuth(): AuthContextValue {
  const context = readScope(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
