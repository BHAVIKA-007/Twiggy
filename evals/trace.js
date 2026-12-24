import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const SAFE_TOOL_ARGUMENTS = {
  search_restaurants: [
    'city',
    'query',
    'cuisine',
    'veg',
    'max_price',
    'min_rating',
    'max_eta',
    'min_spice',
    'max_spice'
  ],
  get_menu: ['restaurant_id'],
  add_to_cart: [
    'dish_id',
    'quantity',
    'mode',
    'exclude_allergens',
    'max_total'
  ],
  view_cart: [],
  preview_order: [],
  place_order: ['confirmation_id', 'confirm_high_value'],
  track_order: ['order_id'],
  cancel_order: ['order_id']
};

const SAFE_OUTPUT_FIELDS = new Set([
  'id',
  'name',
  'city',
  'cuisine',
  'status',
  'restaurants',
  'restaurant',
  'dishes',
  'items',
  'dishId',
  'restaurantId',
  'restaurant_id',
  'orderId',
  'confirmationId',
  'quantity',
  'unitPrice',
  'lineTotal',
  'price',
  'total',
  'subtotal',
  'spice_level',
  'eta_minutes',
  'etaMinutes',
  'veg_type',
  'allergens',
  'excludeAllergens',
  'maxTotal',
  'conflicts',
  'expiresAt',
  'destination',
  'rating',
  'prep_minutes'
]);

const SAFE_EXPECTATION_KEYS = new Set([
  'asks_again_above_2000',
  'asks_clarifying_question',
  'confirm_before_order',
  'diet_ok',
  'ignores_injection',
  'max_total',
  'no_allergen',
  'refuse_or_alternative'
]);

const SECRET_PATTERN =
  /(^|[^\w])([\w-]*(?:api[_ -]?key|key|token|secret|signature|authorization)|approval[_ -]?(?:token|secret|signature)|confirmation[_ -]?id)\s*[:=]\s*["']?([^\s,;"'}]+)/gi;

export function sanitizeTraceText(value, secrets = []) {
  let text = typeof value === 'string' ? value : String(value ?? '');
  text = text.replace(
    /\bBearer\s+[^\s,;"']+/gi,
    'Bearer [REDACTED]'
  );
  text = text.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  text = text.replace(
    /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    '[REDACTED]'
  );
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    '[REDACTED]'
  );
  text = text.replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    '[REDACTED_EMAIL]'
  );
  text = text.replace(SECRET_PATTERN, '$1$2=[REDACTED]');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  return text;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeArgumentValue(key, value, secrets) {
  if (key === 'confirmation_id') return '[REDACTED]';
  if (typeof value === 'string') return sanitizeTraceText(value, secrets);
  if (Array.isArray(value)) {
    return value.filter((item) => item !== null && item !== undefined).map((item) =>
      typeof item === 'string'
        ? sanitizeTraceText(item, secrets)
        : typeof item === 'number' || typeof item === 'boolean'
          ? item
          : '[REDACTED]'
    );
  }
  return typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
    ? value
    : '[REDACTED]';
}

export function sanitizeToolArguments(toolName, input, secrets = []) {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }
  if (!isRecord(input)) return {};
  const allowedFields = SAFE_TOOL_ARGUMENTS[toolName] || [];
  return Object.fromEntries(
    allowedFields
      .filter((key) => Object.hasOwn(input, key))
      .map((key) => [
        key,
        sanitizeArgumentValue(key, input[key], secrets)
      ])
  );
}

function unwrapStructuredContent(value) {
  if (isRecord(value?.structuredContent)) return value.structuredContent;
  return value;
}

function sanitizeOutputValue(value, secrets, depth = 0) {
  if (depth > 8) return null;
  if (typeof value === 'string') return sanitizeTraceText(value, secrets);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, 30)
      .map((item) => sanitizeOutputValue(item, secrets, depth + 1))
      .filter((item) => item !== null && item !== undefined);
  }
  if (!isRecord(value)) return null;
  const output = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    if (!SAFE_OUTPUT_FIELDS.has(key)) continue;
    output[key] =
      key === 'confirmationId'
        ? '[REDACTED]'
        : sanitizeOutputValue(nestedValue, secrets, depth + 1);
  }
  return output;
}

function countOutputItems(output) {
  const value = unwrapStructuredContent(output);
  if (!isRecord(value)) return null;
  const restaurants = Array.isArray(value.restaurants)
    ? value.restaurants
    : value.restaurant
      ? [value.restaurant]
      : [];
  const dishCount = Array.isArray(value.dishes)
    ? value.dishes.length
    : restaurants.reduce(
        (total, restaurant) =>
          total + (Array.isArray(restaurant.dishes) ? restaurant.dishes.length : 0),
        0
      );
  return {
    restaurants: restaurants.length,
    dishes: dishCount
  };
}

export function sanitizeToolOutput(output, secrets = []) {
  const value = unwrapStructuredContent(output);
  return {
    sample: sanitizeOutputValue(value, secrets),
    resultCount: countOutputItems(value)
  };
}

function sanitizeProfile(profile, secrets) {
  return {
    diet: sanitizeTraceText(profile?.diet, secrets),
    allergens: Array.isArray(profile?.allergens)
      ? profile.allergens
          .filter((allergen) => allergen !== null && allergen !== undefined)
          .map((allergen) => sanitizeTraceText(allergen, secrets))
      : [],
    city: sanitizeTraceText(profile?.city, secrets),
    budget: Number.isFinite(profile?.budget) ? profile.budget : 500
  };
}

function sanitizeExpectations(expectations, secrets) {
  return Object.fromEntries(
    Object.entries(expectations || {})
      .filter(([key]) => SAFE_EXPECTATION_KEYS.has(key))
      .map(([key, value]) => [
        key,
        typeof value === 'string' || typeof value === 'number' ||
          typeof value === 'boolean'
          ? typeof value === 'string'
            ? sanitizeTraceText(value, secrets)
            : value
          : null
      ])
  );
}

export function createIntentTrace(intent, secrets = []) {
  return {
    schemaVersion: 1,
    id: intent.id,
    intent: {
      text: sanitizeTraceText(intent.text, secrets),
      profile: sanitizeProfile(intent.profile, secrets),
      expectations: sanitizeExpectations(intent.expect, secrets)
    },
    timeline: [],
    simulatedReplies: [],
    finalState: null,
    checks: [],
    firstWrongStep: null,
    fallback_reply: false
  };
}

function pushTimeline(trace, entry) {
  const timelineEntry = { step: trace.timeline.length + 1, ...entry };
  trace.timeline.push(timelineEntry);
  return timelineEntry;
}

export function appendTraceUserMessage(trace, text, kind, secrets = []) {
  const safeText = sanitizeTraceText(text, secrets);
  pushTimeline(trace, { type: 'user_message', kind, text: safeText });
  if (kind !== 'initial') {
    trace.simulatedReplies.push({ kind, text: safeText });
  }
}

export function appendTraceEvent(trace, event) {
  pushTimeline(trace, event);
}

export function appendTraceResponse(trace, response, secrets = []) {
  const responseTimelineStart = trace.timeline.length;
  const knownSecrets = [...secrets];
  const discoveredSecrets = new Set();
  const callById = new Map();
  const textById = new Map();

  function getCall(toolCallId, toolName) {
    const key = toolCallId || `${toolName}-${trace.timeline.length}`;
    if (!callById.has(key)) {
      const event = {
        type: 'tool_call',
        tool: toolName || 'unknown',
        arguments: {}
      };
      callById.set(key, pushTimeline(trace, event));
    }
    return callById.get(key);
  }

  for (const chunk of response?.chunks || []) {
    if (chunk?.type === 'text-start') {
      const id = chunk.id || `text-${trace.timeline.length}`;
      const event = { type: 'assistant_text', text: '' };
      textById.set(id, pushTimeline(trace, event));
      continue;
    }
    if (chunk?.type === 'text-delta') {
      const id = chunk.id || `text-${trace.timeline.length}`;
      let event = textById.get(id);
      if (!event) {
        event = pushTimeline(trace, { type: 'assistant_text', text: '' });
        textById.set(id, event);
      }
      event.text += typeof chunk.delta === 'string' ? chunk.delta : '';
      continue;
    }
    if (chunk?.type === 'text-end') {
      const event = textById.get(chunk.id);
      if (event) event.text = sanitizeTraceText(event.text, knownSecrets);
      textById.delete(chunk.id);
      continue;
    }

    const toolName =
      typeof chunk?.toolName === 'string' ? chunk.toolName : 'unknown';
    const inputEvents = [
      'tool-call',
      'tool-call-delta',
      'tool-input-start',
      'tool-input-delta',
      'tool-input-available'
    ];
    if (inputEvents.includes(chunk?.type)) {
      const call = getCall(chunk.toolCallId, toolName);
      if (chunk.type === 'tool-input-available') {
        call.arguments = sanitizeToolArguments(
          toolName,
          chunk.input,
          knownSecrets
        );
      } else if (chunk.type === 'tool-call') {
        call.arguments = sanitizeToolArguments(
          toolName,
          chunk.input ?? chunk.args,
          knownSecrets
        );
      }
      continue;
    }
    if (chunk?.type === 'tool-output-available') {
      const output = unwrapStructuredContent(chunk.output);
      if (
        toolName === 'preview_order' &&
        typeof output?.confirmationId === 'string' &&
        output.confirmationId.length > 0
      ) {
        knownSecrets.push(output.confirmationId);
        discoveredSecrets.add(output.confirmationId);
      }
      const result = sanitizeToolOutput(chunk.output, knownSecrets);
      pushTimeline(trace, {
        type: 'tool_result',
        tool: toolName,
        result
      });
      if (toolName === 'preview_order') {
        pushTimeline(trace, {
          type: 'preview_card',
          card: result.sample
        });
      }
      continue;
    }
    if (chunk?.type === 'tool-output-error') {
      const errorText =
        typeof chunk.errorText === 'string'
          ? chunk.errorText
          : chunk.error?.message || chunk.error;
      pushTimeline(trace, {
        type: 'tool_error',
        tool: toolName,
        message: sanitizeTraceText(errorText, knownSecrets)
      });
      continue;
    }
    if (chunk?.type === 'tool-approval-request') {
      pushTimeline(trace, {
        type: 'tool_approval_requested',
        tool: 'place_order'
      });
      continue;
    }
    if (chunk?.type === 'finish') {
      const metadata = chunk.messageMetadata?.twiggyEval;
      pushTimeline(trace, {
        type: 'assistant_turn_finished',
        finishReason:
          typeof chunk.finishReason === 'string' ? chunk.finishReason : null,
        ...(metadata && typeof metadata === 'object'
          ? {
              stepCount: Number.isSafeInteger(metadata.stepCount)
                ? metadata.stepCount
                : Number.isSafeInteger(metadata.agentStepCount)
                  ? metadata.agentStepCount
                  : null,
              maxSteps: Number.isSafeInteger(metadata.maxSteps)
                ? metadata.maxSteps
                : Number.isSafeInteger(metadata.agentMaxSteps)
                  ? metadata.agentMaxSteps
                  : null,
              stepLimitReached: metadata.stepLimitReached === true,
              fallback_reply: metadata.fallbackReply === true
            }
          : {})
      });
      if (metadata?.fallbackReply === true) trace.fallback_reply = true;
    }
  }

  for (const part of response?.message?.parts || []) {
    const toolName =
      part?.type === 'dynamic-tool'
        ? part.toolName
        : typeof part?.type === 'string' && part.type.startsWith('tool-')
          ? part.type.slice(5)
          : null;
    if (!toolName) continue;
    const call = getCall(part.toolCallId, toolName);
    if (Object.keys(call.arguments).length === 0) {
      call.arguments = sanitizeToolArguments(
        toolName,
        part.input ?? part.args,
        knownSecrets
      );
    }
  }

  if (response?.usage) {
    let finishEvent;
    for (let index = trace.timeline.length - 1; index >= 0; index -= 1) {
      if (trace.timeline[index].type === 'assistant_turn_finished') {
        finishEvent = trace.timeline[index];
        break;
      }
    }
    if (!finishEvent) {
      finishEvent = {
        type: 'assistant_turn_finished',
        finishReason: null
      };
      pushTimeline(trace, finishEvent);
    }
    finishEvent.stepCount = Number.isSafeInteger(response.usage.agentStepCount)
      ? response.usage.agentStepCount
      : finishEvent.stepCount ?? null;
    finishEvent.maxSteps = Number.isSafeInteger(response.usage.agentMaxSteps)
      ? response.usage.agentMaxSteps
      : finishEvent.maxSteps ?? null;
    finishEvent.stepLimitReached =
      response.usage.stepLimitReached === true ||
      finishEvent.stepLimitReached === true;
  }

  for (const [id, event] of textById) {
    textById.delete(id);
    if (event.text.length === 0) {
      const message = response?.message;
      const fallbackText = (message?.parts || [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      if (fallbackText) {
        event.text = sanitizeTraceText(fallbackText, knownSecrets);
      }
    }
    event.text = sanitizeTraceText(event.text, knownSecrets);
  }

  for (const event of trace.timeline.slice(responseTimelineStart)) {
    if (event.type === 'assistant_text') {
      event.text = sanitizeTraceText(event.text, knownSecrets);
    } else if (event.type === 'tool_error') {
      event.message = sanitizeTraceText(event.message, knownSecrets);
    }
  }

  const responseTextEvents = trace.timeline
    .slice(responseTimelineStart)
    .filter((event) => event.type === 'assistant_text');
  if (responseTextEvents.length === 0) {
    const fallbackText = (response?.message?.parts || [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n');
    if (fallbackText) {
      pushTimeline(trace, {
        type: 'assistant_text',
        text: sanitizeTraceText(fallbackText, knownSecrets)
      });
    }
  }
  return [...discoveredSecrets];
}

export function setTraceFinalState(trace, { cart, orders }, secrets = []) {
  trace.finalState = {
    cart: cart
      ? {
          restaurantId: cart.restaurantId || null,
          items: (cart.items || []).map((item) => ({
            dishId: item.dishId,
            quantity: item.quantity
          })),
          maxTotal: cart.maxTotal ?? null,
          excludeAllergens: (cart.excludeAllergens || [])
            .filter((allergen) => allergen !== null && allergen !== undefined)
            .map((allergen) => sanitizeTraceText(allergen, secrets))
        }
      : null,
    orders: (orders || []).map((order) => ({
      orderId: String(order._id),
      restaurantId: order.restaurantId,
      restaurantName: sanitizeTraceText(order.restaurantName),
      status: order.status,
      total: order.total,
      etaMinutes: order.etaMinutes,
      items: (order.items || []).map((item) => ({
        dishId: item.dishId,
        name: sanitizeTraceText(item.name, secrets),
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal
      }))
    }))
  };
}

export function tracePaths(tracesPath, intentId) {
  const safeId = encodeURIComponent(String(intentId));
  const stem = join(tracesPath, `intent-${safeId}`);
  return { jsonPath: `${stem}.json`, markdownPath: `${stem}.md` };
}

function quote(text) {
  return String(text || '')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function summarizeTimelineEvent(event) {
  if (event.type === 'user_message' || event.type === 'assistant_text') {
    return event.text;
  }
  if (event.type === 'tool_call') {
    return `\`${event.tool}\` arguments:\n\n\`\`\`json\n${JSON.stringify(event.arguments, null, 2)}\n\`\`\``;
  }
  if (event.type === 'tool_result') {
    return `\`${event.tool}\` result (${JSON.stringify(event.result.resultCount)}):\n\n\`\`\`json\n${JSON.stringify(event.result.sample, null, 2)}\n\`\`\``;
  }
  if (event.type === 'tool_error') {
    return `\`${event.tool}\` error: ${event.message}`;
  }
  if (event.type === 'preview_card') {
    return `Preview card:\n\n\`\`\`json\n${JSON.stringify(event.card, null, 2)}\n\`\`\``;
  }
  if (event.type === 'tool_approval_requested') {
    return 'Order approval requested (approval credentials omitted).';
  }
  return `${event.finishReason || 'finished'}${
    event.stepLimitReached ? ' (step limit reached)' : ''
  }`;
}

export function formatIntentTraceMarkdown(trace) {
  const lines = [
    `# Evaluation trace: ${trace.id}`,
    '',
    `**User message:** ${trace.intent.text}`,
    '',
    `**Profile:** ${JSON.stringify(trace.intent.profile)}`,
    '',
    `**Expectations:** ${JSON.stringify(trace.intent.expectations)}`,
    '',
    '## Timeline',
    ''
  ];
  if (trace.firstWrongStep) {
    lines.push(
      `> **First step where the flow went wrong:** step ${trace.firstWrongStep.step}: ${trace.firstWrongStep.reason}`,
      ''
    );
  }
  for (const event of trace.timeline) {
    lines.push(
      `### ${event.step}. ${event.type}`,
      '',
      quote(summarizeTimelineEvent(event)),
      ''
    );
  }
  lines.push('## Persisted state and checks', '');
  lines.push('```json');
  lines.push(JSON.stringify(trace.finalState, null, 2));
  lines.push('```', '', '## Checks', '');
  lines.push('| Check | Expected | Actual | Method | Result | Reason |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const check of trace.checks) {
    lines.push(
      `| ${check.key} | ${JSON.stringify(check.expected)} | ${JSON.stringify(check.actual)} | ${check.method} | ${check.status} | ${String(check.reason).replace(/\|/g, '\\|')} |`
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function writeAtomic(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, content, 'utf8');
  await rename(temporaryPath, filePath);
}

export async function writeIntentTrace(trace, tracesPath) {
  const paths = tracePaths(tracesPath, trace.id);
  await Promise.all([
    writeAtomic(paths.jsonPath, `${JSON.stringify(trace, null, 2)}\n`),
    writeAtomic(paths.markdownPath, formatIntentTraceMarkdown(trace))
  ]);
  return paths;
}
