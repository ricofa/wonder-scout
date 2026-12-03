import { useQuery } from '@tanstack/react-query';
import {
  CandidateViewSchema,
  CatalogResponseSchema,
  RunStatusSchema,
  RunSummarySchema,
  SubmitRunResponseSchema,
  type CandidateView,
  type CatalogResponse,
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
