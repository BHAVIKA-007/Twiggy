const SAFE_TOOL_ARGUMENT_FIELDS = {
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

const OMITTED_KEY =
  /description|email|secret|signature|authorization|api.?key|confirmation.?id/i;
const USAGE_TOKEN_FIELD =
  /^(?:input|output|total|prompt|completion|cached|cacheRead|cacheWrite|noCache|reasoning|approximate)Tokens?(?:Details)?$/i;
const SAFE_PROVIDER_SAFETY_FIELD =
  /^(?:blockReason|safetyRatings|category|probability|probabilityScore|severity|blocked|threshold|finishReason)$/i;
const CREDENTIAL_TEXT =
  /\b(?:Bearer\s+[^\s,;"']+|AIza[0-9A-Za-z_-]{20,}|(?:sk-|gh[pousr]_)[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSensitiveKey(key) {
  return OMITTED_KEY.test(key) ||
    (/token/i.test(key) && !USAGE_TOKEN_FIELD.test(key));
}

function redactText(value) {
  return String(value)
    .replace(CREDENTIAL_TEXT, '[REDACTED]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    .replace(
      /\b(api[_ -]?key|token|secret|authorization|approval[_ -]?(?:token|secret|signature))\s*[:=]\s*["']?([^\s,;"'}]+)/gi,
      '$1=[REDACTED]'
    )
    .replace(
      /\b(confirmation[_ -]?id|approval[_ -]?(?:token|secret|signature))\s*[:=]\s*["']?([^\s,;"'}]+)/gi,
      '$1=[REDACTED]'
    );
}

function sanitizeValue(value) {
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map(sanitizeValue)
      .filter((item) => item !== null && item !== undefined);
  }
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isSensitiveKey(key))
      .map(([key, nestedValue]) => [
        key,
        key === 'modelFacingText'
          ? sanitizeModelFacingText(nestedValue)
          : sanitizeValue(nestedValue)
      ])
      .filter(([, nestedValue]) => nestedValue !== undefined)
  );
}

function parseToolInput(input) {
  if (typeof input !== 'string') return input;
  try {
    return JSON.parse(input);
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

function sanitizeToolArguments(toolName, input) {
  const parsed = parseToolInput(input);
  if (!isRecord(parsed)) return {};
  const fields = SAFE_TOOL_ARGUMENT_FIELDS[toolName] || [];
  return Object.fromEntries(
    fields
      .filter((field) => Object.hasOwn(parsed, field))
      .map((field) => [
        field,
        field === 'confirmation_id'
          ? '[REDACTED]'
          : sanitizeValue(parsed[field])
      ])
  );
}

function sizeOf(value) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return {
    characters: serialized.length,
    approximateTokens: Math.ceil(serialized.length / 4)
  };
}

function sanitizeModelFacingText(value) {
  if (typeof value !== 'string') return undefined;
  try {
    return JSON.stringify(sanitizeValue(JSON.parse(value)));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return redactText(value);
  }
}

function extractText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(extractText).filter(Boolean).join('\n');
  }
  if (!isRecord(value)) return '';
  if (typeof value.text === 'string') return value.text;
  if (Array.isArray(value.parts)) return extractText(value.parts);
  return '';
}

function metadataKeys(metadata) {
  if (!isRecord(metadata)) return [];
  return Object.fromEntries(
    Object.entries(metadata).map(([provider, value]) => [
      provider,
      isRecord(value) ? Object.keys(value).sort() : []
    ])
  );
}

function safeSafetyValue(value, field = '') {
  if (Array.isArray(value)) {
    return value
      .map((item) => safeSafetyValue(item, field))
      .filter((item) => item !== null && item !== undefined);
  }
  if (!isRecord(value)) {
    return SAFE_PROVIDER_SAFETY_FIELD.test(field) &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      ? value
      : undefined;
  }
  const result = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    if (!SAFE_PROVIDER_SAFETY_FIELD.test(key) &&
        !isRecord(nestedValue) &&
        !Array.isArray(nestedValue)) {
      continue;
    }
    const safeValue = safeSafetyValue(nestedValue, key);
    if (safeValue !== undefined) result[key] = safeValue;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function getRequestBody(step, fallback) {
  const requestBody = step?.request?.body;
  if (isRecord(requestBody)) return requestBody;
  if (typeof requestBody === 'string') {
    try {
      const parsed = JSON.parse(requestBody);
      if (isRecord(parsed)) return parsed;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return {
    systemInstruction: fallback?.system,
    contents: fallback?.messages,
    tools: fallback?.tools
  };
}

function getPromptMessageList(body) {
  if (Array.isArray(body.contents)) return body.contents;
  if (Array.isArray(body.messages)) return body.messages;
  return [];
}

export function createReplayStep(step, stepNumber, fallback = {}) {
  const body = getRequestBody(step, fallback);
  const systemPrompt = extractText(body.systemInstruction ?? body.system);
  const messages = getPromptMessageList(body);
  const toolDefinitions = body.tools ?? [];
  const toolCalls = (step?.toolCalls || []).map((call) => ({
    tool: call.toolName || call.name || 'unknown',
    arguments: sanitizeToolArguments(
      call.toolName || call.name || 'unknown',
      call.input ?? call.args
    )
  }));
  const modelFacingToolResults = fallback?.modelFacingToolResults;
  const capturedModelResult = (toolCallId) =>
    typeof toolCallId === 'string' && modelFacingToolResults instanceof Map
      ? modelFacingToolResults.get(toolCallId)
      : undefined;
  const seenToolCallIds = new Set();
  const toolResults = (step?.toolResults || []).map((result) => {
    const output = result.output ?? result.result;
    if (typeof result.toolCallId === 'string') {
      seenToolCallIds.add(result.toolCallId);
    }
    const modelResult = capturedModelResult(result.toolCallId);
    return {
      tool: result.toolName || result.name || 'unknown',
      size: sizeOf(output),
      ...(modelResult?.text !== undefined
        ? { modelFacingText: sanitizeModelFacingText(modelResult.text) }
        : {}),
      ...(modelResult?.isError === true ? { isError: true } : {})
    };
  });
  for (const call of step?.toolCalls || []) {
    const modelResult = capturedModelResult(call.toolCallId);
    if (
      modelResult?.isError !== true ||
      typeof call.toolCallId !== 'string' ||
      seenToolCallIds.has(call.toolCallId)
    ) {
      continue;
    }
    toolResults.push({
      tool: call.toolName || call.name || 'unknown',
      size: sizeOf(modelResult.text),
      modelFacingText: sanitizeModelFacingText(modelResult.text),
      isError: true
    });
  }
  const providerMetadata = step?.providerMetadata;
  const warnings = Array.isArray(step?.warnings)
    ? step.warnings.map((warning) => sanitizeValue(warning))
    : [];
  const safeMessages = sanitizeValue(messages);

  return {
    stepNumber,
    finishReason: step?.finishReason ?? null,
    rawProviderFinishReason:
      typeof step?.rawFinishReason === 'string'
        ? redactText(step.rawFinishReason)
        : null,
    providerMetadataKeys: metadataKeys(providerMetadata),
    providerSafety: safeSafetyValue(providerMetadata) ?? {},
    warnings,
    usage: sanitizeValue(step?.usage ?? {}),
    toolCalls,
    toolResults,
    promptSizes: {
      systemPrompt: sizeOf(systemPrompt),
      messages: messages.map((message, index) => ({
        index,
        role: message?.role || 'unknown',
        ...sizeOf(message)
      })),
      toolDefinitions: sizeOf(toolDefinitions),
      source: step?.request?.body ? 'provider_request' : 'application_fallback'
    },
    finalStepMessages: Array.isArray(safeMessages) ? safeMessages : []
  };
}

export function sanitizeReplayPayload(value) {
  return sanitizeValue(value);
}

function unwrapToolOutput(output) {
  const contentText =
    output?.type === 'text' && typeof output.value === 'string'
      ? output.value
      : output?.type === 'content' && Array.isArray(output.value)
        ? output.value
            .filter(
              (part) => part?.type === 'text' && typeof part.text === 'string'
            )
            .map((part) => part.text)
            .join('\n')
        : undefined;
  if (contentText !== undefined) {
    try {
      return JSON.parse(contentText);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return contentText;
    }
  }
  if (isRecord(output?.value)) return output.value;
  if (isRecord(output?.structuredContent)) return output.structuredContent;
  return output;
}

function pushSearchOptions(output, options) {
  const value = unwrapToolOutput(output);
  if (typeof value === 'string') {
    let restaurant;
    for (const line of value.split('\n')) {
      const fields = line.split(' | ');
      if (line.startsWith('Restaurant ') && fields.length >= 6) {
        restaurant = fields[1];
        continue;
      }
      if (!line.startsWith('Dish ') || fields.length < 8) continue;
      const price = fields[2].match(/^price (.+)$/);
      const eta = fields[7].match(/^ETA (\d+) min$/);
      if (!price || !eta) continue;
      options.push({
        name: fields[1],
        restaurant,
        price: Number(price[1]),
        eta: Number(eta[1])
      });
    }
    return;
  }
  const restaurants = Array.isArray(value?.restaurants) ? value.restaurants : [];
  for (const restaurant of restaurants) {
    const dishes = Array.isArray(restaurant.dishes) ? restaurant.dishes : [];
    for (const dish of dishes) {
      if (typeof dish?.name !== 'string') continue;
      options.push({
        name: dish.name,
        restaurant: restaurant.name,
        price: dish.price,
        eta: dish.eta_minutes ?? dish.etaMinutes
      });
    }
  }
}

function pushCartOptions(output, options) {
  const value = unwrapToolOutput(output);
  const items = Array.isArray(value?.items) ? value.items : [];
  for (const item of items) {
    const name = item?.name ?? item?.dishName ?? item?.dish_name;
    if (typeof name !== 'string') continue;
    options.push({
      name,
      restaurant: value?.restaurant?.name ?? item?.restaurantName,
      price: item.price ?? item.unitPrice ?? item.lineTotal,
      eta: item.eta_minutes ?? item.etaMinutes ?? value?.etaMinutes
    });
  }
}

function toolResultEntries(messages) {
  const entries = [];
  for (const message of messages || []) {
    for (const part of message?.content || []) {
      if (part?.type === 'tool-result') entries.push(part);
    }
  }
  return entries;
}

export function buildFallbackReply(messages, latestUserMessage = '') {
  const hinglish =
    /\b(?:kya|mujhe|chahiye|batao|hai|hain|karna|karo|milega|kuch|mein|mera|meri|aap|tum|kaunsa|kaunsi)\b/i.test(
      latestUserMessage
    );
  const entries = toolResultEntries(messages);
  const lastRelevant = entries
    .slice()
    .reverse()
    .find((entry) =>
      ['search_restaurants', 'view_cart'].includes(entry.toolName)
    );
  if (!lastRelevant) {
    return hinglish
      ? 'Abhi options nahi mil paaye. Kripya apni request phir se bhejein.'
      : "I couldn't retrieve any options just now. Please try your request again.";
  }
  const options = [];
  if (lastRelevant.toolName === 'search_restaurants') {
    pushSearchOptions(lastRelevant.output, options);
  } else {
    pushCartOptions(lastRelevant.output, options);
  }
  const selected = options.slice(0, 3);
  if (selected.length === 0) {
    return lastRelevant.toolName === 'search_restaurants'
      ? hinglish
        ? 'Latest search mein suitable dish nahi mili. Aap kya try karna chahenge?'
        : 'I could not find a suitable dish in the latest search results. What would you like to try instead?'
      : hinglish
        ? 'Aapke cart mein abhi item nahi hai. Main kaunsi dish dhoondhun?'
        : 'Your latest cart result has no items. Which dish would you like me to look for?';
  }
  const lines = selected.map((option) => {
    const location = option.restaurant ? ` at ${option.restaurant}` : '';
    const price = Number.isFinite(option.price) ? ` - ₹${option.price}` : '';
    const eta = Number.isFinite(option.eta) ? `, ETA ${option.eta} min` : '';
    return `- ${option.name}${location}${price}${eta}`;
  });
  return hinglish
    ? `Yeh latest options hain:\n${lines.join('\n')}\nAap inmein se kya order karna chahenge?`
    : `Here are the latest options:\n${lines.join('\n')}\nWhich would you like to order?`;
}
