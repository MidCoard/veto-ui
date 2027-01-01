import { resetSessionResources, sessionResources, recoverSessionResources } from '../../state/sessionResources';
import { act, fireEvent, render, screen, waitFor, within } from '../../test/render';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSessionRecords, listSessionAgents } from '../../api/endpoints';
import { I18nProvider } from '../../i18n/I18nContext';
import SessionRecordsView, { recordToolIdentities } from './SessionRecordsView';
import type { SessionRecord } from '../../api/types';

vi.mock('../../api/endpoints', () => ({ getSessionRecords: vi.fn(), listSessionAgents: vi.fn() }));
const selection = vi.hoisted(() => ({ id: 'trace-session', revision: 0, busStatus: 'connected' }));
vi.mock('../../state/SessionContext', () => ({
  useSessions: () => ({
    currentSessionId: selection.id,
    pending: false,
    recordsRevision: selection.revision,
    busStatus: selection.busStatus,
    sessions: [
      { id: 'trace-session', name: 'trace-session', primaryAgentId: 'agent-12345678' },
      { id: 'other-id', name: 'another-session', primaryAgentId: 'agent-b' },
    ],
  }),
}));

const emptyToolUsage = {
  totalCalls: 0,
  activeCalls: 0,
  rewoundCalls: 0,
  completedCalls: 0,
  successfulCalls: 0,
  failedCalls: 0,
  pendingCalls: 0,
  syntheticResponses: 0,
  orphanResponses: 0,
  malformedCalls: 0,
  tools: [],
};

describe('SessionRecordsView', () => {
  beforeEach(() => {
    localStorage.clear();
    selection.id = 'trace-session';
    selection.revision = 0;
    selection.busStatus = 'connected';
    vi.clearAllMocks();
    vi.mocked(listSessionAgents).mockResolvedValue([]);
    vi.mocked(getSessionRecords).mockResolvedValue({
      sessionId: 'session-id',
      sessionName: 'trace-session',
      rawRecordCount: 10,
      visibleRecordCount: 7,
      rewoundRecordCount: 2,
      toolResultPresentation: 'DETAILED',
      toolUsage: {
        ...emptyToolUsage,
        totalCalls: 2,
        completedCalls: 2,
        successfulCalls: 1,
        failedCalls: 1,
        tools: [
          {
            toolName: 'run_command',
            totalCalls: 2,
            activeCalls: 2,
            rewoundCalls: 0,
            successfulCalls: 1,
            failedCalls: 1,
            pendingCalls: 0,
            averageDurationMillis: 125,
            maxDurationMillis: 200,
            lastCalledAt: '2026-08-30T00:00:07Z',
            failuresByCode: { TOOL_FAILURE: 1 },
          },
        ],
      },
      records: [
        {
          agentId: 'agent-12345678',
          turnNumber: 1,
          type: 'AGENT_INIT',
          tokenCount: 123,
          tokenCountSource: 'measured',
          payload: {
            role: 'standalone',
            system_prompt: '# Exact linked system instructions\n\n**Policy:** safe',
            provider: 'DEEPSEEK',
            model: 'm1',
          },
          timestamp: '2026-08-30T00:00:00Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 2,
          type: 'USER_PROMPT',
          payload: { content: 'A visible user request' },
          timestamp: '2026-08-30T00:00:02Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 3,
          type: 'ASSISTANT_RESPONSE',
          payload: { content: 'Superseded answer remains visible' },
          timestamp: '2026-08-30T00:00:03Z',
          active: false,
          rewoundByTurnNumber: 5,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 5,
          type: 'REWIND',
          payload: { from_index: 1 },
          timestamp: '2026-08-30T00:00:05Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 2,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 6,
          type: 'ASSISTANT_RESPONSE',
          payload: { content: 'Current effective answer' },
          timestamp: '2026-08-30T00:00:06Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 7,
          type: 'TOOL_RESPONSE',
          payload: {
            content: JSON.stringify({
              status: 'success',
              format: 'plaintext',
              content: 'green result',
              errorCode: null,
            }),
            success: true,
            status: 'success',
            format: 'plaintext',
            presentation: 'DETAILED',
          },
          timestamp: '2026-08-30T00:00:07Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 8,
          type: 'TOOL_RESPONSE',
          payload: { content: 'yellow result' },
          timestamp: '2026-08-30T00:00:08Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
        {
          agentId: 'agent-12345678',
          turnNumber: 9,
          type: 'TOOL_RESPONSE',
          payload: {
            content: 'red result',
            success: false,
            status: 'failure',
            format: 'plaintext',
            errorCode: 'TOOL_FAILURE',
          },
          timestamp: '2026-08-30T00:00:09Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
      ],
    });
  });

  it('opens the cited agent and loads a source beyond the initial forty records', async () => {
    const snapshot = await getSessionRecords('trace-session');
    vi.mocked(getSessionRecords).mockResolvedValue({
      ...snapshot,
      records: Array.from({ length: 55 }, (_, index) => ({
        agentId: 'source-agent',
        turnNumber: index + 1,
        type: 'USER_PROMPT',
        payload: { content: `Message ${index + 1}: cited words` },
        timestamp: '2026-09-10T00:00:00Z',
        active: true,
        rewoundByTurnNumber: 0,
        rewoundRecords: 0,
      })),
    });
    const { container } = render(
      <I18nProvider>
        <SessionRecordsView
          location={{
            session: 'trace-session',
            agent: 'source-agent',
            turn: 51,
            field: 'content',
            start: 12,
            end: 23,
            text: 'cited words',
          }}
        />
      </I18nProvider>,
    );
    await screen.findByRole('region', { name: 'Quoted passage in context' });
    expect(container.querySelector('mark')?.textContent).toBe('cited words');
    expect(screen.getByText('T-51')).toBeInTheDocument();
  });

  it('does not present legacy context deltas as message token counts', async () => {
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    await screen.findByText('green result');
    expect(screen.queryByText(/Input increase/)).not.toBeInTheDocument();
    expect(screen.queryByText('Block tokens: —')).not.toBeInTheDocument();
  });

  it('separates input and output usage by record type', async () => {
    const initial = await getSessionRecords('trace-session');
    vi.mocked(getSessionRecords).mockResolvedValue({
      ...initial,
      records: (['USER_PROMPT', 'ASSISTANT_THOUGHT', 'TOOL_CALL', 'ASSISTANT_RESPONSE'] as const).map(
        (type, index) => ({
          ...initial.records[1],
          turnNumber: index + 1,
          type,
          active: true,
          payload: {
            content: 'text',
            response: 'thinking',
            tool_name: 'view_file',
            args: {},
            model_call_id: 'accepted',
          },
          ...(type === 'USER_PROMPT'
            ? { llmUsage: [{ modelCallId: 'accepted', inputTokens: 1200, outputTokens: 35 }] }
            : {}),
        }),
      ),
    });
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    await screen.findByText('Input tokens: 1,200');
    expect(screen.getByText('USER_PROMPT').closest('article')).not.toHaveTextContent('Output tokens');
    expect(screen.getByText('ASSISTANT_THOUGHT').closest('article')).not.toHaveTextContent(
      /Input tokens|Output tokens/,
    );
    expect(screen.getByText('TOOL_CALL').closest('article')).toHaveTextContent('Output tokens: 35');
    for (const type of ['ASSISTANT_RESPONSE']) {
      expect(screen.getByText(type).closest('article')).toHaveTextContent('Output tokens: 35');
      expect(screen.getByText(type).closest('article')).not.toHaveTextContent('Input tokens');
    }
  });

  it('switches tool records between rendered and raw payloads', async () => {
    const initial = await getSessionRecords('trace-session');
    vi.mocked(getSessionRecords).mockResolvedValue({
      ...initial,
      records: initial.records.map((record) =>
        record.turnNumber === 7
          ? { ...record, payload: { ...record.payload, diagnostic: 'x'.repeat(32 * 1024) + 'raw-payload-tail' } }
          : record,
      ),
    });
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    const [display] = await screen.findAllByRole('radiogroup', { name: 'Tool display TOOL_RESPONSE' });
    const card = display.closest('article')!;
    const raw = within(display).getByRole('radio', { name: 'Raw' });
    const rendered = within(display).getByRole('radio', { name: 'Rendered' });
    expect(rendered).toHaveAttribute('aria-checked', 'true');
    await act(() => fireEvent.click(raw));
    expect(raw).toHaveAttribute('aria-checked', 'true');
    expect(rendered).toHaveAttribute('aria-checked', 'false');
    expect(card.querySelector('pre')).toHaveTextContent('"success": true');
    expect(card.querySelector('pre')?.textContent).toHaveLength(32 * 1024);
    expect(card).not.toHaveTextContent('raw-payload-tail');
    await fireEvent.click(within(card).getByRole('button', { name: /Show more/ }));
    expect(card.querySelector('pre')).toHaveTextContent('raw-payload-tail');
    expect(within(card).queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
    await act(() => fireEvent.click(rendered));
    expect(rendered).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('green result')).toBeInTheDocument();
  });

  it('renders long histories in batches without dropping access to later records', async () => {
    const initial = await getSessionRecords('trace-session');
    vi.mocked(getSessionRecords).mockResolvedValue({
      ...initial,
      records: Array.from({ length: 105 }, (_, index) => ({
        ...initial.records[1],
        turnNumber: index + 1,
        payload: { content: `Record ${index + 1}` },
      })),
    });
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    await screen.findByText('Record 40');
    expect(screen.queryByText('Record 41')).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /Show more records/ }));
    expect(screen.getByText('Record 80')).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /Show more records/ }));
    expect(screen.getByText('Record 105')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show more records/ })).not.toBeInTheDocument();
  });

  it('aborts the previous request when switching sessions', async () => {
    vi.mocked(getSessionRecords).mockImplementation(() => new Promise(() => {}));
    const view = render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    const calls = vi.mocked(getSessionRecords).mock.calls;
    const signal = calls[calls.length - 1][1]!;
    selection.id = 'other-id';
    await view.rerender(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    expect(signal.aborted).toBe(true);
    await waitFor(() => expect(getSessionRecords).toHaveBeenLastCalledWith('other-id', expect.any(AbortSignal)));
    expect(screen.getByRole('heading', { name: 'another-session' })).toBeInTheDocument();
  });

  it('renders the exact prompt and rewind boundary from the server projection', async () => {
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );

    await screen.findByText('Open system prompt');
    expect(screen.queryByText('Exact linked system instructions')).not.toBeInTheDocument();
    expect(screen.getByText('standalone')).toBeInTheDocument();
    await fireEvent.click(screen.getByText('Open system prompt'));
    expect(await screen.findByRole('heading', { name: 'Exact linked system instructions' })).toBeInTheDocument();
    expect(screen.getByText('Policy:').tagName).toBe('STRONG');
    const modes = within(screen.getByRole('radiogroup', { name: 'System prompt display mode' }));
    const markdown = modes.getByRole('radio', { name: 'Markdown' });
    const raw = modes.getByRole('radio', { name: 'Raw' });
    expect(markdown).toHaveAttribute('aria-checked', 'true');
    await act(() => fireEvent.click(raw));
    expect(raw).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('heading', { name: 'Exact linked system instructions' })).not.toBeInTheDocument();
    expect(screen.getByText(/# Exact linked system instructions/)).toBeInTheDocument();
    await act(() => fireEvent.click(markdown));
    expect(markdown).toHaveAttribute('aria-checked', 'true');
    expect(await screen.findByRole('heading', { name: 'Exact linked system instructions' })).toBeInTheDocument();
    expect(screen.getByText('2 record(s) removed')).toBeInTheDocument();
    expect(screen.getByText('Superseded answer remains visible')).toBeInTheDocument();
    expect(screen.getByText('Rewound by T-05')).toBeInTheDocument();
    expect(screen.getByText('Superseded answer remains visible').closest('article')).toHaveAttribute(
      'data-record-state',
      'rewound',
    );
    expect(screen.getByText('Current effective answer')).toBeInTheDocument();
    expect(screen.getByText('A visible user request').closest('article')).toHaveClass('border-sky-500/45');
    expect(screen.getByText('Current effective answer').closest('article')).toHaveClass('border-paper/40');
    expect(screen.getByText('green result').closest('article')).toHaveClass('border-pass/45');
    expect(screen.getByText('yellow result').closest('article')).toHaveClass('border-amber-400/45');
    expect(screen.getByText('red result').closest('article')).toHaveClass('border-verdict/45');
    expect(screen.getByText('Additional tool-result information')).toBeInTheDocument();
    expect(screen.getByText('TOOL_FAILURE')).toBeInTheDocument();
  });

  it('selects a child stream independently and lists agents without saved turns', async () => {
    const initial = await getSessionRecords('trace-session');
    vi.mocked(getSessionRecords).mockResolvedValue({
      ...initial,
      records: [
        ...initial.records,
        {
          agentId: 'child',
          turnNumber: 1,
          type: 'USER_PROMPT',
          payload: { content: 'Read the child objective' },
          timestamp: '2026-08-30T00:00:10Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
      ],
    });
    const metadata = {
      role: 'STANDALONE' as const,
      state: 'TERMINATED' as const,
      live: false,
      parentAgentId: 'agent-12345678',
      parentCallId: 'fetch',
      createdAt: null,
      startedAt: null,
      endedAt: null,
    };
    vi.mocked(listSessionAgents).mockResolvedValue([
      { ...metadata, id: 'child', name: 'Web reader' },
      { ...metadata, id: 'old-child', name: 'Older reader' },
    ]);
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    const childCard = await screen.findByRole('button', { name: /Web reader/ });
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /All agents/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Primary agent/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('A visible user request')).toBeInTheDocument();
    expect(screen.queryByText('Read the child objective')).not.toBeInTheDocument();
    await fireEvent.click(childCard);
    expect(childCard).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Read the child objective')).toBeInTheDocument();
    expect(screen.queryByText('A visible user request')).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /Older reader/ }));
    expect(screen.getByText(/No conversation history/)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: /Primary agent/ }));
    expect(screen.getByText('A visible user request')).toBeInTheDocument();
  });

  it('renders content-only mode without the metadata grid', async () => {
    vi.mocked(getSessionRecords).mockResolvedValue({
      sessionId: 'content-only-id',
      sessionName: 'trace-session',
      rawRecordCount: 1,
      visibleRecordCount: 1,
      rewoundRecordCount: 0,
      toolResultPresentation: 'BASIC',
      toolUsage: emptyToolUsage,
      records: [
        {
          agentId: 'agent-content-only',
          turnNumber: 1,
          type: 'TOOL_RESPONSE',
          payload: {
            content: 'the exact same tool content',
            success: false,
            status: 'failure',
            format: 'plaintext',
            errorCode: 'HIDDEN_IN_THIS_MODE',
          },
          timestamp: '2026-08-30T00:00:00Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
      ],
    });

    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );

    expect(await screen.findByText('the exact same tool content')).toBeInTheDocument();
    expect(screen.queryByText(/Additional tool-result information/)).not.toBeInTheDocument();
    expect(screen.queryByText('HIDDEN_IN_THIS_MODE')).not.toBeInTheDocument();
    expect(screen.queryByText('Error code')).not.toBeInTheDocument();
  });

  it('does not expose the legacy migration sentinel as an agent role', async () => {
    vi.mocked(getSessionRecords).mockResolvedValue({
      sessionId: 'legacy-session-id',
      sessionName: 'trace-session',
      rawRecordCount: 1,
      visibleRecordCount: 1,
      rewoundRecordCount: 0,
      toolResultPresentation: 'DETAILED',
      toolUsage: emptyToolUsage,
      records: [
        {
          agentId: 'agent-legacy-row',
          turnNumber: 1,
          type: 'AGENT_INIT',
          payload: {
            role: 'legacy',
            system_prompt: 'Old prompt',
            provider: 'DEEPSEEK',
            model: 'old-model',
          },
          timestamp: '2026-08-30T00:00:00Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
      ],
    });

    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );

    expect(await screen.findByText('Provider: DEEPSEEK')).toBeInTheDocument();
    expect(screen.queryByText('legacy')).not.toBeInTheDocument();
  });
  it('shows a guide-only response as a plan, separately from actual calls', async () => {
    vi.mocked(getSessionRecords).mockResolvedValue({
      sessionId: 'guided',
      sessionName: 'trace-session',
      rawRecordCount: 1,
      visibleRecordCount: 1,
      rewoundRecordCount: 0,
      toolResultPresentation: 'BASIC',
      toolUsage: emptyToolUsage,
      records: [
        {
          agentId: 'agent',
          turnNumber: 1,
          type: 'ASSISTANT_THOUGHT',
          payload: {
            response: JSON.stringify({
              guide: {
                actions: [
                  {
                    id: 'read',
                    label: 'Read the sample',
                    type: 'tool',
                    tool: 'read_file',
                    inputs: { path: 'sample.txt' },
                  },
                  {
                    id: 'branch',
                    label: 'Check the result',
                    type: 'conditional_goto',
                    true_goto: 2,
                    false_goto: 3,
                  },
                  { id: 'done', label: 'Finish', type: 'STOP', result_binding: '$answer' },
                ],
              },
            }),
          },
          timestamp: '2026-09-05T00:00:00Z',
          active: true,
          rewoundByTurnNumber: 0,
          rewoundRecords: 0,
        },
      ],
    });
    render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Execution plan · steps' })).toBeInTheDocument();
    expect(screen.queryByText('Plan execution enabled')).not.toBeInTheDocument();
    expect(screen.getByText(/This is the submitted plan/)).toBeInTheDocument();
    expect(screen.getByText('Read the sample')).toBeVisible();
    expect(screen.getByText('tool · read_file')).toBeVisible();
    expect(screen.getByText('conditional_goto · true → 2 · false → 3')).toBeVisible();
    expect(screen.getByText('STOP · $answer')).toBeVisible();
    expect(screen.getByText('Arguments').closest('details')).not.toHaveAttribute('open');
  });

  it('refreshes idle records on session events and reconnection without a refresh button', async () => {
    const view = render(
      <I18nProvider>
        <SessionRecordsView />
      </I18nProvider>,
    );
    await screen.findByText('A visible user request');
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
    const initial = vi.mocked(getSessionRecords).mock.calls.length;
    await act(() => sessionResources('trace-session').records.invalidate());
    await waitFor(() => expect(getSessionRecords).toHaveBeenCalledTimes(initial + 1));
    await act(() => recoverSessionResources());
    await waitFor(() => expect(getSessionRecords).toHaveBeenCalledTimes(initial + 2));
    view.unmount();
  });

  it('does not poll observed records or refresh after unmount', async () => {
    vi.useFakeTimers();
    try {
      const view = render(
        <I18nProvider>
          <SessionRecordsView />
        </I18nProvider>,
      );
      await act(async () => {});
      expect(getSessionRecords).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2250);
      });
      expect(getSessionRecords).toHaveBeenCalledTimes(1);
      view.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(getSessionRecords).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

afterEach(() => resetSessionResources());

it('pairs Records result provenance by Agent and call ID, never by visible aliases alone', () => {
  const make = (
    agentId: string,
    type: SessionRecord['type'],
    payload: Record<string, unknown>,
  ): SessionRecord => ({
    agentId,
    type,
    payload,
    turnNumber: 1,
    timestamp: '',
    active: true,
    rewoundByTurnNumber: 0,
    rewoundRecords: 0,
  });
  const first = make('a', 'TOOL_CALL', {
    call_id: 'same',
    tool_name: 'alias',
    plugin_id: 'producer',
    tool_local_id: 'read',
  });
  const other = make('b', 'TOOL_CALL', {
    call_id: 'same',
    tool_name: 'alias',
    plugin_id: 'other',
    tool_local_id: 'other_read',
  });
  const result = make('a', 'TOOL_RESPONSE', { call_id: 'same', content: 'text' }),
    orphan = make('c', 'TOOL_RESPONSE', { call_id: 'same', content: 'orphan' }),
    missing = make('a', 'TOOL_RESPONSE', {});
  const identities = recordToolIdentities([first, other, result, orphan, missing]);
  expect(identities.get(result)).toEqual({ toolName: 'alias', pluginId: 'producer', localId: 'read' });
  expect(identities.get(orphan)?.pluginId).toBeUndefined();
  expect(identities.has(missing)).toBe(false);
});
