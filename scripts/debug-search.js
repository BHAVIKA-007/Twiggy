import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Dish from '../src/models/dish.js';
import Restaurant from '../src/models/restaurant.js';
import { connectDB } from '../src/db.js';
import {
  CUISINES,
  createRestaurantSearchService
} from '../src/services/restaurant-search.js';
import { loadIntents } from '../evals/run.js';

const INTENT_IDS = new Set(['2', '3', '4', '5']);
const RESTAURANT_LIMIT = 10;
const DISH_LIMIT = 3;
const MODEL_DISH_LIMIT = 2;
const INDIA_TIME_ZONE = 'Asia/Kolkata';

function normalizeWord(word) {
  if (word.length > 4 && word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

function words(value) {
  return String(value || '')
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.map(normalizeWord) || [];
}

function containsPhrase(text, phrase) {
  const textWords = words(text);
  const phraseWords = words(phrase);
  if (phraseWords.length === 0 || phraseWords.length > textWords.length) {
    return false;
  }
  return textWords.some((_, index) =>
    phraseWords.every((word, offset) => textWords[index + offset] === word)
  );
}

export function findMentionedDishes(intentText, dishes) {
  return (
    dishes
      .filter(
        (dish) =>
          typeof dish.name === 'string' &&
          words(dish.name).length > 1 &&
          containsPhrase(intentText, dish.name)
      )
      .sort((left, right) => {
        const wordDifference = words(right.name).length - words(left.name).length;
        return wordDifference || left.id.localeCompare(right.id);
      })
  );
}

export function findMentionedDish(intentText, dishes) {
  return findMentionedDishes(intentText, dishes)[0] || null;
}

export function findCuisineProbe(intentText, cuisines, dishes) {
  const matchedCuisine = [...cuisines]
    .filter((cuisine) => containsPhrase(intentText, cuisine))
    .sort((left, right) => {
      const wordDifference = words(right).length - words(left).length;
      return wordDifference || left.localeCompare(right);
    })[0];
  if (matchedCuisine) return { kind: 'cuisine', value: matchedCuisine };

  const matchedDish = findMentionedDish(intentText, dishes);
  return matchedDish
    ? { kind: 'dish', value: matchedDish.name, dishId: matchedDish.id }
    : null;
}

function matchingDishPosition(results, dish) {
  for (const restaurant of results) {
    const index = restaurant.dishes.findIndex(
      (candidate) => candidate.id === dish.id
    );
    if (index !== -1) return index;
  }
  return null;
}

export async function inspectIntentSearch({
  intent,
  searchRestaurants,
  cuisines = CUISINES,
  dishes
}) {
  const cityQuery = { city: intent.profile.city };
  const cityResults = await searchRestaurants(cityQuery);
  const openResults = await searchRestaurants(cityQuery, {
    hideClosed: true
  });
  const dietResults = await searchRestaurants(cityQuery, {
    user: { ...intent.profile, allergens: [] },
    hideClosed: true
  });
  const allergenResults = await searchRestaurants(cityQuery, {
    user: intent.profile,
    hideClosed: true
  });
  const mcpOptions = {
    user: intent.profile,
    hideClosed: true,
    restaurantLimit: RESTAURANT_LIMIT,
    dishesPerRestaurant: DISH_LIMIT
  };
  const mcpResults = await searchRestaurants(cityQuery, mcpOptions);
  const cuisineProbe = findCuisineProbe(intent.text, cuisines, dishes);
  const probeResults = cuisineProbe
    ? await searchRestaurants(
        { ...cityQuery, cuisine: cuisineProbe.value },
        mcpOptions
      )
    : null;
  const matchingDishes = findMentionedDishes(intent.text, dishes).map((dish) => {
    const dishIndex = matchingDishPosition(mcpResults, dish);
    return {
      id: dish.id,
      name: dish.name,
      includedInMcpResult: dishIndex !== null,
      mcpDishIndex: dishIndex,
      cutByTwoDishCompaction:
        dishIndex !== null && dishIndex >= MODEL_DISH_LIMIT
    };
  });
  const matchingDishCutByCompaction = matchingDishes.some(
    (dish) => dish.cutByTwoDishCompaction
  );

  return {
    id: intent.id,
    intentText: intent.text,
    profileCity: intent.profile.city,
    counts: {
      city: cityResults.length,
      openHoursIst: openResults.length,
      diet: dietResults.length,
      allergens: allergenResults.length,
      mcpSearchResults: mcpResults.length,
      cuisineProbe: probeResults?.length ?? null
    },
    cuisineProbe,
    matchingDishes: {
      candidates: matchingDishes,
      existsInDatabase: matchingDishes.length > 0,
      includedInMcpResult: matchingDishes.some(
        (dish) => dish.includedInMcpResult
      ),
      cutByTwoDishCompaction: matchingDishCutByCompaction
    }
  };
}

function safeDisplayText(value) {
  return String(value ?? '')
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'`]+/gi, '[REDACTED_MONGODB_URI]')
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
      '[REDACTED]'
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      '[REDACTED]'
    )
    .replace(
      /(^|[^\w])([\w-]*(?:api[_ -]?key|key|token)|authorization)\s*[:=]\s*["']?[^\s,;"'}]+/gi,
      '$1$2=[REDACTED]'
    );
}

function printReport(report) {
  console.log(`Intent ${report.id}: "${safeDisplayText(report.intentText)}"`);
  console.log(`  city (${safeDisplayText(report.profileCity)}): ${report.counts.city}`);
  console.log(`  open_hours (IST): ${report.counts.openHoursIst}`);
  console.log(`  diet: ${report.counts.diet}`);
  console.log(`  allergens: ${report.counts.allergens}`);
  console.log(`  MCP-equivalent search result count: ${report.counts.mcpSearchResults}`);
  if (report.cuisineProbe) {
    console.log(
      `  ${report.cuisineProbe.kind} "${safeDisplayText(report.cuisineProbe.value)}" passed as cuisine: ${report.counts.cuisineProbe}`
    );
  } else {
    console.log('  cuisine probe: no cuisine or dish phrase found in intent text');
  }
  console.log(
    `  text-matched dish candidates: database=${report.matchingDishes.existsInDatabase}; in MCP result=${report.matchingDishes.includedInMcpResult}; cut by two-dish compaction=${report.matchingDishes.cutByTwoDishCompaction}`
  );
  for (const dish of report.matchingDishes.candidates) {
    console.log(
      `    ${safeDisplayText(dish.name)}: in MCP result=${dish.includedInMcpResult}; MCP dish index=${dish.mcpDishIndex ?? 'n/a'}`
    );
  }
}

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required');
  }

  const intents = (await loadIntents()).filter((intent) =>
    INTENT_IDS.has(String(intent.id))
  );
  if (intents.length !== INTENT_IDS.size) {
    throw new Error('Expected eval intents 2 through 5');
  }

  await connectDB();
  try {
    const evaluationTime = new Date();
    const searchService = createRestaurantSearchService({
      RestaurantModel: Restaurant,
      DishModel: Dish,
      clock: () => evaluationTime
    });
    const dishes = await Dish.find({})
      .select('id name')
      .lean();
    console.log(
      `Open-hours evaluation time: ${evaluationTime.toLocaleString('en-GB', {
        timeZone: INDIA_TIME_ZONE
      })} ${INDIA_TIME_ZONE}`
    );

    for (const intent of intents) {
      const report = await inspectIntentSearch({
        intent,
        searchRestaurants: searchService.searchRestaurants,
        cuisines: CUISINES,
        dishes
      });
      printReport(report);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    await main();
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'Error';
    console.error(
      `Search diagnostics failed (${safeDisplayText(errorName)}); database details are not printed.`
    );
    process.exitCode = 1;
  }
}
