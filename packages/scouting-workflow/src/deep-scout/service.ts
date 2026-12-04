import type { CompletionModel } from '@anvia/core';
import type { DeepScoutObservation, DeepScoutResult, DeepScoutSource } from '@wonderscout/shared';
import { runAgentWithLimits } from '../runtime.js';
import { setActiveAttributes, traced, type WorkflowTelemetry } from '../telemetry.js';
import { buildDeepScoutPrompt, createDeepScoutAgent, type DeepScoutDraft } from './agent.js';
import type { CreditGuard } from './budget.js';
import { eligibilityRefusal, refusedResult } from './gates.js';
import { identityOf } from './identity.js';
import { cleanTerm, buildSearchPlan, SEARCHES_PER_REQUEST } from './queries.js';
import type { SearchHit, WebSearchClient } from './search.js';
import {
  canonicalUrl,
  cleanText,
  isCitableUrl,
  looksLikeInstruction,
  MAX_SNIPPET_LENGTH,
  MAX_TITLE_LENGTH,
} from './untrusted.js';
import { validateObservations, type CitableSource } from './validate.js';

export const MAX_SOURCES = 8;
export const DEFAULT_DEEP_SCOUT_TIMEOUT_MS = 30_000;

export type SearchConnection = WebSearchClient & { close(): Promise<void> };
/** Opens one search connection per request and always closes it. Injected so tests and hosts choose the provider. */
export type SearchConnector = () => Promise<SearchConnection>;

export type DeepScoutInput = {
  runId: string;
  player: {
    playerId: string;
    /** True when the run's snapshot is a registered synthetic fixture. Resolved by the caller from the database. */
    isSynthetic: boolean;
    displayName: string | null;
    teamName: string | null;
    position: string | null;
    season: string | null;
  };
};

export type DeepScoutDeps = {
  model: CompletionModel;
  connectSearch: SearchConnector;
  creditGuard: CreditGuard;
  timeoutMs?: number;
  telemetry?: WorkflowTelemetry;
  /** Test-only. Production leaves this false, so synthetic players are refused. */
  allowSyntheticForVerification?: boolean;
  /** Code-level gate. Stays false until the owner records a sufficient Gate B decision. */
  gateBApproved?: boolean;
  now?: () => Date;
};

export interface DeepScout {
  run(input: DeepScoutInput, options?: { signal?: AbortSignal }): Promise<DeepScoutResult>;
}

const FIXED_LIMITATIONS = {
  identity: "Identity was matched on the player's name and team only; no date of birth or other identifier was verified.",
  provenance:
    'Web text is third-party and unverified. It is not statistics and does not change the tactical fit score, the ranking or the run evidence.',
} as const;

function result(
  status: DeepScoutResult['status'],
  generatedAt: Date,
  parts: {
    observations?: DeepScoutObservation[];
    sources?: DeepScoutSource[];
    limitations: string[];
    searchCalls: number;
  },
): DeepScoutResult {
  return {
    status,
    refusalReason: null,
    observations: parts.observations ?? [],
    sources: parts.sources ?? [],
    limitations: parts.limitations,
    searchCalls: parts.searchCalls,
    generatedAt: generatedAt.toISOString(),
  };
}

export function createDeepScout(deps: DeepScoutDeps): DeepScout {
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_DEEP_SCOUT_TIMEOUT_MS;

  async function execute(input: DeepScoutInput, callerSignal: AbortSignal | undefined): Promise<DeepScoutResult> {
    const generatedAt = now();
    const { player } = input;

    const refusal = eligibilityRefusal(
      { isSynthetic: player.isSynthetic },
      {
        allowSyntheticForVerification: deps.allowSyntheticForVerification ?? false,
        gateBApproved: deps.gateBApproved ?? false,
      },
    );
    if (refusal !== undefined) return refusedResult(refusal, generatedAt);

    const name = player.displayName === null ? '' : cleanTerm(player.displayName);
    if (name.length === 0) {
      return result('insufficient_evidence', generatedAt, {
        limitations: ['the candidate has no name that can be searched'],
        searchCalls: 0,
      });
    }
    const subject = { displayName: name, teamName: player.teamName, season: player.season };
    const plan = buildSearchPlan(subject);
    if (plan.length !== SEARCHES_PER_REQUEST) throw new Error('search plan must hold exactly three queries');

    let connection: SearchConnection;
    try {
      connection = await deps.connectSearch();
    } catch {
      return result('unavailable', generatedAt, {
        limitations: ['the web search provider could not be reached; no searches were made'],
        searchCalls: 0,
      });
    }

    try {
      if (!deps.creditGuard.reserve(plan.length)) return refusedResult('credit_limit', generatedAt);

      const signal = AbortSignal.any([
        AbortSignal.timeout(timeoutMs),
        ...(callerSignal === undefined ? [] : [callerSignal]),
      ]);
      const hits: SearchHit[] = [];
      let searchCalls = 0;
      let failures = 0;
      for (const query of plan) {
        if (signal.aborted) break;
        searchCalls += 1;
        try {
          hits.push(...(await connection.search(query, signal)));
        } catch {
          // Fixed wording only: the provider's error text is never shown or logged.
          failures += 1;
        }
      }
      const notRun = plan.length - searchCalls;
      const limitations: string[] = [FIXED_LIMITATIONS.identity, FIXED_LIMITATIONS.provenance];
      const missed = failures + notRun;
      if (missed > 0) limitations.push(`${missed} of ${plan.length} search calls did not return results; the evidence is partial.`);
      if (failures === plan.length) {
        return result('unavailable', generatedAt, { limitations, searchCalls });
      }

      const seen = new Set<string>();
      const dropped = { notHttps: 0, duplicate: 0, instruction: 0, unconfirmed: 0 };
      const candidates: Array<{ title: string; url: string; content: string; publishedDate: string | null }> = [];
      for (const hit of hits) {
        if (!isCitableUrl(hit.url)) {
          dropped.notHttps += 1;
          continue;
        }
        const url = canonicalUrl(hit.url);
        if (seen.has(url)) {
          dropped.duplicate += 1;
          continue;
        }
        seen.add(url);
        const content = cleanText(hit.content, MAX_SNIPPET_LENGTH);
        const title = cleanText(hit.title, MAX_TITLE_LENGTH) || new URL(url).hostname;
        if (looksLikeInstruction(`${title} ${content}`)) {
          dropped.instruction += 1;
          continue;
        }
        if (identityOf({ title, content }, subject) !== 'confirmed') {
          dropped.unconfirmed += 1;
          continue;
        }
        candidates.push({ title, url, content, publishedDate: hit.publishedDate });
      }
      const droppedText = [
        dropped.unconfirmed > 0 ? `${dropped.unconfirmed} results did not match the player's name and team` : '',
        dropped.instruction > 0 ? `${dropped.instruction} results were withheld as instruction-like text` : '',
        dropped.notHttps > 0 ? `${dropped.notHttps} results were not HTTPS` : '',
        dropped.duplicate > 0 ? `${dropped.duplicate} duplicate results were merged` : '',
      ].filter((s) => s.length > 0);
      if (droppedText.length > 0) limitations.push(`${droppedText.join('; ')}.`);

      const accepted = candidates.slice(0, MAX_SOURCES).map((c, i) => ({ id: `S${i + 1}`, ...c }));
      if (candidates.length > MAX_SOURCES) {
        limitations.push(`${candidates.length - MAX_SOURCES} further matching sources were not used.`);
      }
      if (accepted.length === 0) {
        return result('insufficient_evidence', generatedAt, {
          limitations: [...limitations, 'no search result could be matched to this player'],
          searchCalls,
        });
      }

      const agent = createDeepScoutAgent(deps.model);
      const prompt = buildDeepScoutPrompt(
        { displayName: name, teamName: player.teamName, position: player.position, season: player.season },
        accepted,
      );
      let draft: DeepScoutDraft | undefined;
      try {
        const run = await runAgentWithLimits(
          agent,
          { prompt },
          { timeoutMs, ...(callerSignal === undefined ? {} : { abortSignal: callerSignal }) },
        );
        const outcome = run.outcome as { type: string; output?: DeepScoutDraft };
        draft = outcome.type === 'response' ? outcome.output : undefined;
      } catch {
        draft = undefined;
      }
      if (draft === undefined) {
        return result('failed', generatedAt, {
          limitations: [...limitations, 'the analysis step did not return a usable answer'],
          searchCalls,
        });
      }

      const sourcesForCheck: CitableSource[] = accepted.map((s) => ({ id: s.id, title: s.title, content: s.content }));
      const { kept, rejected } = validateObservations(draft.observations, sourcesForCheck);
      if (rejected.length > 0) {
        limitations.push(`${rejected.length} generated observation(s) were removed because they did not match their cited sources.`);
      }
      if (draft.verdict !== 'observations' || kept.length === 0) {
        return result('insufficient_evidence', generatedAt, {
          limitations: [...limitations, 'the sources did not clearly describe this player'],
          searchCalls,
        });
      }
      const cited = new Set(kept.flatMap((o) => o.sourceIds));
      const sources: DeepScoutSource[] = accepted
        .filter((s) => cited.has(s.id))
        .map((s) => ({ id: s.id, title: s.title, url: s.url, publishedDate: s.publishedDate }));
      return result('completed', generatedAt, { observations: kept, sources, limitations, searchCalls });
    } finally {
      await connection.close().catch(() => undefined);
    }
  }

  return {
    run(input, options) {
      return traced({ telemetry: deps.telemetry }, 'deep_scout.run', { 'wonderscout.run_id': input.runId }, async () => {
        let outcome: DeepScoutResult;
        try {
          outcome = await execute(input, options?.signal);
        } catch {
          // Graceful failure: the scouting run is unaffected and the caller gets fixed wording, never an error trace.
          outcome = result('failed', now(), {
            limitations: [FIXED_LIMITATIONS.identity, 'web research failed unexpectedly; no result is available'],
            searchCalls: 0,
          });
        }
        setActiveAttributes({
          'deep_scout.status': outcome.status,
          'deep_scout.search_calls': outcome.searchCalls,
          'deep_scout.sources': outcome.sources.length,
          'deep_scout.observations': outcome.observations.length,
        });
        return outcome;
      });
    },
  };
}
