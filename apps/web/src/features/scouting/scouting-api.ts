import { useQuery } from '@tanstack/react-query';
import {
  CandidateViewSchema,
  CatalogResponseSchema,
  DeepScoutResultSchema,
  RunStatusSchema,
  RunSummarySchema,
  PlayerDossierSchema,
  SubmitRunResponseSchema,
  type CandidateView,
  type PlayerDossier,
  type CatalogResponse,
  type DeepScoutResult,
  type RunStatus,
  type RunSummary,
  type ScoutingRequest,
  type SubmitRunResponse,
} from '@wonderscout/shared';
import { z } from 'zod';
import { ApiError, apiRequest } from '../../lib/api';

/** Query keys. Every user-scoped key is cleared on sign-out by the auth flow; catalog data is shared and not user-scoped. */
export const scoutingKeys = {
  catalog: ['scouting', 'catalog'] as const,
  runs: ['scouting', 'runs'] as const,
  run: (runId: string) => ['scouting', 'run', runId] as const,
  candidates: (runId: string) => ['scouting', 'run', runId, 'candidates'] as const,
  dossier: (runId: string, playerId: string) => ['scouting', 'run', runId, 'player', playerId] as const,
};

/** Parses a response against its shared contract. A mismatch is an error, never a silent render of unknown data. */
function parseContract<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(502, 'invalid_response', 'The WonderScout API returned an unexpected response.');
  }
  return parsed.data;
}

export async function fetchCatalog(): Promise<CatalogResponse> {
  const raw = await apiRequest<unknown>('/api/scouting/catalog', { retries: 2 });
  return parseContract(CatalogResponseSchema, raw);
}

export async function fetchRecentRuns(limit = 10): Promise<RunSummary[]> {
  const raw = await apiRequest<unknown>(`/api/scouting/runs?limit=${limit}`, { retries: 1 });
  return parseContract(z.array(RunSummarySchema), raw);
}

export async function fetchRunStatus(runId: string): Promise<RunStatus> {
  const raw = await apiRequest<unknown>(`/api/scouting/runs/${runId}`, { retries: 1 });
  return parseContract(RunStatusSchema, raw);
}

export async function fetchRunCandidates(runId: string): Promise<CandidateView[]> {
  const raw = await apiRequest<unknown>(`/api/scouting/runs/${runId}/candidates`, { retries: 1 });
  return parseContract(z.array(CandidateViewSchema), raw);
}

/** Read-only dossier of one candidate. It never starts an Agent run; the AI text is the stored assessment from the status. */
export async function fetchPlayerDossier(runId: string, playerId: string): Promise<PlayerDossier> {
  const raw = await apiRequest<unknown>(`/api/scouting/runs/${runId}/players/${playerId}`, { retries: 1 });
  return parseContract(PlayerDossierSchema, raw);
}

/**
 * On-demand web research for one candidate. Never automatic: the dossier panel calls it only on an explicit click.
 * It reads the web and returns cited notes; it does not change the stored assessment, fit score or ranking.
 */
export async function requestDeepScout(runId: string, playerId: string): Promise<DeepScoutResult> {
  const raw = await apiRequest<unknown>(`/api/scouting/runs/${runId}/players/${playerId}/deep-scout`, { method: 'POST' });
  return parseContract(DeepScoutResultSchema, raw);
}

/**
 * Creates or replays a run. Only the submit path calls this, and never automatically: retries go through
 * `submitScoutingRun`, which reuses the idempotency key and payload.
 */
export async function postScoutingRun(payload: ScoutingRequest): Promise<SubmitRunResponse> {
  const raw = await apiRequest<unknown>('/api/scouting/runs', { method: 'POST', body: payload });
  return parseContract(SubmitRunResponseSchema, raw);
}

export function useCatalogQuery() {
  return useQuery({ queryKey: scoutingKeys.catalog, queryFn: fetchCatalog, staleTime: 5 * 60_000 });
}

export function useRecentRunsQuery() {
  return useQuery({ queryKey: scoutingKeys.runs, queryFn: () => fetchRecentRuns(10) });
}

export function usePlayerDossierQuery(runId: string, playerId: string) {
  return useQuery({
    queryKey: scoutingKeys.dossier(runId, playerId),
    queryFn: () => fetchPlayerDossier(runId, playerId),
  });
}
