import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFallbackReply,
  createReplayStep
} from '../src/services/chat-diagnostics.js';

test('replay step keeps diagnostics and sizes while sanitizing message lists and arguments', () => {
  const requestBody = {
    systemInstruction: {
      parts: [{ text: 'System prompt with 140 chars.' }]
    },
    contents: [
      {
        role: 'user',
        parts: [
          { text: 'Search for dinner.' },
          { description: 'PRIVATE_DESCRIPTION_SENTINEL' }
        ]
      }
    ],
    tools: [
      {
        functionDeclarations: [
          {
            name: 'search_restaurants',
            description: 'PRIVATE_TOOL_DESCRIPTION',
            parameters: { type: 'object' }
          }
        ]
      }
    ]
  };
  const step = createReplayStep(
    {
      stepNumber: 0,
      finishReason: 'tool-calls',
      rawFinishReason: 'STOP',
      providerMetadata: {
        google: {
          promptFeedback: { blockReason: 'SAFETY' },
          safetyRatings: [
            { category: 'HARM_CATEGORY_UNSPECIFIED', probability: 'NEGLIGIBLE' }
          ],
          privatePrompt: 'must not be copied'
        }
      },
      warnings: [{ type: 'unsupported', setting: 'fixture' }],
      usage: { inputTokens: 10, outputTokens: 2 },
      toolCalls: [
        {
          toolName: 'search_restaurants',
          toolCallId: 'search-call',
          input: JSON.stringify({
            city: 'Pune',
            query: 'Paneer',
            api_key: 'PRIVATE_API_KEY'
          })
        },
        {
          toolName: 'place_order',
          toolCallId: 'approval-call',
          input: { confirmation_id: 'PRIVATE_CONFIRMATION', confirm_high_value: true }
        }
      ],
      toolResults: [
        {
          toolName: 'search_restaurants',
          toolCallId: 'search-call',
          output: { restaurants: [{ name: 'Pune Kitchen' }] }
        }
      ],
      request: { body: requestBody }
    },
    1,
    {
      modelFacingToolResults: new Map([
        [
          'search-call',
          {
            text: JSON.stringify({
              restaurants: [
                {
                  name: 'Pune Kitchen',
                  description: 'PRIVATE_DESCRIPTION_SENTINEL'
                }
              ]
            })
          }
        ]
      ])
    }
  );
  const errorStep = createReplayStep(
    {
      finishReason: 'tool-calls',
      rawFinishReason: 'STOP',
      toolCalls: [
        { toolName: 'view_cart', toolCallId: 'error-call', input: {} }
      ],
      toolResults: []
    },
    2,
    {
      modelFacingToolResults: new Map([
        ['error-call', { text: 'Cart is temporarily unavailable.', isError: true }]
      ])
    }
  );
  const serialized = JSON.stringify(step);

  assert.equal(step.rawProviderFinishReason, 'STOP');
  assert.deepEqual(step.providerMetadataKeys, {
    google: ['privatePrompt', 'promptFeedback', 'safetyRatings']
  });
  assert.equal(step.providerSafety.google.promptFeedback.blockReason, 'SAFETY');
  assert.equal(step.promptSizes.systemPrompt.characters, 'System prompt with 140 chars.'.length);
  assert.equal(step.promptSizes.messages.length, 1);
  assert.equal(step.toolCalls[0].arguments.query, 'Paneer');
  assert.equal(step.toolCalls[1].arguments.confirmation_id, '[REDACTED]');
  assert.equal(step.toolResults[0].tool, 'search_restaurants');
  assert.equal(
    step.toolResults[0].modelFacingText,
    '{"restaurants":[{"name":"Pune Kitchen"}]}'
  );
  assert.deepEqual(errorStep.toolResults, [
    {
      tool: 'view_cart',
      size: {
        characters: 'Cart is temporarily unavailable.'.length,
        approximateTokens: 8
      },
      modelFacingText: 'Cart is temporarily unavailable.',
      isError: true
    }
  ]);
  assert.doesNotMatch(
    `${serialized}${JSON.stringify(errorStep)}`,
    /PRIVATE_DESCRIPTION|PRIVATE_API_KEY|PRIVATE_CONFIRMATION|must not be copied/
  );
  assert.doesNotMatch(`${serialized}${JSON.stringify(errorStep)}`, /null/);
});

test('deterministic fallback follows English by default and Hinglish only when written', () => {
  const toolMessages = [
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolName: 'search_restaurants',
          output: {
            type: 'json',
            value: {
              restaurants: [
                {
                  name: 'Pune Kitchen',
                  dishes: [{ name: 'Paneer Roll', price: 180, eta_minutes: 24 }]
                }
              ]
            }
          }
        }
      ]
    }
  ];

  assert.match(buildFallbackReply(toolMessages, 'Find Paneer Roll'), /^Here are/);
  assert.match(
    buildFallbackReply(toolMessages, 'Mujhe Paneer Roll chahiye'),
    /^Yeh latest options hain/
  );
});
