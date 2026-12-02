import { MaxTurnsError } from '@anvia/core';
import { describe, expect, it } from 'vitest';
import { createScoutingWorkflowAgent } from '@wonderscout/scouting-workflow';
import { PRODUCTION_MAX_TURNS } from '../src/runner.js';
import { ScriptedModel, type ScriptStep } from './scripted-model.js';

/**
 * Turn-limit regression. The production runner passes PRODUCTION_MAX_TURNS to the workflow Agent. This test builds that
 * same Agent and checks two things: the configured value is the approved one, and the Agent really stops at it.
 *
 * The model asks for a tool that is never registered, so every turn is a model round-trip and no tool is executed. The
 * tool-call budget is a separate limit with its own test (packages/scouting-workflow/test/workflow.test.ts), so it is
 * deliberately not attached here: the turn limit is the only thing that can stop this run.
 */
describe('production turn limit', () => {
  it('is the approved value of 20 turns, matching the Agent default', () => {
    expect(PRODUCTION_MAX_TURNS).toBe(20);
  });

  it('stops the Agent with MaxTurnsError after the configured number of turns, not earlier or later', async () => {
    const unregisteredToolCall: ScriptStep = () => [
      { type: 'tool-call', toolCallId: 'turn-limit-call', toolName: 'unregistered_tool', input: {} },
    ];
    const model = new ScriptedModel('scripted-turn-limit', [unregisteredToolCall]);
    const agent = createScoutingWorkflowAgent(model, { maxTurns: PRODUCTION_MAX_TURNS });

    const error = await agent.generate({ prompt: 'turn limit check' }).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(MaxTurnsError);
    expect((error as MaxTurnsError).maxTurns).toBe(PRODUCTION_MAX_TURNS);
    // Each completion is one turn. The loop allows turns 1..maxTurns and then raises, so the model is asked
    // exactly maxTurns + 1 times in total before the error is raised.
    expect(model.calls).toBe(PRODUCTION_MAX_TURNS + 1);
  }, 60_000);
});
