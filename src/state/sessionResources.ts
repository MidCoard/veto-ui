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
  sessions.forEach(resources => Object.values(resources).forEach(resource => resource.dispose()));
  sessions.clear();
  scope = '';
}

export function sessionResources(name: string, id = name): SessionResources {
  const identity = JSON.stringify([getBackendAddress(), getToken()]);
  if (scope !== identity) { resetSessionResources(); scope = identity; }
  const key = JSON.stringify([id, name]);
  const existing = sessions.get(key);
  if (existing) return existing;
  // Retain a bounded set of inactive sessions for fast view/session switching.
  if (sessions.size >= 32) {
    for (const [candidate, resources] of sessions) {
      if (!Object.values(resources).some(resource => resource.observed)) {
        Object.values(resources).forEach(resource => resource.dispose());
        sessions.delete(candidate);
        break;
      }
    }
  }
  const resources = {
    records: new SessionResource(signal => getSessionRecords(name, signal)),
    agents: new SessionResource(signal => listSessionAgents(name, signal)),
    history: new SessionResource(signal => getSessionHistory(name, signal)),
    interactions: new SessionResource(async signal => {
      const vetoes = await listVetoes(name, signal);
      return { vetoes };
    }),
    execution: new SessionResource(signal => apiRequest<{ agentId: string; busy: boolean }[]>(`/api/sessions/${encodeURIComponent(name)}/execution`, { signal })),
  };
  sessions.set(key, resources);
  return resources;
}

export function invalidateSessionResources(name: string, id: string, keys: SessionResourceName[]): void {
  const resources = sessionResources(name, id);
  keys.forEach(key => resources[key].invalidate());
}

export function recoverSessionResources(): void {
  sessions.forEach(resources => Object.values(resources).forEach(resource => resource.invalidate()));
}

export function isSessionResourceName(value: unknown): value is SessionResourceName {
  return typeof value === 'string' && ['records', 'agents', 'history', 'interactions', 'execution'].includes(value);
}
