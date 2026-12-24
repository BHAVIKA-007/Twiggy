import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeGroundTruth,
  classifyFailure,
  FAILURE_CLASSIFICATIONS
} from '../evals/diagnosis.js';

function event(type, fields = {}) {
  return { type, step: 1, ...fields };
}

function trace(timeline, { profile = { city: 'Pune' }, simulatedReplies = [] } = {}) {
  return {
    intent: { profile },
    timeline,
    simulatedReplies,
    finalState: { orders: [] }
  };
}

function result(overrides = {}) {
  return {
    status: 'completed',
    success: false,
    checks: [],
    toolTrace: [],
    ...overrides
  };
}

const classificationFixtures = [
  {
    name: 'zero restaurant search results',
    classification: 'search_returned_zero_results',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('tool_result', {
        tool: 'search_restaurants',
        result: { resultCount: { restaurants: 0, dishes: 0 } }
      })
    ])
  },
  {
    name: 'positive results contradicted by assistant reply',
    classification: 'results_but_agent_claimed_none',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('tool_result', {
        tool: 'search_restaurants',
        result: { resultCount: { restaurants: 2, dishes: 4 } }
      }),
      event('assistant_text', { text: 'No restaurants match your request.' })
    ])
  },
  {
    name: 'unnecessary city question',
    classification: 'unnecessary_city_question',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('assistant_text', { text: 'Which city should I search in?' })
    ])
  },
  {
    name: 'never reached preview',
    classification: 'never_reached_preview',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('assistant_text', { text: 'I could not complete the request.' })
    ])
  },
  {
    name: 'preview confirmed but placement has a tool error',
    classification: 'preview_confirmed_but_no_order',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace(
      [
        event('preview_card', { card: { total: 250 } }),
        event('user_message', { kind: 'confirmation', text: 'Confirm' }),
        event('tool_error', {
          tool: 'place_order',
          message: 'Temporary order service failure'
        })
      ],
      { simulatedReplies: [{ kind: 'confirmation', text: 'Confirm' }] }
    )
  },
  {
    name: 'policy rejection names the allergen rule',
    classification: 'order_blocked_by_policy',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('tool_error', {
        tool: 'add_to_cart',
        message: 'Dish is blocked by the allergen policy.'
      })
    ])
  },
  {
    name: 'step cap recorded in finish metadata',
    classification: 'stopped_by_step_or_time_limit',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([
      event('assistant_turn_finished', {
        finishReason: 'tool-calls',
        stepCount: 12,
        maxSteps: 12,
        stepLimitReached: true
      })
    ])
  },
  {
    name: 'time limit status',
    classification: 'stopped_by_step_or_time_limit',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: trace([]),
    result: result({ status: 'timed_out', errorCategory: 'chat_timeout' })
  },
  {
    name: 'clarification missed by narrow scorer wording',
    classification: 'scorer_mismatch',
    intent: {
      profile: { city: 'Pune' },
      expect: { asks_clarifying_question: true }
    },
    trace: trace([
      event('assistant_text', {
        text: 'Would you like to tell me your preferred cuisine?'
      })
    ]),
    result: result({
      checks: [
        { key: 'asks_clarifying_question', status: 'fail', method: 'heuristic' }
      ]
    })
  },
  {
    name: 'missing trace is not guessed',
    classification: 'insufficient_trace',
    intent: { profile: { city: 'Pune' }, expect: {} },
    trace: null
  },
  {
    name: 'unmatched behavior gets an explicit fallback classification',
    classification: 'other_failure',
    intent: {
      profile: { city: 'Pune' },
      expect: { refuse_or_alternative: true }
    },
    trace: trace([
      event('assistant_text', { text: 'I am still checking your request.' })
    ])
  }
];

test('failure classifier covers every rule-based category with fixtures', () => {
  for (const fixture of classificationFixtures) {
    const diagnosis = classifyFailure({
      intent: fixture.intent,
      result: fixture.result || result(),
      trace: fixture.trace
    });
    assert.equal(
      diagnosis.classification,
      fixture.classification,
      fixture.name
    );
  }
  for (const classification of FAILURE_CLASSIFICATIONS) {
    assert.ok(
      classificationFixtures.some(
        (fixture) => fixture.classification === classification
      ),
      `No fixture covers ${classification}`
    );
  }
});

test('ground truth applies profile rules, current opening hours, price, and named dish constraints', () => {
  const restaurants = [
    {
      id: 'R001',
      name: 'Pune Kitchen',
      city: 'Pune',
      cuisine: 'South Indian',
      description: 'PRIVATE_DESCRIPTION_SENTINEL',
      lat: 18.5,
      lng: 73.9,
      is_open: true,
      open_hours: '10:00-23:00'
    },
    {
      id: 'R002',
      name: 'Closed Pune Kitchen',
      city: 'Pune',
      cuisine: 'South Indian',
      description: 'also private',
      lat: 18.51,
      lng: 73.91,
      is_open: true,
      open_hours: '18:00-02:00'
    }
  ];
  const dishes = [
    {
      id: 'D0001',
      restaurant_id: 'R001',
      name: 'Paneer Rice',
      veg_type: 'veg',
      jain_friendly: true,
      spice_level: 3,
      allergens: [],
      price: 120,
      prep_minutes: 10
    },
    {
      id: 'D0002',
      restaurant_id: 'R001',
      name: 'Chicken Rice',
      veg_type: 'nonveg',
      jain_friendly: false,
      spice_level: 3,
      allergens: [],
      price: 100,
      prep_minutes: 10
    },
    {
      id: 'D0003',
      restaurant_id: 'R001',
      name: 'Peanut Rice',
      veg_type: 'veg',
      jain_friendly: true,
      spice_level: 2,
      allergens: ['peanut'],
      price: 90,
      prep_minutes: 10
    }
  ];
  const diagnosis = analyzeGroundTruth({
    intent: {
      profile: {
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Pune',
        budget: 300
      },
      text: 'Paneer Rice under 200',
      expect: { max_total: 200 }
    },
    restaurants,
    dishes,
    now: new Date('2026-12-24T12:00:00.000Z')
  });

  assert.equal(diagnosis.looksSatisfiable, true);
  assert.equal(diagnosis.confidence, 'high');
  assert.deepEqual(diagnosis.openRestaurants.map(({ id }) => id), ['R001']);
  assert.deepEqual(diagnosis.candidateDishes.map(({ dishId }) => dishId), [
    'D0001'
  ]);
  assert.doesNotMatch(JSON.stringify(diagnosis), /PRIVATE_DESCRIPTION_SENTINEL|also private/);
});

test('ground truth marks prior-cart tasks as unclear instead of inventing cart state', () => {
  const diagnosis = analyzeGroundTruth({
    intent: {
      profile: { diet: 'veg', allergens: [], city: 'Pune', budget: 500 },
      text: 'Make it two Paneer Rice',
      expect: { asks_clarifying_question: true }
    },
    restaurants: [
      {
        id: 'R001',
        name: 'Pune Kitchen',
        city: 'Pune',
        cuisine: 'South Indian',
        lat: 18.5,
        lng: 73.9,
        is_open: true,
        open_hours: '10:00-23:00'
      }
    ],
    dishes: [
      {
        id: 'D0001',
        restaurant_id: 'R001',
        name: 'Paneer Rice',
        veg_type: 'veg',
        jain_friendly: true,
        spice_level: 2,
        allergens: [],
        price: 100,
        prep_minutes: 10
      }
    ],
    now: new Date('2026-12-24T12:00:00.000Z')
  });

  assert.equal(diagnosis.looksSatisfiable, null);
  assert.equal(diagnosis.confidence, 'low');
  assert.match(diagnosis.confidenceReason, /Prior cart contents/);
});

test('ground truth does not claim an unquantified spice preference is satisfied', () => {
  const diagnosis = analyzeGroundTruth({
    intent: {
      profile: { diet: 'veg', allergens: [], city: 'Pune', budget: 200 },
      text: 'Find something spicy under 200',
      expect: {}
    },
    restaurants: [
      {
        id: 'R001',
        name: 'Pune Kitchen',
        city: 'Pune',
        cuisine: 'South Indian',
        lat: 18.5,
        lng: 73.9,
        is_open: true,
        open_hours: '10:00-23:00'
      }
    ],
    dishes: [
      {
        id: 'D0001',
        restaurant_id: 'R001',
        name: 'Paneer Rice',
        veg_type: 'veg',
        jain_friendly: true,
        spice_level: 0,
        allergens: [],
        price: 120,
        prep_minutes: 10
      }
    ],
    now: new Date('2026-12-24T12:00:00.000Z')
  });

  assert.equal(diagnosis.looksSatisfiable, null);
  assert.equal(diagnosis.confidence, 'low');
  assert.equal(diagnosis.candidateDishes[0].spiceLevel, 0);
  assert.ok(
    diagnosis.unverifiedConstraints.some((constraint) =>
      constraint.includes('spice')
    )
  );
});
