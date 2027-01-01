import { describe, it, expect, vi } from 'vitest';
import { publishPluginAction, subscribePluginAction, subscribePluginRecovery, recoverPluginFrontends } from './events';
import { publishSessionAction, subscribeSessionAction } from '../state/sessionActions';

describe('standalone plugin events', () => {
  it('routes by session and topic and stops on disposal', () => {
    const lifetime = new AbortController();
    const listener = vi.fn();
    subscribePluginAction('session', 'task', listener, lifetime.signal);
    publishPluginAction('other', 'task', {});
    publishPluginAction('session', 'other', {});
    expect(listener).not.toHaveBeenCalled();
    publishPluginAction('session', 'task', { status: 'ready' });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ status: 'ready' });
    lifetime.abort();
    publishPluginAction('session', 'task', {});
    expect(listener).toHaveBeenCalledTimes(1);
  });
});


it('keeps core actions, plugin data and explicit recovery independent', () => {
  const lifetime = new AbortController();
  const catalog = vi.fn();
  const plugin = vi.fn();
  const recovery = vi.fn();
  subscribeSessionAction('s', 'plugin-frontend', catalog, lifetime.signal);
  subscribePluginAction('s', 'one:changed', plugin, lifetime.signal);
  subscribePluginRecovery(recovery, lifetime.signal);
  publishPluginAction('s', 'one:changed', { state: 'ready' });
  expect(plugin).toHaveBeenCalledExactlyOnceWith({ state: 'ready' });
  expect(catalog).not.toHaveBeenCalled();
  expect(recovery).not.toHaveBeenCalled();
  publishSessionAction('s', ['plugin-frontend']);
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(plugin).toHaveBeenCalledTimes(1);
  expect(recovery).not.toHaveBeenCalled();
  recoverPluginFrontends();
  expect(recovery).toHaveBeenCalledTimes(1);
  expect(catalog).toHaveBeenCalledTimes(1);
  lifetime.abort();
  recoverPluginFrontends();
  expect(recovery).toHaveBeenCalledTimes(1);
});

it('scopes core resources to their session and removes disposed subscribers', () => {
  const lifetime = new AbortController();
  const matching = vi.fn();
  const otherResource = vi.fn();
  const otherSession = vi.fn();
  subscribeSessionAction('s', 'plugin-frontend', matching, lifetime.signal);
  subscribeSessionAction('s', 'history', otherResource, lifetime.signal);
  subscribeSessionAction('other', 'plugin-frontend', otherSession, lifetime.signal);
  publishSessionAction('s', ['plugin-frontend', 'plugin-frontend']);
  expect(matching).toHaveBeenCalledTimes(1);
  expect(otherResource).not.toHaveBeenCalled();
  expect(otherSession).not.toHaveBeenCalled();
  lifetime.abort();
  publishSessionAction('s', ['plugin-frontend']);
  expect(matching).toHaveBeenCalledTimes(1);
});
