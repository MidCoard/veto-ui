import type { LiveTokenUsage } from '../lib/tokenUsage';
import type { HistoryTurn, PendingVeto } from '../api/types';
import { assistantContent } from '../lib/assistantContent';
import { modelCallUsageAnchors, type ModelCallUsage } from '../lib/modelCallUsage';

/**
 * LedgerEntry — one line in the audit ledger for a session.
 *
 * - `seq` is the turn label (rendered T-01, T-02…). It continues across the
 *   exchanges of a session - the label matches the absolute position in the
 *   conversation, not the position within one prompt. User prompt entries
 *   carry seq 0 and render as "YOU" instead. Live assistant entries carry the
 *   same turn number and entry ID as their persisted counterpart.
 * - `live` marks entries streamed from the WS bus while a prompt is in flight;
 *   they are dropped when the authoritative REST response arrives.
 * - Thoughts and tool results render collapsed by default (see LedgerEntryView).
 */
export interface LedgerEntry {
  rawThought?: string;
  plainThought?: boolean;
  runtimeOutputTokens?: number;
  responseUsage?: ModelCallUsage;
  toolOrigin?: string;
  pluginId?: string;
  localId?: string;
  llmUsage?: unknown;
  initialInput?: boolean;
  tokenCount?: number | null;
  tokenCountSource?: string | null;
  id: string;
  seq: number;
  timestamp?: string;
  kind: 'user' | 'thought' | 'message' | 'tool_call' | 'tool_result' | 'status' | 'error';
  text: string;
  toolName?: string;
  callId?: string;
  resultEntry?: LedgerEntry;
  args?: Record<string, unknown>;
  /** Tool-result outcome, or exchange outcome (false flags a failed run). */
  success?: boolean;
  errorCode?: string;
  live?: boolean;
  /** Local status or error position, relative to persisted turns in this agent. */
  afterTurn?: number;
}

let entryCounter = 0;

export function nextEntryId(prefix = 'e'): string {
  entryCounter += 1;
  return `${prefix}-${entryCounter}`;
}

/** Format a turn label: seq 3 → "T-03". */
export function turnLabel(seq: number): string {
  return `T-${String(seq).padStart(2, '0')}`;
}

/** A user prompt entry opens a new exchange (seq 0 — the agent turns number from T-01). */
export function userEntry(text: string): LedgerEntry {
  return { id: nextEntryId('u'), seq: 0, kind: 'user', text, timestamp: new Date().toISOString() };
}

/**
 * Assistant output for one persisted agent turn, received before its REST
 * snapshot. `turnNumber` comes from the delta payload, not the bus sequence.
 * The stable ID lets history replace this entry without remounting its view.
 */
export function liveEntry(
  kind: 'thought' | 'message',
  text: string,
  turnNumber: number,
  timestamp = new Date().toISOString(),
): LedgerEntry {
  return {
    id: `h-${turnNumber}`,
    seq: turnNumber,
    kind,
    text,
    live: true,
    timestamp,
    ...(kind === 'thought' ? { plainThought: true } : {}),
  };
}

export function statusEntry(text: string, afterTurn?: number): LedgerEntry {
  return {
    id: nextEntryId('status'),
    seq: 0,
    kind: 'status',
    text,
    timestamp: new Date().toISOString(),
    afterTurn,
  };
}

export function errorEntry(text: string, afterTurn?: number): LedgerEntry {
  return { id: nextEntryId('err'), seq: 0, kind: 'error', text, timestamp: new Date().toISOString(), afterTurn };
}

// ---- Persisted history (GET /api/sessions/{sessionId}/history) ----

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Current thoughts carry provider reasoning as plain text. Historical envelopes
 * still expose their displayable `thought` field.
 */
function thoughtText(raw: string, plainText = false): string {
  return assistantContent(raw, plainText).thought;
}

/**
 * Rebuild ledger entries from persisted turns. The real turnNumber becomes
 * the T-nn label; user prompts keep seq 0 ("YOU"). Meta turns (AGENT_INIT,
 * REWIND, COMPACTION_SUMMARY, USER_INTERRUPT) are skipped.
 *
 * Ids are deterministic (`h-<turnNumber>`): rebuilding from a longer history
 * keeps the same Vue keys for existing entries, so expand/collapse state
 * survives the history-driven rebuilds.
 */
export function entriesFromHistory(turns: HistoryTurn[]): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  // TOOL_RESPONSE payloads carry no tool_name — recover it via call_id.
  const toolNameByCallId = new Map<string, string>();
  const identities = new Map<string, { pluginId: string; localId: string }>();
  for (const turn of turns) {
    const payload = turn.payload;
    if (typeof payload.restored_from_turn === 'number') continue;
    const id = `h-${turn.turnNumber}`;
    switch (turn.type) {
      case 'EXECUTION_ERROR':
        if (payload.recoverable === true) break;
        entries.push({
          id,
          timestamp: turn.timestamp,
          seq: turn.turnNumber,
          kind: 'error',
          errorCode: 'EXECUTION_ERROR',
          text: asString(payload.content),
        });
        break;
      case 'USER_PROMPT':
        entries.push({ id, timestamp: turn.timestamp, seq: 0, kind: 'user', text: asString(payload.content) });
        break;
      case 'ASSISTANT_THOUGHT':
        entries.push({
          id,
          timestamp: turn.timestamp,
          seq: turn.turnNumber,
          kind: 'thought',
          rawThought: asString(payload.response),
          text: thoughtText(asString(payload.response), payload.response_format === 'text'),
          plainThought: payload.response_format === 'text',
        });
        break;
      case 'ASSISTANT_RESPONSE':
        entries.push({
          id,
          timestamp: turn.timestamp,
          seq: turn.turnNumber,
          kind: 'message',
          text: asString(payload.content),
        });
        break;
      case 'TOOL_CALL': {
        const toolName = asString(payload.tool_name);
        const callId = asString(payload.call_id);
        if (callId !== '' && toolName !== '') {
          toolNameByCallId.set(callId, toolName);
          identities.set(callId, {
            pluginId: asString(payload.plugin_id),
            localId: asString(payload.tool_local_id),
          });
        }
        entries.push({
          id,
          timestamp: turn.timestamp,
          seq: turn.turnNumber,
          kind: 'tool_call',
          text: toolName,
          toolName,
          toolOrigin: asString(payload.tool_origin),
          pluginId: asString(payload.plugin_id),
          localId: asString(payload.tool_local_id),
          ...(callId !== '' ? { callId } : {}),
          args: asRecord(payload.args),
        });
        break;
      }
      case 'TOOL_RESPONSE': {
        const callId = asString(payload.call_id);
        entries.push({
          id,
          timestamp: turn.timestamp,
          seq: turn.turnNumber,
          kind: 'tool_result',
          text: asString(payload.content),
          ...(callId !== '' ? { callId } : {}),
          success: typeof payload.success === 'boolean' ? payload.success : undefined,
          errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : undefined,
          toolName: callId !== '' ? toolNameByCallId.get(callId) : undefined,
          ...identities.get(callId),
        });
        break;
      }
      default:
        // AGENT_INIT / REWIND / COMPACTION_SUMMARY / USER_INTERRUPT.
        break;
    }
  }
  const turnById = new Map(turns.map((turn) => [`h-${turn.turnNumber}`, turn]));
  const calls = modelCallUsageAnchors(turns);
  const firstUser = turns.find(
    (turn) => turn.type === 'USER_PROMPT' && turn.payload.restored_from_turn === undefined,
  );
  for (const entry of entries) {
    const turn = turnById.get(entry.id);
    entry.initialInput = turn !== undefined && turn === firstUser;
    if (turn?.payload.runtimeOutputTokens === 0) entry.runtimeOutputTokens = 0;
    entry.llmUsage = turn?.payload.restored_from_turn === undefined ? turn?.llmUsage : undefined;
    if (turn) entry.responseUsage = calls.get(turn);
    if (
      turn &&
      ('usedTokens' in turn ||
        'tokenCount' in turn ||
        'usedTokens' in turn.payload ||
        'tokenCount' in turn.payload)
    ) {
      const value = turn.usedTokens ?? turn.payload.usedTokens ?? turn.tokenCount ?? turn.payload.tokenCount;
      entry.tokenCount =
        (turn.tokenCountSource ?? turn.payload.tokenCountSource) === 'estimated'
          ? null
          : typeof value === 'number'
            ? value
            : null;
      const source = turn.tokenCountSource ?? turn.payload.tokenCountSource;
      entry.tokenCountSource = typeof source === 'string' ? source : null;
    }
  }
  return entries;
}

// ---- Unified append pipeline: history turns + local (not-yet-persisted) entries ----

/**
 * Per-session ledger state. `turns` is the durable backend turn log — the
 * single source of truth for ordering and T-nn numbering. `local` holds
 * entries that exist only client-side or haven't landed in the turn log yet:
 * the just-sent user prompt, live bus thought/message frames, and error
 * entries. Runtime errors retain their position relative to persisted turns.
 */
export interface SessionLedger {
  liveUsage?: LiveTokenUsage[];
  /** Undefined until the first successful history fetch. */
  turns: HistoryTurn[] | undefined;
  local: LedgerEntry[];
}

export const EMPTY_LEDGER: SessionLedger = { turns: undefined, local: [] };

/** Record metadata can change without adding a turn. Reject older measurement snapshots. */
export function acceptsHistoryUpdate(previous: HistoryTurn[] | undefined, incoming: HistoryTurn[]): boolean {
  if (previous === undefined || incoming.length > previous.length) return true;
  if (incoming.length < previous.length) return false;
  const attempts = (turn: HistoryTurn) => (Array.isArray(turn.llmUsage) ? turn.llmUsage.length : 0);
  const before = new Map(previous.map((turn) => [turn.turnNumber, attempts(turn)]));
  if (incoming.some((turn) => attempts(turn) < (before.get(turn.turnNumber) ?? 0))) return false;
  return JSON.stringify(previous) !== JSON.stringify(incoming);
}

/** Keep anchored notices and failures in place as later persisted turns arrive. */
export function deriveEntries(ledger: SessionLedger): LedgerEntry[] {
  const persisted = ledger.turns !== undefined ? entriesFromHistory(ledger.turns) : [];
  const result = [...persisted];
  for (const entry of reconcileLocal(ledger.turns ?? [], ledger.local)) {
    const anchor = entry.afterTurn;
    const index =
      anchor === undefined
        ? -1
        : result.findIndex((item) => /^h-\d+$/.test(item.id) && Number(item.id.slice(2)) > anchor);
    if (index === -1) result.push(entry);
    else result.splice(index, 0, entry);
  }
  return result;
}

function removeFirst(entries: LedgerEntry[], match: (entry: LedgerEntry) => boolean): void {
  const index = entries.findIndex(match);
  if (index !== -1) entries.splice(index, 1);
}

/**
 * Drop local entries now represented in the persisted turns, so nothing
 * renders twice. Assistant output matches its agent turn, so repeated text in
 * different turns remains distinct and either REST/delta arrival order works:
 * - USER_PROMPT turns consume local user entries.
 * - ASSISTANT_THOUGHT / ASSISTANT_RESPONSE turns consume local live
 *   thought/message entries with the same turn number.
 * Error entries and unmatched locals survive.
 */
export function reconcileLocal(turns: HistoryTurn[], local: LedgerEntry[]): LedgerEntry[] {
  const remaining = [...local];
  for (const turn of turns) {
    switch (turn.type) {
      case 'EXECUTION_ERROR':
        removeFirst(
          remaining,
          (entry) =>
            entry.kind === 'error' &&
            entry.afterTurn === turn.turnNumber &&
            entry.text === asString(turn.payload.content),
        );
        break;
      case 'USER_PROMPT': {
        const text = asString(turn.payload.content);
        removeFirst(remaining, (entry) => entry.kind === 'user' && entry.live !== true && entry.text === text);
        break;
      }
      case 'ASSISTANT_THOUGHT': {
        removeFirst(
          remaining,
          (entry) => entry.kind === 'thought' && entry.live === true && entry.seq === turn.turnNumber,
        );
        break;
      }
      case 'ASSISTANT_RESPONSE': {
        removeFirst(
          remaining,
          (entry) => entry.kind === 'message' && entry.live === true && entry.seq === turn.turnNumber,
        );
        break;
      }
      default:
        break;
    }
  }
  return remaining;
}

/** Identity of a single registration within a session, including repeated calls. */
export function vetoKey(veto: PendingVeto): string {
  return JSON.stringify([veto.agentId, veto.callId, veto.seq]);
}

/** Keep live cards in first-seen order, refreshing their details and dropping resolved calls. */
export function mergeVetoes(prev: PendingVeto[], next: PendingVeto[]): PendingVeto[] {
  const fresh = new Map(next.map((veto) => [vetoKey(veto), veto]));
  const ordered: PendingVeto[] = [];
  for (const veto of prev) {
    const key = vetoKey(veto);
    const updated = fresh.get(key);
    if (updated) {
      ordered.push(updated);
      fresh.delete(key);
    }
  }
  return [...ordered, ...fresh.values()];
}

/** Conversation-only projection. Preserve the original records and never pair by tool name. */
export function combineToolEntries(entries: LedgerEntry[]): LedgerEntry[] {
  const output: LedgerEntry[] = [];
  const calls = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === 'tool_call') {
      if (entry.callId) calls.set(entry.callId, output.length);
      output.push(entry);
    } else if (entry.kind === 'tool_result') {
      const previous = output[output.length - 1];
      const index = entry.callId
        ? calls.get(entry.callId)
        : previous?.kind === 'tool_call' &&
            !previous.callId &&
            !previous.resultEntry &&
            previous.toolName === entry.toolName &&
            output.filter(
              (item) =>
                item.kind === 'tool_call' && !item.callId && !item.resultEntry && item.toolName === entry.toolName,
            ).length === 1
          ? output.length - 1
          : undefined;
      if (index === undefined || output[index].resultEntry) output.push(entry);
      else {
        output[index] = { ...output[index], resultEntry: entry };
        if (entry.callId) calls.delete(entry.callId);
      }
    } else output.push(entry);
  }
  return output;
}
