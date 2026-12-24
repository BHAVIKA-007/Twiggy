import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import {
  appendTraceResponse,
  appendTraceUserMessage,
  createIntentTrace,
  setTraceFinalState,
  tracePaths,
  writeIntentTrace
} from '../evals/trace.js';

test('trace writer preserves the ordered diagnosis while removing descriptions and secrets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'twiggy-eval-trace-writer-'));
  const intent = {
    id: 'preview-fixture',
    profile: {
      diet: 'veg',
      allergens: ['peanut', null],
      city: 'Pune',
      budget: 500,
      email: 'profile@example.test'
    },
    text: 'Find safe food for contact user@example.test',
    expect: { confirm_before_order: true }
  };
  const knownSecret = 'fixture-eval-token';
  const trace = createIntentTrace(intent, [knownSecret]);

  try {
    appendTraceUserMessage(trace, intent.text, 'initial', [knownSecret]);
    const discoveredSecrets = appendTraceResponse(
      trace,
      {
        chunks: [
          {
            type: 'tool-input-start',
            toolCallId: 'preview-call',
            toolName: 'preview_order'
          },
          {
            type: 'tool-input-available',
            toolCallId: 'preview-call',
            toolName: 'preview_order',
            input: {
              confirmation_id: 'PRIVATE_CONFIRMATION_ID',
              api_key: 'PRIVATE_API_KEY'
            }
          },
          {
            type: 'tool-output-available',
            toolCallId: 'preview-call',
            toolName: 'preview_order',
            output: {
              structuredContent: {
                confirmationId: 'PRIVATE_CONFIRMATION_ID',
                total: 2501,
                etaMinutes: 30,
                expiresAt: '2026-12-24T12:00:00.000Z',
                destination: {
                  city: 'Pune',
                  lat: 18.5,
                  lng: 73.9
                },
                description: 'PRIVATE_DESCRIPTION_SENTINEL'
              }
            }
          },
          {
            type: 'tool-call',
            toolCallId: 'add-call',
            toolName: 'add_to_cart',
            input: JSON.stringify({
              dish_id: 'D0001',
              quantity: 1,
              exclude_allergens: ['peanut', null, 'egg'],
              token: knownSecret
            })
          },
          {
            type: 'tool-input-start',
            toolCallId: 'search-call',
            toolName: 'search_restaurants'
          },
          {
            type: 'tool-input-available',
            toolCallId: 'search-call',
            toolName: 'search_restaurants',
            input: {
              city: 'Pune',
              query: 'Paneer Rice',
              token: knownSecret
            }
          },
          {
            type: 'tool-output-available',
            toolCallId: 'search-call',
            toolName: 'search_restaurants',
            output: {
              restaurants: [
                {
                  id: 'R001',
                  name: 'Pune Kitchen',
                  description: 'PRIVATE_DESCRIPTION_SENTINEL',
                  dishes: [
                    {
                      id: 'D0001',
                      name: 'Paneer Rice',
                      price: 180,
                      spice_level: 2,
                      eta_minutes: 25,
                      allergens: ['peanut', null, 'sesame'],
                      description: 'PRIVATE_DISH_DESCRIPTION_SENTINEL'
                    }
                  ]
                }
              ]
            }
          },
          { type: 'text-start', id: 'text-1' },
          {
            type: 'text-delta',
            id: 'text-1',
            delta: `Preview is ready. Bearer ${knownSecret.slice(0, 13)}`
          },
          {
            type: 'text-delta',
            id: 'text-1',
            delta: `${knownSecret.slice(13)}; token=PRIVATE_TOKEN; approval_secret=`
          },
          {
            type: 'text-delta',
            id: 'text-1',
            delta: 'PRIVATE_APPROVAL_SECRET; email user@example.test'
          },
          { type: 'text-end', id: 'text-1' },
          {
            type: 'tool-output-error',
            toolCallId: 'menu-call',
            toolName: 'get_menu',
            errorText: `Bearer ${knownSecret}; api_key=PRIVATE_API_KEY`
          },
          {
            type: 'finish',
            finishReason: 'tool-calls',
            messageMetadata: {
              twiggyEval: {
                agentStepCount: 12,
                agentMaxSteps: 12,
                stepLimitReached: true
              }
            }
          }
        ]
      },
      [knownSecret]
    );
    assert.deepEqual(discoveredSecrets, ['PRIVATE_CONFIRMATION_ID']);
    appendTraceResponse(
      trace,
      {
        chunks: [
          { type: 'text-start', id: 'later-text' },
          {
            type: 'text-delta',
            id: 'later-text',
            delta: 'The confirmation value is PRIVATE_CONFIRMATION_ID.'
          },
          { type: 'text-end', id: 'later-text' }
        ]
      },
      [knownSecret, ...discoveredSecrets]
    );
    appendTraceUserMessage(trace, 'Confirm', 'confirmation', [knownSecret]);
    setTraceFinalState(
      trace,
      {
        cart: {
          restaurantId: 'R001',
          items: [{ dishId: 'D0001', quantity: 1 }],
          maxTotal: null,
          excludeAllergens: ['peanut', null]
        },
        orders: []
      },
      [knownSecret]
    );
    trace.checks = [
      {
        key: 'confirm_before_order',
        expected: true,
        actual: false,
        method: 'automatic',
        status: 'fail',
        reason: 'No persisted order.'
      }
    ];
    trace.firstWrongStep = {
      step: 5,
      event: 'tool_result',
      classification: 'never_reached_preview',
      reason: 'The flow did not place the order.'
    };

    const paths = await writeIntentTrace(trace, directory);
    assert.deepEqual(paths, tracePaths(directory, 'preview-fixture'));
    const json = await readFile(paths.jsonPath, 'utf8');
    const markdown = await readFile(paths.markdownPath, 'utf8');
    const serialized = `${json}\n${markdown}`;

    assert.match(json, /"type": "preview_card"/);
    assert.match(json, /"stepLimitReached": true/);
    assert.match(json, /"restaurants": 1/);
    assert.match(json, /"dishes": 1/);
    assert.match(json, /"confirmationId": "\[REDACTED\]"/);
    assert.match(json, /"city": "Pune"/);
    assert.match(json, /"query": "Paneer Rice"/);
    assert.match(json, /"exclude_allergens": \[\s+"peanut",\s+"egg"\s+\]/);
    assert.match(json, /"allergens": \[\s+"peanut",\s+"sesame"\s+\]/);
    assert.match(json, /"allergens": \[\s+"peanut"\s+\]/);
    assert.match(markdown, /First step where the flow went wrong/);
    assert.match(markdown, /Expected/);
    assert.doesNotMatch(
      serialized,
      /PRIVATE_DESCRIPTION_SENTINEL|PRIVATE_DISH_DESCRIPTION_SENTINEL|PRIVATE_API_KEY|PRIVATE_TOKEN|PRIVATE_APPROVAL_SECRET|PRIVATE_CONFIRMATION_ID|fixture-eval-token|user@example\.test|profile@example\.test/
    );
    assert.match(serialized, /REDACTED_EMAIL/);
    assert.match(serialized, /Bearer \[REDACTED\]/);
    const writtenTrace = JSON.parse(json);
    const assertNoNullArrayItems = (value) => {
      if (Array.isArray(value)) {
        assert.ok(value.every((item) => item !== null));
        value.forEach(assertNoNullArrayItems);
      } else if (value && typeof value === 'object') {
        Object.values(value).forEach(assertNoNullArrayItems);
      }
    };
    assertNoNullArrayItems(writtenTrace);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
