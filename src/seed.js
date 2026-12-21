import 'dotenv/config';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { connectDB } from './db.js';
import Dish from './models/dish.js';
import Restaurant from './models/restaurant.js';

const dataDirectory = new URL('../data/twiggy_genie_v1/', import.meta.url);

async function readDataset(filename) {
  const contents = await readFile(new URL(filename, dataDirectory), 'utf8');
  return JSON.parse(contents);
}

export async function validateRows(Model, rows, source) {
  const accepted = [];
  const rejected = [];
  const seenIds = new Set();

  for (const [index, row] of rows.entries()) {
    const id = row && typeof row === 'object' ? row.id : undefined;
    if (id !== undefined && seenIds.has(id)) {
      rejected.push({
        source,
        rowNumber: index + 1,
        id,
        reason: 'duplicate id within dataset'
      });
      continue;
    }
    if (id !== undefined) seenIds.add(id);

    try {
      await new Model(row).validate();
      accepted.push({ row, index });
    } catch (error) {
      rejected.push({
        source,
        rowNumber: index + 1,
        id,
        reason: error.message
      });
    }
  }

  return { accepted, rejected };
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[redacted MongoDB URI]');
}

async function upsertRows(Model, entries, source, rejected) {
  if (entries.length === 0) return;

  const operations = entries.map(({ row }) => ({
    replaceOne: {
      filter: { id: row.id },
      replacement: row,
      upsert: true
    }
  }));

  try {
    await Model.bulkWrite(operations, { ordered: false });
  } catch (error) {
    if (!Array.isArray(error.writeErrors) || error.writeErrors.length === 0) {
      throw error;
    }

    for (const writeError of error.writeErrors) {
      const index = writeError.index;
      const entry = entries[index];
      if (!entry) throw error;

      rejected.push({
        source,
        rowNumber: entry.index + 1,
        id: entry.row.id,
        reason: safeErrorMessage(writeError.err || writeError)
      });
    }
  }
}

function reportRejectedRows(rejected) {
  if (rejected.length === 0) {
    console.log('Rejected rows: none');
    return;
  }

  console.error(`Rejected rows (${rejected.length}):`);
  for (const row of rejected) {
    console.error(
      `- ${row.source}[${row.rowNumber}] id=${row.id ?? '(missing)'}: ${row.reason}`
    );
  }
}

async function seed() {
  const restaurants = await readDataset('restaurants.json');
  const dishes = await readDataset('dishes.json');
  await connectDB();

  try {
    await Promise.all([Restaurant.init(), Dish.init()]);

    const rejected = [];
    const restaurantResult = await validateRows(
      Restaurant,
      restaurants,
      'restaurants.json'
    );
    rejected.push(...restaurantResult.rejected);
    await upsertRows(
      Restaurant,
      restaurantResult.accepted,
      'restaurants.json',
      rejected
    );

    const persistedRestaurantIds = new Set(
      await Restaurant.distinct(
        'id',
        { id: { $in: restaurantResult.accepted.map(({ row }) => row.id) } }
      )
    );

    const dishResult = await validateRows(Dish, dishes, 'dishes.json');
    rejected.push(...dishResult.rejected);

    const seedableDishes = [];
    for (const entry of dishResult.accepted) {
      if (!persistedRestaurantIds.has(entry.row.restaurant_id)) {
        rejected.push({
          source: 'dishes.json',
          rowNumber: entry.index + 1,
          id: entry.row.id,
          reason: `restaurant_id ${entry.row.restaurant_id} does not resolve to a seeded restaurant`
        });
      } else {
        seedableDishes.push(entry);
      }
    }
    await upsertRows(Dish, seedableDishes, 'dishes.json', rejected);

    const [restaurantCount, dishCount, restaurantIds, storedDishes] =
      await Promise.all([
        Restaurant.countDocuments(),
        Dish.countDocuments(),
        Restaurant.distinct('id'),
        Dish.find({}, { id: 1, restaurant_id: 1 }).lean()
      ]);
    const restaurantIdSet = new Set(restaurantIds);
    const orphanDishes = storedDishes.filter(
      (dish) => !restaurantIdSet.has(dish.restaurant_id)
    );

    console.log(
      `Database counts: restaurants=${restaurantCount} (expected ${restaurants.length}), ` +
        `dishes=${dishCount} (expected ${dishes.length}), orphan dishes=${orphanDishes.length}`
    );
    reportRejectedRows(rejected);
    if (orphanDishes.length > 0) {
      console.error(
        `Orphan dishes (${orphanDishes.length}): ${orphanDishes.map(({ id }) => id).join(', ')}`
      );
    }

    if (
      rejected.length > 0 ||
      restaurantCount !== restaurants.length ||
      dishCount !== dishes.length ||
      orphanDishes.length > 0
    ) {
      process.exitCode = 1;
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed().catch((error) => {
    console.error(`Seed failed: ${safeErrorMessage(error)}`);
    process.exitCode = 1;
  });
}
