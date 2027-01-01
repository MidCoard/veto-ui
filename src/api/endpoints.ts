/** Typed endpoint functions for the configured veto-core REST API. */

import { apiRequest } from './client';
import type {
  AgentPatternEntity,
  AuthStatus,
  CreateSessionRequest,
  FsBrowseResponse,
  HistoryTurn,
  LoginRequest,
  LoginResponse,
  SessionAgent,
  ModelTier,
  ModelTierProfile,
  PendingVeto,
  SessionRecordsView,
  SessionEntity,
  SystemInfo,
  TierBinding,
  VaultNote,
} from './types';

// ---- Auth ----

export function login(request: LoginRequest): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/api/auth/login', { method: 'POST', body: request });
}

export function setup(request: LoginRequest): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/api/auth/setup', { method: 'POST', body: request });
}

export function logout(): Promise<{ status: string; message: string; username: string }> {
  return apiRequest('/api/auth/logout', { method: 'POST' });
}

export function getAuthStatus(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/status');
}

export function createUser(
  username: string,
  password: string,
  role: 'ADMIN' | 'USER' = 'USER',
): Promise<{ status: string; message?: string }> {
  return apiRequest('/api/auth/users', { method: 'POST', body: { username, password, role } });
}

// ---- Sessions ----

export function listSessionAgents(sessionId: string, signal?: AbortSignal): Promise<SessionAgent[]> {
  return apiRequest(`/api/sessions/${encodeURIComponent(sessionId)}/agents`, { signal });
}

export function listSessions(): Promise<SessionEntity[]> {
  return apiRequest<SessionEntity[]>('/api/sessions');
}

export function createSession(request: CreateSessionRequest): Promise<SessionEntity> {
  return apiRequest<SessionEntity>('/api/sessions', { method: 'POST', body: request });
}

export function deleteSession(sessionId: string): Promise<void> {
  return apiRequest<void>(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

/** Persisted turns for a session — used to rebuild the ledger on selection. */
export function getSessionHistory(sessionId: string, signal?: AbortSignal): Promise<HistoryTurn[]> {
  return apiRequest<HistoryTurn[]>(`/api/sessions/${encodeURIComponent(sessionId)}/history`, { signal });
}

/** Complete append-only trace with projection state for records superseded by rewind. */
export function getSessionRecords(sessionId: string, signal?: AbortSignal): Promise<SessionRecordsView> {
  return apiRequest<SessionRecordsView>(`/api/sessions/${encodeURIComponent(sessionId)}/records`, { signal });
}

// ---- System ----

/** Server OS info — path syntax follows the SERVER's OS, not the browser's. */
export function getSystemInfo(): Promise<SystemInfo> {
  return apiRequest<SystemInfo>('/api/system/info');
}

// ---- HITL vetoes ----

/** Tool calls currently parked awaiting a human decision for this session. */
export function listVetoes(sessionId: string, signal?: AbortSignal): Promise<PendingVeto[]> {
  return apiRequest<PendingVeto[]>(`/api/sessions/${encodeURIComponent(sessionId)}/vetoes`, { signal });
}

// ---- Model tier profiles (/api/modeltiers) ----

export function listModelTierProfiles(): Promise<ModelTierProfile[]> {
  return apiRequest<ModelTierProfile[]>('/api/modeltiers');
}

/** 201 profile view; 409 on duplicate name. */
export function createModelTierProfile(name: string): Promise<ModelTierProfile> {
  return apiRequest<ModelTierProfile>('/api/modeltiers', { method: 'POST', body: { name } });
}

/** 204; 404 if missing. */
export function activateModelTierProfile(name: string): Promise<void> {
  return apiRequest<void>(`/api/modeltiers/${encodeURIComponent(name)}/activate`, {
    method: 'POST',
  });
}

/** 204; 404 if missing. */
export function deleteModelTierProfile(name: string): Promise<void> {
  return apiRequest<void>(`/api/modeltiers/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

/** Only rows that exist come back — merge onto the four tiers client-side. */
export function getTierBindings(profile: string): Promise<TierBinding[]> {
  return apiRequest<TierBinding[]>(`/api/modeltiers/${encodeURIComponent(profile)}/bindings`);
}

/**
 * Partial update: only the keys present in `fields` are touched. Values are
 * wire strings ("0.7", "8192"); empty string clears baseUrl. 400 carries a
 * "field: reason" message.
 */
export function putTierBinding(profile: string, tier: ModelTier, fields: Record<string, string>): Promise<void> {
  return apiRequest<void>(`/api/modeltiers/${encodeURIComponent(profile)}/bindings/${encodeURIComponent(tier)}`, {
    method: 'PUT',
    body: fields,
  });
}

// ---- Vault notes (/api/vault/notes) ----

/** Sorted note titles. */
export function listVaultNotes(): Promise<string[]> {
  return apiRequest<string[]>('/api/vault/notes');
}

/** One note, value included (404 keyed body when missing). */
export function getVaultNote(title: string): Promise<VaultNote> {
  return apiRequest<VaultNote>(`/api/vault/notes/${encodeURIComponent(title)}`);
}

/** Create or overwrite a note. 204. */
export function putVaultNote(title: string, value: string): Promise<void> {
  return apiRequest<void>('/api/vault/notes', { method: 'PUT', body: { title, value } });
}

/** 204; 404 if missing. */
export function deleteVaultNote(title: string): Promise<void> {
  return apiRequest<void>(`/api/vault/notes/${encodeURIComponent(title)}`, { method: 'DELETE' });
}

// ---- Patterns ----

export function listPatterns(): Promise<AgentPatternEntity[]> {
  return apiRequest<AgentPatternEntity[]>('/api/patterns');
}

export function createPattern(name: string, tier: ModelTier): Promise<AgentPatternEntity> {
  return apiRequest<AgentPatternEntity>('/api/patterns', { method: 'POST', body: { name, tier } });
}

export function deletePattern(name: string): Promise<void> {
  return apiRequest<void>(`/api/patterns/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

// ---- Filesystem browser ----

/** Omit `path` for the available locations; use server-returned paths for navigation. */
export function browseFs(path?: string): Promise<FsBrowseResponse> {
  const query = path !== undefined && path !== '' ? `?path=${encodeURIComponent(path)}` : '';
  return apiRequest<FsBrowseResponse>(`/api/fs/browse${query}`);
}

/** Creates one new directory under an existing parent; never replaces existing entries. */
export function createFsDirectory(parent: string, name: string): Promise<{ path: string; expandable: boolean }> {
  return apiRequest('/api/fs/directories', { method: 'POST', body: { parent, name } });
}

export interface SessionOptions {
  workspaceRequired: boolean;
  workspaceRead: boolean;
  workspaceWrite: boolean;
  processExecution: boolean;
  plugins: { id: string; name: string | null; toolCount: number }[];
}

export function getSessionOptions(signal?: AbortSignal) {
  return apiRequest<SessionOptions>('/api/sessions/options', { signal });
}
