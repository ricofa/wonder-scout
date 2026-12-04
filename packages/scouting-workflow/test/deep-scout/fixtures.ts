import type { AssistantContentPart, CompletionRequest, ModelCallOptions } from '@anvia/core';
import type { SearchConnection, DeepScoutInput, SearchHit, WebSearchClient } from '../../src/deep-scout/index.js';
import { createCreditGuard } from '../../src/deep-scout/index.js';
import type { ScriptStep } from '../scripted-model.js';

export const SUBJECT_NAME = 'Marco Ferreira';
export const SUBJECT_TEAM = 'Lisbon Harbour FC';

export function input(overrides: Partial<DeepScoutInput['player']> = {}): DeepScoutInput {
  return {
    runId: '11111111-1111-4111-8111-111111111111',
    player: {
      playerId: '22222222-2222-4222-8222-222222222222',
      isSynthetic: true,
      displayName: SUBJECT_NAME,
      teamName: SUBJECT_TEAM,
      position: 'MID',
      season: '2025-26',
      ...overrides,
    },
  };
}

export function hit(overrides: Partial<SearchHit> & { url: string }): SearchHit {
  return {
    title: `${SUBJECT_NAME} profile`,
    content: `${SUBJECT_NAME} plays for ${SUBJECT_TEAM} as a central midfielder who links play between the lines.`,
    publishedDate: null,
    ...overrides,
  };
}

/** Test double for the search provider. Records every query so tests can assert the exact call count and text. */
export class FixtureSearch implements WebSearchClient {
  readonly queries: string[] = [];
  constructor(private readonly respond: (query: string, index: number) => SearchHit[] | Error) {}

  async search(query: string): Promise<SearchHit[]> {
    const index = this.queries.length;
    this.queries.push(query);
    const outcome = this.respond(query, index);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }
}

export function connectorFor(search: WebSearchClient & { queries?: string[] }) {
  const state = { closed: 0, opened: 0 };
  const connect = async (): Promise<SearchConnection> => {
    state.opened += 1;
    return {
      search: (query, signal) => search.search(query, signal),
      close: async () => {
        state.closed += 1;
      },
    };
  };
  return { connect, state };
}

export function creditGuard(dailyLimit = 100, now: () => Date = () => new Date('2026-12-04T10:00:00Z')) {
  return createCreditGuard({ dailyLimit, now });
}

/** A scripted model step that returns the given text as the answer. */
export function answerWith(text: string): ScriptStep {
  return () => [{ type: 'text', text } satisfies AssistantContentPart];
}

export function answerJson(value: unknown): ScriptStep {
  return answerWith(JSON.stringify(value));
}

/** Captures what the Agent sent, so tests can check the prompt and that no tools were offered. */
export function captureRequest(sink: { request?: CompletionRequest; options?: ModelCallOptions | undefined }, next: ScriptStep): ScriptStep {
  return (request, options) => {
    sink.request = request;
    sink.options = options;
    return next(request, options);
  };
}
