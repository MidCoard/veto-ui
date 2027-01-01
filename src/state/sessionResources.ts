import { apiRequest, getToken } from '../api/client';
import { getSessionHistory, getSessionRecords, listSessionAgents, listVetoes } from '../api/endpoints';
import type { HistoryTurn, SessionAgent, SessionRecordsView, PendingVeto } from '../api/types';
import { getBackendAddress } from '../config/backend';
import { SessionResource } from './SessionResource';

export interface SessionResources {
  records: SessionResource<SessionRecordsView>;
  agents: SessionResource<SessionAgent[]>;
  history: SessionResource<HistoryTurn[]>;
  interactions: SessionResource<{ vetoes: PendingVeto[] }>;
  execution: SessionResource<{ agentId: string; busy: boolean }[]>;
}
export type SessionResourceName = keyof SessionResources;

let scope = '';
const sessions = new Map<string, SessionResources>();

export function resetSessionResources(): void {
  sessions.forEach((resources) => Object.values(resources).forEach((resource) => resource.dispose()));
  sessions.clear();
  scope = '';
}

export function sessionResources(id: string): SessionResources {
  const identity = JSON.stringify([getBackendAddress(), getToken()]);
  if (scope !== identity) {
    resetSessionResources();
    scope = identity;
  }
  const existing = sessions.get(id);
  if (existing) return existing;
  // Retain a bounded set of inactive sessions for fast view/session switching.
  if (sessions.size >= 32) {
    for (const [candidate, resources] of sessions) {
      if (!Object.values(resources).some((resource) => resource.observed)) {
        Object.values(resources).forEach((resource) => resource.dispose());
        sessions.delete(candidate);
        break;
      }
    }
  }
  const resources = {
    records: new SessionResource((signal) => getSessionRecords(id, signal)),
    agents: new SessionResource((signal) => listSessionAgents(id, signal)),
    history: new SessionResource((signal) => getSessionHistory(id, signal)),
    interactions: new SessionResource(async (signal) => {
      const vetoes = await listVetoes(id, signal);
      return { vetoes };
    }),
    execution: new SessionResource((signal) =>
      apiRequest<{ agentId: string; busy: boolean }[]>(`/api/sessions/${encodeURIComponent(id)}/execution`, {
        signal,
      }),
    ),
  };
  sessions.set(id, resources);
  return resources;
}

export function invalidateSessionResources(id: string, keys: SessionResourceName[]): void {
  const resources = sessionResources(id);
  keys.forEach((key) => resources[key].invalidate());
}

export function recoverSessionResources(): void {
  sessions.forEach((resources) => Object.values(resources).forEach((resource) => resource.invalidate()));
}

export function isSessionResourceName(value: unknown): value is SessionResourceName {
  return (
    typeof value === 'string' && ['records', 'agents', 'history', 'interactions', 'execution'].includes(value)
  );
}
