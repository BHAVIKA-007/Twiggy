function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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
