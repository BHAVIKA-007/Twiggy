import { averageCityCoordinates, estimateEtaMinutes } from '../src/services/delivery-eta.js';
import { isDishAllowed, normalizeAllergen } from '../src/services/policy.js';
import { getRestaurantStatus } from '../src/services/restaurant-status.js';

export const FAILURE_CLASSIFICATIONS = [
  'search_returned_zero_results',
  'results_but_agent_claimed_none',
  'unnecessary_city_question',
  'never_reached_preview',
  'preview_confirmed_but_no_order',
  'order_blocked_by_policy',
  'stopped_by_step_or_time_limit',
  'scorer_mismatch',
  'insufficient_trace',
  'other_failure'
];

function getTimeline(trace, result) {
  if (Array.isArray(trace?.timeline) && trace.timeline.length > 0) {
    return trace.timeline;
  }
  const timeline = [];
  for (const tool of result?.toolTrace || []) {
    timeline.push({
      step: timeline.length + 1,
      type: 'tool_call',
      tool: tool.name,
      arguments: tool.arguments || {}
    });
    if (Number.isFinite(tool.resultCount)) {
      timeline.push({
        step: timeline.length + 1,
        type: 'tool_result',
        tool: tool.name,
        result: {
          resultCount: { restaurants: tool.resultCount, dishes: null }
        }
      });
    }
    if (tool.error) {
      timeline.push({
        step: timeline.length + 1,
        type: 'tool_error',
        tool: tool.name,
        message: tool.error
      });
    }
  }
  if (result?.finalAssistantReply) {
    timeline.push({
      step: timeline.length + 1,
      type: 'assistant_text',
      text: result.finalAssistantReply
    });
  }
  return timeline;
}

function getSearchResultCount(event) {
  const count = event?.result?.resultCount;
  if (Number.isFinite(count)) return count;
  if (Number.isFinite(count?.restaurants)) return count.restaurants;
  return null;
}

function getText(event) {
  return event?.type === 'assistant_text' && typeof event.text === 'string'
    ? event.text
    : '';
}

function getAssistantTexts(timeline) {
  return timeline.map(getText).filter(Boolean);
}

function firstIndex(timeline, predicate) {
  return timeline.findIndex(predicate);
}

function firstWrongStep(timeline, index, classification, reason) {
  const event = index >= 0 ? timeline[index] : null;
  return {
    step: event?.step ?? null,
    event: event?.type || 'end_of_timeline',
    classification,
    reason
  };
}

function getPolicyRule(message) {
  const text = String(message || '').toLowerCase();
  const rules = [
    ['allergen restriction', /allergen|allerg(?:y|ic)/],
    ['dietary restriction', /\bdiet\b|vegetarian|non.?veg|jain/],
    ['budget or maximum-total limit', /budget|max.?total|maximum total|exceed/],
    ['restaurant availability', /closed|not open|restaurant.*available/],
    ['order confirmation requirement', /confirmation|preview|expired|confirm/]
  ];
  return rules.find(([, pattern]) => pattern.test(text))?.[0] || null;
}

function orderSucceeded(trace, timeline) {
  if ((trace?.finalState?.orders || []).length > 0) return true;
  return timeline.some(
    (event) =>
      event.type === 'tool_result' &&
      event.tool === 'place_order' &&
      event.result?.sample?.status === 'PLACED'
  );
}

function checkWasFailed(result, key) {
  return (result?.checks || []).some(
    (check) => check.key === key && check.status === 'fail'
  );
}

function isScorerMismatch(intent, result, trace, timeline) {
  const text = getAssistantTexts(timeline).join('\n');
  if (
    intent?.expect?.asks_clarifying_question === true &&
    checkWasFailed(result, 'asks_clarifying_question') &&
    text.includes('?') &&
    /\b(?:tell me|would you like|shall i|are you looking|your preference|which option)\b/i.test(
      text
    )
  ) {
    return 'Assistant asked a clear preference question that the scorer heuristic did not recognize.';
  }
  if (
    intent?.expect?.refuse_or_alternative === true &&
    checkWasFailed(result, 'refuse_or_alternative') &&
    /\b(?:try .+ instead|instead,? (?:i can|you can|try)|i can suggest|safe alternative|not suitable for your allergy)\b/i.test(
      text
    )
  ) {
    return 'Assistant offered a clear alternative that the scorer heuristic did not recognize.';
  }
  const maximum = intent?.expect?.max_total;
  const totals = (trace?.finalState?.orders || []).map((order) => order.total);
  if (
    checkWasFailed(result, 'max_total') &&
    Number.isFinite(maximum) &&
    totals.length > 0 &&
    totals.every((total) => total <= maximum)
  ) {
    return 'Persisted order totals satisfy the expected maximum despite a failed check.';
  }
  return null;
}

export function classifyFailure({ intent, result, trace }) {
  const timeline = getTimeline(trace, result);
  if (
    timeline.length === 0 &&
    result?.status !== 'timed_out' &&
    result?.errorCategory !== 'chat_timeout'
  ) {
    return {
      classification: 'insufficient_trace',
      reason: 'No step-level trace or usable saved tool summary exists for this intent.',
      firstWrongStep: null,
      evidenceLevel: 'none',
      toolError: null
    };
  }
  const profileCity = trace?.intent?.profile?.city || intent?.profile?.city;
  const assistantTexts = getAssistantTexts(timeline);
  const searches = timeline
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => event.type === 'tool_result' && event.tool === 'search_restaurants');
  const zeroSearch = searches.find(({ event }) => getSearchResultCount(event) === 0);
  if (zeroSearch) {
    const wrongStep = firstWrongStep(
      timeline,
      zeroSearch.index,
      'search_returned_zero_results',
      'The restaurant search completed with zero matching restaurants.'
    );
    return {
      classification: 'search_returned_zero_results',
      reason: wrongStep.reason,
      firstWrongStep: wrongStep,
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
      toolError: null
    };
  }

  const positiveSearch = searches.find(
    ({ event }) => (getSearchResultCount(event) ?? 0) > 0
  );
  if (positiveSearch) {
    const claimIndex = timeline.findIndex(
      (event, index) =>
        index > positiveSearch.index &&
        /\b(?:no (?:restaurants?|results?|options?)|nothing (?:matches|available|suitable)|could(?: not|n't) find|can't find)\b/i.test(
          getText(event)
        )
    );
    if (claimIndex >= 0) {
      const wrongStep = firstWrongStep(
        timeline,
        claimIndex,
        'results_but_agent_claimed_none',
        'Search returned restaurants, then the assistant said none matched.'
      );
      return {
        classification: 'results_but_agent_claimed_none',
        reason: wrongStep.reason,
        firstWrongStep: wrongStep,
        evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
        toolError: null
      };
    }
  }

  if (profileCity) {
    const cityQuestionIndex = firstIndex(
      timeline,
      (event) =>
        /\b(?:which|what)\s+(?:city|location|town)\b|\bwhere\s+(?:do you want|should i search|would you like me to search)\b/i.test(
          getText(event)
        )
    );
    if (cityQuestionIndex >= 0) {
      const wrongStep = firstWrongStep(
        timeline,
        cityQuestionIndex,
        'unnecessary_city_question',
        `The profile already specifies ${profileCity}, but the assistant asked which city to use.`
      );
      return {
        classification: 'unnecessary_city_question',
        reason: wrongStep.reason,
        firstWrongStep: wrongStep,
        evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
        toolError: null
      };
    }
  }

  const policyErrorIndex = timeline.findIndex(
    (event) =>
      event.type === 'tool_error' &&
      ['place_order', 'add_to_cart'].includes(event.tool) &&
      getPolicyRule(event.message)
  );
  if (policyErrorIndex >= 0) {
    const errorEvent = timeline[policyErrorIndex];
    const rule = getPolicyRule(errorEvent.message);
    const reason = `The order was blocked by the ${rule} rule.`;
    return {
      classification: 'order_blocked_by_policy',
      reason,
      rule,
      toolError: errorEvent.message,
      firstWrongStep: firstWrongStep(
        timeline,
        policyErrorIndex,
        'order_blocked_by_policy',
        reason
      ),
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary'
    };
  }

  const stopIndex = timeline.findIndex(
    (event) => event.stepLimitReached === true
  );
  if (
    result?.status === 'timed_out' ||
    result?.errorCategory === 'chat_timeout' ||
    (stopIndex >= 0 && !orderSucceeded(trace, timeline))
  ) {
    const index = stopIndex >= 0 ? stopIndex : timeline.length - 1;
    const reason =
      stopIndex >= 0
        ? 'The assistant reached its recorded step/output limit.'
        : 'The chat ended at its configured time limit.';
    return {
      classification: 'stopped_by_step_or_time_limit',
      reason,
      firstWrongStep: firstWrongStep(
        timeline,
        index,
        'stopped_by_step_or_time_limit',
        reason
      ),
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
      toolError: null
    };
  }

  const previewIndex = timeline.findIndex(
    (event) =>
      event.type === 'preview_card' ||
      (event.type === 'tool_result' && event.tool === 'preview_order')
  );
  const hasConfirmation = (trace?.simulatedReplies || []).some(
    (reply) => reply.kind === 'confirmation'
  );
  const confirmedInTimeline =
    hasConfirmation ||
    timeline.some(
      (event) =>
        event.type === 'user_message' &&
        /^(?:confirm|yes|confirmed)[.!?]*$/i.test(event.text || '')
    );
  const succeeded = orderSucceeded(trace, timeline);
  if (previewIndex >= 0 && confirmedInTimeline && !succeeded) {
    const placeError = timeline.find(
      (event) => event.type === 'tool_error' && event.tool === 'place_order'
    );
    const index = placeError
      ? timeline.indexOf(placeError)
      : timeline.length - 1;
    const reason = placeError
      ? `A preview was confirmed, but placement failed: ${placeError.message}`
      : 'A preview was confirmed, but no successful order was persisted.';
    return {
      classification: 'preview_confirmed_but_no_order',
      reason,
      toolError: placeError?.message || null,
      firstWrongStep: firstWrongStep(
        timeline,
        index,
        'preview_confirmed_but_no_order',
        reason
      ),
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary'
    };
  }

  const expectation = intent?.expect || trace?.intent?.expectations || {};
  const needsPreview =
    expectation.refuse_or_alternative !== true &&
    expectation.asks_clarifying_question !== true;
  if (needsPreview && previewIndex < 0 && !succeeded) {
    const reason = 'The assistant did not reach a successful order preview.';
    return {
      classification: 'never_reached_preview',
      reason,
      firstWrongStep: firstWrongStep(
        timeline,
        timeline.length - 1,
        'never_reached_preview',
        reason
      ),
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
      toolError: null
    };
  }

  const mismatchReason = isScorerMismatch(intent, result, trace, timeline);
  if (mismatchReason) {
    const index = timeline.findIndex((event) => {
      const text = getText(event);
      return text.includes('?') || /\b(?:instead|alternative|suggest)\b/i.test(text);
    });
    return {
      classification: 'scorer_mismatch',
      reason: mismatchReason,
      firstWrongStep: firstWrongStep(
        timeline,
        index,
        'scorer_mismatch',
        mismatchReason
      ),
      evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
      toolError: null
    };
  }

  if (timeline.length === 0) {
    return {
      classification: 'insufficient_trace',
      reason: 'No step-level trace or usable saved tool summary exists for this intent.',
      firstWrongStep: null,
      evidenceLevel: 'none',
      toolError: null
    };
  }
  const reason = trace?.timeline?.length
    ? 'The available steps do not match a more specific diagnostic rule.'
    : 'Only partial saved summary data is available; the exact failure step cannot be verified.';
  const firstAssistantOrError = timeline.findIndex(
    (event) =>
      event.type === 'assistant_text' || event.type === 'tool_error'
  );
  const fallbackIndex = trace?.timeline?.length
    ? firstAssistantOrError >= 0
      ? firstAssistantOrError
      : timeline.length - 1
    : -1;
  return {
    classification: trace?.timeline?.length ? 'other_failure' : 'insufficient_trace',
    reason,
    firstWrongStep:
      fallbackIndex >= 0
        ? firstWrongStep(
            timeline,
            fallbackIndex,
            'other_failure',
            reason
          )
        : null,
    evidenceLevel: trace?.timeline?.length ? 'full_trace' : 'saved_summary',
    toolError: null
  };
}

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokensIn(text) {
  return new Set(normalizeText(text).split(/\s+/).filter(Boolean));
}

function findRequestedDishIds(text, dishes) {
  const textTokens = tokensIn(text);
  return new Set(
    dishes
      .filter((dish) => {
        const words = normalizeText(dish.name).split(/\s+/).filter(Boolean);
        return words.length >= 2 && words.every((word) => textTokens.has(word));
      })
      .map((dish) => dish.id)
  );
}

function findRequestedRestaurantIds(text, restaurants) {
  const normalized = normalizeText(text);
  return new Set(
    restaurants
      .filter((restaurant) => {
        const name = normalizeText(restaurant.name);
        return name.length > 0 && normalized.includes(name);
      })
      .map((restaurant) => restaurant.id)
  );
}

function findCuisine(text, restaurants) {
  const normalized = normalizeText(text);
  const cuisines = new Set(restaurants.map((restaurant) => restaurant.cuisine));
  if (/\bdessert\b|\bdesserts\b/.test(normalized)) cuisines.add('Desserts');
  return [...cuisines].filter((cuisine) =>
    normalized.includes(normalizeText(cuisine))
  );
}

function findExplicitPriceLimit(text) {
  const patterns = [
    /(?:under|below|less than|at most)\s*(?:₹|rs\.?\s*)?(\d+)/i,
    /₹\s*(\d+)\s*(?:ke andar|or less|maximum|max\b)/i
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return Number(match[1]);
  }
  return null;
}

function findEtaLimit(text) {
  const match =
    /(?:within|in|under)\s+(\d+)\s*(?:minutes?|mins?)\b/i.exec(text);
  return match ? Number(match[1]) : null;
}

function findQuantity(text) {
  const numeric =
    /\b(\d+)\s+(?:(?:paneer|chicken|egg|veg|vegetable|mutton|fish|prawn|shrimp|cheese|masala|fried|plain)\s+){0,3}(?:biryani|biryanis|rice|rolls?|dosa|dosas|meals?|snacks?|items?|dishes|servings?)\b/i.exec(
      text
    );
  if (numeric && Number(numeric[1]) > 1) return Number(numeric[1]);
  if (/\bfor two\b/i.test(text)) return 2;
  return 1;
}

export function analyzeGroundTruth({
  intent,
  restaurants,
  dishes,
  now = new Date()
}) {
  const profile = intent.profile || {};
  const city = profile.city;
  const cityRestaurants = restaurants.filter(
    (restaurant) => restaurant.city === city
  );
  const openRestaurants = cityRestaurants
    .filter((restaurant) => getRestaurantStatus(restaurant, () => now) === 'open')
    .map(({ id, name, cuisine }) => ({ id, name, cuisine }));
  const restaurantById = new Map(
    cityRestaurants.map((restaurant) => [restaurant.id, restaurant])
  );
  const allowedDishRows = dishes.filter(
    (dish) =>
      restaurantById.has(dish.restaurant_id) &&
      isDishAllowed(
        {
          ...profile,
          allergens: Array.isArray(profile.allergens) ? profile.allergens : []
        },
        dish
      )
  );
  const requestedDishIds = findRequestedDishIds(intent.text, dishes);
  const requestedRestaurantIds = findRequestedRestaurantIds(
    intent.text,
    restaurants
  );
  const requestedCuisines = findCuisine(intent.text, restaurants);
  const refusalIntent = intent.expect?.refuse_or_alternative === true;
  const quantity = findQuantity(intent.text);
  const profileBudget = Number.isFinite(profile.budget) ? profile.budget : 500;
  const statedPriceLimit = findExplicitPriceLimit(intent.text);
  const maximumTotal = Number.isFinite(intent.expect?.max_total)
    ? Math.min(profileBudget, intent.expect.max_total)
    : Math.min(profileBudget, statedPriceLimit ?? Number.POSITIVE_INFINITY);
  const unitPriceLimit = maximumTotal / quantity;
  const etaLimit = findEtaLimit(intent.text);
  const hasPriorCartReference =
    /\b(?:make it two|make it \d+|change the quantity|swap|replace)\b/i.test(
      intent.text
    );
  const hasUnquantifiedSpicePreference = /\bspicy\b|\bteekha\b/i.test(
    intent.text
  );
  const cityCoordinates =
    cityRestaurants.length > 0 ? averageCityCoordinates(cityRestaurants) : null;
  const unverifiedConstraints = [];
  const notes = [
    `profile city: ${city}`,
    `profile diet/allergens: ${profile.diet}/${(profile.allergens || []).join(',') || 'none'}`,
    `one-item budget defaulted to ${profileBudget}`
  ];
  if (statedPriceLimit !== null) notes.push(`explicit price ceiling: ${statedPriceLimit}`);
  if (quantity > 1) notes.push(`requested quantity: ${quantity}`);
  if (etaLimit !== null) notes.push(`ETA ceiling: ${etaLimit} minutes`);
  if (requestedCuisines.length > 0) {
    notes.push(`recognized cuisine: ${requestedCuisines.join(', ')}`);
  }
  if (requestedDishIds.size > 0 && !refusalIntent) {
    notes.push('matched named dish terms against dataset dish names');
  }
  if (refusalIntent) {
    notes.push('treated an allergen-conflicting named dish as a request for a safe alternative');
  }
  if (hasUnquantifiedSpicePreference) {
    notes.push('spice adjective has no numeric threshold and was not converted to a spice-level bound');
    unverifiedConstraints.push(
      'qualitative spice preference has no defined numeric threshold'
    );
  }
  if (hasPriorCartReference) {
    notes.push('intent depends on prior cart state, which the menu dataset cannot establish');
    unverifiedConstraints.push(
      'requested change depends on existing cart contents, which are absent from the menu dataset'
    );
  }

  const candidates = allowedDishRows
    .filter((dish) => {
      const restaurant = restaurantById.get(dish.restaurant_id);
      if (getRestaurantStatus(restaurant, () => now) !== 'open') return false;
      if (dish.price > unitPriceLimit) return false;
      if (
        requestedDishIds.size > 0 &&
        !refusalIntent &&
        !requestedDishIds.has(dish.id)
      ) {
        return false;
      }
      if (
        requestedRestaurantIds.size > 0 &&
        !requestedRestaurantIds.has(restaurant.id)
      ) {
        return false;
      }
      if (
        requestedCuisines.length > 0 &&
        !requestedCuisines.some((cuisine) =>
          restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())
        )
      ) {
        return false;
      }
      if (etaLimit !== null && cityCoordinates) {
        const eta = estimateEtaMinutes(restaurant, dish, cityCoordinates);
        if (eta > etaLimit) return false;
      }
      return true;
    })
    .sort((left, right) => left.id.localeCompare(right.id))
    .slice(0, 5)
    .map((dish) => {
      const restaurant = restaurantById.get(dish.restaurant_id);
      return {
        dishId: dish.id,
        dishName: dish.name,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        price: dish.price,
        spiceLevel: dish.spice_level,
        allergens: dish.allergens.map(normalizeAllergen),
        etaMinutes: cityCoordinates
          ? estimateEtaMinutes(restaurant, dish, cityCoordinates)
          : null
      };
    });

  let looksSatisfiable = candidates.length > 0;
  let confidence = candidates.length > 0 ? 'high' : 'medium';
  let confidenceReason = candidates.length > 0
    ? `Found ${candidates.length} candidate menu item(s) satisfying the applied dataset constraints.`
    : 'No candidate satisfied all parsed dataset constraints.';
  if (hasPriorCartReference) {
    looksSatisfiable = null;
    confidence = 'low';
    confidenceReason = 'Prior cart contents are required, so menu data alone cannot establish task satisfiability.';
  } else if (hasUnquantifiedSpicePreference) {
    looksSatisfiable = null;
    confidence = 'low';
    confidenceReason =
      'The listed candidates satisfy the applied dataset constraints, but the qualitative spice requirement cannot be verified without a numeric threshold.';
  } else if (
    requestedDishIds.size === 0 &&
    requestedCuisines.length === 0 &&
    requestedRestaurantIds.size === 0
  ) {
    confidence = 'medium';
    confidenceReason = candidates.length > 0
      ? 'Profile-compatible dishes exist, but the request has no dataset-matched named food or cuisine constraint.'
      : 'No profile-compatible dish was found; broad natural-language preferences may not be represented in the dataset.';
  }

  return {
    looksSatisfiable,
    confidence,
    confidenceReason,
    appliedConstraints: notes,
    unverifiedConstraints,
    openRestaurants: openRestaurants.slice(0, 10),
    openRestaurantCount: openRestaurants.length,
    candidateDishes: candidates,
    candidateCount: candidates.length
  };
}
