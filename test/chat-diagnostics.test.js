import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFallbackReply } from '../src/services/chat-diagnostics.js';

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
