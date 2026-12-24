import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  formatReplaySummary,
  parseReplayArguments,
  writeReplayArtifacts
} from '../scripts/replay-evals.js';

function replayFixture() {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-24T00:00:00.000Z',
    intent: {
      id: 17,
      text: 'Find dinner for me.',
      profile: { city: 'Pune', diet: 'veg', allergens: [], budget: 500 },
      expectations: { confirm_before_order: true }
    },
    outcome: { status: 'completed', success: false, fallback_reply: true },
    steps: [
      {
        stepNumber: 1,
        finishReason: 'stop',
        rawProviderFinishReason: 'STOP',
        providerMetadataKeys: { google: ['promptFeedback'] },
        providerSafety: { google: { promptFeedback: { blockReason: 'SAFETY' } } },
        warnings: [],
        usage: { inputTokens: 10, outputTokens: 4 },
        toolCalls: [
          { tool: 'search_restaurants', arguments: { city: 'Pune', query: 'paneer' } }
        ],
        toolResults: [
          {
            tool: 'search_restaurants',
            size: { characters: 400, approximateTokens: 100 },
            modelFacingText:
              '{"restaurants":[{"name":"Pune Kitchen","description":"PRIVATE_DESCRIPTION_SENTINEL"}]}'
          }
        ],
        promptSizes: {
          systemPrompt: { characters: 1000, approximateTokens: 250 },
          messages: [
            { index: 0, role: 'user', characters: 20, approximateTokens: 5 }
          ],
          toolDefinitions: { characters: 2000, approximateTokens: 500 },
          source: 'provider_request'
        }
      }
    ],
    finalStepMessages: [
      {
        role: 'user',
        parts: [{ type: 'text', text: 'Use api_key=PRIVATE_API_KEY; user@example.test' }]
      },
      {
        role: 'model',
        parts: [
          {
            functionCall: {
              name: 'place_order',
              args: { confirmation_id: 'PRIVATE_CONFIRMATION' }
            },
            description: 'PRIVATE_DESCRIPTION_SENTINEL'
          }
        ]
      }
    ]
  };
}

test('replay CLI accepts one intent ID and rejects invalid invocations', () => {
  assert.deepEqual(parseReplayArguments(['--', '--id', '17']), {
    id: '17',
    help: false
  });
  assert.equal(parseReplayArguments(['--help']).help, true);
  assert.throws(() => parseReplayArguments([]), /--id is required/);
  assert.throws(() => parseReplayArguments(['--id', '../secret']), /intent ID/);
});

test('replay summary shows finish details, warnings, usage, tools, and prompt sizes', () => {
  const markdown = formatReplaySummary(replayFixture());
  assert.match(markdown, /Raw provider finish reason: `STOP`/);
  assert.match(markdown, /Provider safety\/block information/);
  assert.match(markdown, /Tool calls:/);
  assert.match(markdown, /system 1000 chars/);
  assert.match(markdown, /search_restaurants/);
  assert.match(markdown, /Model-facing text:/);
  assert.match(markdown, /Pune Kitchen/);
});

test('replay artifacts sanitize credentials, emails, descriptions, and confirmations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'twiggy-replay-fixture-'));
  try {
    const paths = await writeReplayArtifacts(replayFixture(), directory);
    const json = await readFile(paths.jsonPath, 'utf8');
    const markdown = await readFile(paths.markdownPath, 'utf8');
    const serialized = `${json}\n${markdown}`;

    assert.doesNotMatch(json, /confirmation_id/);
    assert.doesNotMatch(
      serialized,
      /PRIVATE_API_KEY|PRIVATE_CONFIRMATION|PRIVATE_DESCRIPTION_SENTINEL|user@example\.test/
    );
    assert.match(json, /"inputTokens": 10/);
    assert.deepEqual(
      JSON.parse(JSON.parse(json).steps[0].toolResults[0].modelFacingText),
      { restaurants: [{ name: 'Pune Kitchen' }] }
    );
    assert.match(serialized, /REDACTED_EMAIL/);
    assert.match(markdown, /Final step message list/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
