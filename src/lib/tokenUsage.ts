import type { DeltaData } from '../protocol';
import { cacheUsage, type CacheUsage } from './cacheUsage';
import type { HistoryTurn } from '../api/types';

export type LiveTokenUsage = Extract<DeltaData, { type: 'token_usage' }>;
export interface TokenUsage { cache?: CacheUsage; total: number | null; context: number | null; max: number | null }
const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
/** Raw usage survives rewinds; current occupancy is invalid until the next measured request. */
export function tokenUsageFromHistory(turns: HistoryTurn[], live: LiveTokenUsage[] = []): TokenUsage {
  const measured = new Set(turns.flatMap(turn => (turn.llmUsage ?? []).map(usage => usage.modelCallId)));
  const entries = turns.map(turn => ({
    turnNumber: turn.turnNumber,
    reset: turn.type === 'REWIND' || turn.type === 'AGENT_INIT',
    contextMaxTokens: turn.type === 'AGENT_INIT' ? turn.payload.contextMaxTokens : undefined,
    measurements: turn.payload.restored_from_turn !== undefined ? []
      : turn.type === 'TOKEN_USAGE' ? [turn.payload] : turn.llmUsage ?? [],
  }));
  for (const usage of live) {
    if (!measured.has(usage.modelCallId)) entries.push({
      turnNumber: usage.turnNumber, reset: false, contextMaxTokens: undefined, measurements: [usage],
    });
  }
  entries.sort((a, b) => a.turnNumber - b.turnNumber);
  const result: TokenUsage = { total: null, context: null, max: null,
    cache: cacheUsage(entries.flatMap<unknown>(entry => entry.measurements)) };
  const seenCalls = new Set<string>();
  for (const entry of entries) {
    if (entry.reset) result.context = null;
    if (entry.contextMaxTokens !== undefined) result.max = count(entry.contextMaxTokens);
    const measurements = entry.measurements;
    for (const usage of measurements) {
      if (usage === null || typeof usage !== 'object') continue;
      const input = count(usage.inputTokens);
      const output = count(usage.outputTokens);
      if (input === null || output === null) continue;
      if (typeof usage.modelCallId === 'string' && usage.modelCallId.length > 0) {
        if (seenCalls.has(usage.modelCallId)) continue;
        seenCalls.add(usage.modelCallId);
      }
      result.total = (result.total ?? 0) + input + output;
      if (usage.purpose === 'compaction') continue;
      result.context = input;
      result.max = count(usage.contextMaxTokens);
    }
  }
  return result;
}
