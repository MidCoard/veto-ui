import type { PendingVeto } from '../../api/types';
import { act, cleanup, fireEvent, render, screen, within } from '../../test/render';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18nContext';
import LedgerStream from './LedgerStream';
const state = await vi.hoisted(async () =>
  (await import('vue')).shallowReactive({
    vetoes: [] as PendingVeto[],
    resolveVeto: vi.fn(),
    busStatus: 'connected',
    pending: false,
    history: { data: null as unknown, loading: true, stale: true, error: null as unknown },
  }),
);
vi.mock('../../state/SessionContext', () => ({
  useSessions: () => ({ ...state, currentSessionId: 's', sessions: [], entries: [], questions: [] }),
}));
vi.mock('../../state/useSessionResource', () => ({ useSessionResource: () => () => state.history }));
beforeEach(() => {
  localStorage.clear();
  state.vetoes = [];
  state.resolveVeto.mockReset();
  state.busStatus = 'connected';
  state.pending = false;
  state.history = { data: null, loading: true, stale: true, error: null };
});
afterEach(cleanup);
const show = () =>
  render(
    <I18nProvider>
      <LedgerStream />
    </I18nProvider>,
  );
it('does not invite a first message while history is loading or failed', async () => {
  const view = show();
  expect(screen.queryByText('Start a conversation')).not.toBeInTheDocument();
  state.history = { data: null, loading: false, stale: true, error: new Error('offline') };
  await view.rerender(
    <I18nProvider>
      <LedgerStream />
    </I18nProvider>,
  );
  expect(screen.getByText('Try again shortly, or refresh the page to reload.')).toBeInTheDocument();
  expect(screen.queryByText('Start a conversation')).not.toBeInTheDocument();
});
it('shows the invitation only for successfully loaded empty history', () => {
  state.history = { data: [], loading: false, stale: false, error: null };
  show();
  expect(screen.getByText('Start a conversation')).toBeInTheDocument();
});
it('prioritizes disconnection over empty and running states', () => {
  state.busStatus = 'reconnecting';
  state.pending = true;
  show();
  expect(screen.getByText('Connection unavailable')).toBeInTheDocument();
  expect(screen.queryByText('Start a conversation')).not.toBeInTheDocument();
});

it('follows live updates only while the reader is near the bottom', async () => {
  const approval = {
    agentId: 'leader',
    seq: 41,
    callId: 'first',
    toolName: 'read',
    scenario: 'READ',
    args: { path: 'notes.txt' },
    options: ['READ_DECLINE'],
  };
  state.vetoes = [approval];
  const view = show();
  const scroller = view.container.querySelector('.overflow-y-auto') as HTMLElement;
  Object.defineProperties(scroller, {
    clientHeight: { value: 400 },
    scrollHeight: { value: 1200, writable: true },
  });

  scroller.scrollTop = 100;
  fireEvent.scroll(scroller);
  await act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { value: 1600 });
    state.vetoes = [approval, { ...approval, seq: 42, callId: 'second' }];
  });
  expect(scroller.scrollTop).toBe(100);

  scroller.scrollTop = 1190;
  fireEvent.scroll(scroller);
  await act(() => {
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000 });
    state.vetoes = [...state.vetoes, { ...approval, seq: 43, callId: 'third' }];
  });
  expect(scroller.scrollTop).toBe(2000);
});

it('keeps concurrent cards distinct and clears local submission state on a new registration', async () => {
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    const first = {
      agentId: 'leader',
      seq: 41,
      callId: 'shared',
      toolName: 'read',
      scenario: 'READ',
      args: { path: 'notes.txt' },
      options: ['ACCEPT_READ', 'READ_DECLINE'],
    };
    const second = { ...first, agentId: 'mate', seq: 42 };
    state.vetoes = [first, second];
    state.history.data = [{ id: 'mate', name: 'Reviewer' }];
    const view = show();
    const cards = () => screen.getAllByRole('region', { name: 'Waiting for your approval' });
    expect(cards()[0]).toHaveTextContent('Requested by leader');
    expect(cards()[1]).toHaveTextContent('Requested by Reviewer');
    const decline = (index: number) => within(cards()[index]).getByRole('button', { name: 'Decline read' });
    await fireEvent.click(decline(1));
    expect(state.resolveVeto).toHaveBeenCalledExactlyOnceWith(second, 'READ_DECLINE');
    expect(decline(0)).toBeEnabled();
    expect(decline(1)).toBeDisabled();
    state.vetoes = [first, { ...second, seq: 43 }];
    await view.rerender(
      <I18nProvider>
        <LedgerStream />
      </I18nProvider>,
    );
    expect(decline(1)).toBeEnabled();
    state.vetoes = [{ ...second, seq: 44, danger: 'CRITICAL', options: ['EXEC_DECLINE'] }];
    await view.rerender(
      <I18nProvider>
        <LedgerStream />
      </I18nProvider>,
    );
    const blocked = screen.getByRole('region', { name: 'Blocked by policy' });
    expect(within(blocked).getByRole('button', { name: 'Decline' })).toBeEnabled();
    expect(blocked).not.toHaveTextContent('waiting for your decision');
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll;
  }
});

it('shows only safe credential context and submits each offered decision with its own approval', async () => {
  const options = ['SAVE_TEMPORARY', 'SAVE_PERMANENT', 'DECLINE_IMPORT'];
  const credential = (callId: string, seq: number, startLine: number, endLine: number): PendingVeto => ({
    agentId: 'hidden-local-worker',
    callId,
    seq,
    toolName: 'different-call-name',
    scenario: 'CREDENTIAL_IMPORT',
    args: { startLine, endLine, startText: 'synthetic-never-render', label: 'synthetic-untrusted-label' },
    options,
  });
  const first = credential('call-a', 23, 1, 1);
  first.args = { ...first.args, startColumn: 4, endColumn: 18 };
  const second = credential('call-b', 24, 4, 8);
  const third = credential('call-c', 25, 1, 1);
  third.args = { ...third.args, startColumn: 25, endColumn: 36 };
  state.vetoes = [first, second, third];
  show();

  const cards = screen.getAllByRole('region', { name: /save detected credential/i });
  expect(cards[0]).toHaveAccessibleName('Save Detected Credential? Source line 1, columns 4–18');
  expect(cards[1]).toHaveAccessibleName('Save Detected Credential? Source lines 4–8');
  expect(cards[2]).toHaveAccessibleName('Save Detected Credential? Source line 1, columns 25–36');
  expect(cards[0]).toHaveTextContent('Saving alone does not let the model read the value');
  expect(cards[0]).not.toHaveTextContent(/synthetic-never-render|synthetic-untrusted-label|different-call-name/);
  expect(within(cards[0]).queryByText('Raw arguments')).not.toBeInTheDocument();
  expect(within(cards[0]).getAllByRole('button')).toHaveLength(3);

  const temporary = within(cards[0]).getByRole('button', { name: 'Save Temporarily' });
  const permanent = within(cards[1]).getByRole('button', { name: 'Save Permanently' });
  const reject = within(cards[2]).getByRole('button', { name: 'Reject Import' });
  await act(() => { state.busStatus = 'reconnecting'; });
  expect(temporary).toBeDisabled();
  expect(permanent).toBeDisabled();
  expect(reject).toBeDisabled();
  await act(() => { state.busStatus = 'connected'; });
  await fireEvent.click(temporary);
  expect(permanent).toBeEnabled();
  await fireEvent.click(permanent);
  await fireEvent.click(reject);
  expect(state.resolveVeto.mock.calls).toEqual([
    [first, 'SAVE_TEMPORARY'],
    [second, 'SAVE_PERMANENT'],
    [third, 'DECLINE_IMPORT'],
  ]);
});

it('keeps credential failures safe and offers only current server choices after replacement', async () => {
  const approval: PendingVeto = {
    agentId: 'hidden-local-worker',
    callId: 'call-a',
    seq: 23,
    toolName: 'import_credential',
    scenario: 'CREDENTIAL_IMPORT',
    args: { startLine: 'untrusted-source', endLine: 1 },
    options: ['SAVE_TEMPORARY', 'DECLINE_IMPORT', 'UNKNOWN_CREDENTIAL_CHOICE'],
  };
  state.resolveVeto.mockRejectedValueOnce(new Error('synthetic-server-error-detail'));
  state.vetoes = [approval];
  show();
  const card = () => screen.getByRole('region', { name: 'Save Detected Credential?' });
  expect(card()).not.toHaveTextContent('untrusted-source');
  expect(card()).not.toHaveTextContent('unknown credential choice');
  expect(within(card()).queryByRole('button', { name: 'Save Permanently' })).not.toBeInTheDocument();
  const save = () => within(card()).getByRole('button', { name: 'Save Temporarily' });
  await act(() => { fireEvent.click(save()); });
  expect(within(card()).getByRole('alert')).toHaveTextContent('Couldn’t send your decision');
  expect(card()).not.toHaveTextContent('synthetic-server-error-detail');
  expect(save()).toBeEnabled();
  const replacement = { ...approval, seq: 26, options: ['DECLINE_IMPORT'] };
  await act(() => { state.vetoes = [replacement]; });
  expect(within(card()).queryByRole('button', { name: 'Save Temporarily' })).not.toBeInTheDocument();
  expect(within(card()).queryByRole('alert')).not.toBeInTheDocument();
  await fireEvent.click(within(card()).getByRole('button', { name: 'Reject Import' }));
  expect(state.resolveVeto).toHaveBeenLastCalledWith(replacement, 'DECLINE_IMPORT');
});
