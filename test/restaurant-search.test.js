import assert from 'node:assert/strict';
import test from 'node:test';
import { createRestaurantSearchService } from '../src/services/restaurant-search.js';

const restaurants = [
  {
    id: 'R001',
    name: 'Spice House 7',
    city: 'Pune',
    cuisine: 'North Indian',
    description: 'Never return this field.',
    lat: 18.5,
    lng: 73.8,
    rating: 4.5,
    open_hours: '00:00-23:59',
    is_open: true,
    price_band: 2
  },
  {
    id: 'R002',
    name: 'Coastal Cafe',
    city: 'Pune',
    cuisine: 'South Indian',
    description: 'Also private.',
    lat: 18.51,
    lng: 73.81,
    rating: 4.2,
    open_hours: '00:00-23:59',
    is_open: true,
    price_band: 2
  },
  {
    id: 'R003',
    name: 'Mumbai Spice House',
    city: 'Mumbai',
    cuisine: 'North Indian',
    description: 'Outside the requested city.',
    lat: 19,
    lng: 72.8,
    rating: 4.4,
    open_hours: '00:00-23:59',
    is_open: true,
    price_band: 2
  }
];

const dishes = [
  {
    id: 'D001',
    restaurant_id: 'R001',
    name: 'Paneer Biryani',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 4,
    allergens: [],
    price: 180,
    prep_minutes: 15,
    rating: 4
  },
  {
    id: 'D002',
    restaurant_id: 'R001',
    name: 'Veg Thali',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 2,
    allergens: [],
    price: 200,
    prep_minutes: 15,
    rating: 4
  },
  {
    id: 'D003',
    restaurant_id: 'R001',
    name: 'Veg Pepper Fry',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 3,
    allergens: [],
    price: 160,
    prep_minutes: 12,
    rating: 4
  },
  {
    id: 'D004',
    restaurant_id: 'R001',
    name: 'Peanut Chutney',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 3,
    allergens: ['peanut'],
    price: 80,
    prep_minutes: 5,
    rating: 4
  },
  {
    id: 'D005',
    restaurant_id: 'R001',
    name: 'Chicken Curry',
    veg_type: 'nonveg',
    jain_friendly: false,
    spice_level: 3,
    allergens: [],
    price: 250,
    prep_minutes: 20,
    rating: 4
  },
  {
    id: 'D006',
    restaurant_id: 'R002',
    name: 'South Veg Thali',
    veg_type: 'veg',
    jain_friendly: true,
    spice_level: 2,
    allergens: [],
    price: 190,
    prep_minutes: 15,
    rating: 4
  }
];

function fixtureModel(rows, selectRows) {
  return {
    find(query) {
      return {
        lean: async () => selectRows(query, rows)
      };
    }
  };
}

const searchRestaurants = createRestaurantSearchService({
  RestaurantModel: fixtureModel(
    restaurants,
    (query, rows) => rows.filter((restaurant) => restaurant.city === query.city)
  ),
  DishModel: fixtureModel(dishes, (query, rows) => {
    const restaurantIds = new Set(query.restaurant_id.$in);
    return rows.filter((dish) => restaurantIds.has(dish.restaurant_id));
  }),
  clock: () => new Date('2026-12-24T05:30:00.000Z')
}).searchRestaurants;

const user = {
  city: 'Pune',
  diet: 'veg',
  allergens: ['peanut']
};

test('free-text search partially matches dish names and restaurant names', async () => {
  const dishMatches = await searchRestaurants(
    { city: 'Pune', query: 'paneer bir' },
    { user }
  );
  assert.deepEqual(
    dishMatches.map(({ id, dishes: matchingDishes }) => ({
      id,
      dishes: matchingDishes.map(({ id: dishId }) => dishId)
    })),
    [{ id: 'R001', dishes: ['D001'] }]
  );

  const restaurantMatches = await searchRestaurants(
    { city: 'Pune', query: 'HOUSE 7' },
    { user }
  );
  assert.equal(restaurantMatches.length, 1);
  assert.equal(restaurantMatches[0].id, 'R001');
  assert.deepEqual(
    restaurantMatches[0].dishes.map(({ id }) => id),
    ['D001', 'D002', 'D003']
  );
  assert.equal(Object.hasOwn(restaurantMatches[0], 'description'), false);
});

test('free-text and cuisine filters partially match cuisine case-insensitively', async () => {
  const textMatches = await searchRestaurants(
    { city: 'Pune', query: 'south' },
    { user }
  );
  assert.deepEqual(
    textMatches.map(({ id, dishes: matchingDishes }) => ({
      id,
      dishIds: matchingDishes.map(({ id: dishId }) => dishId)
    })),
    [{ id: 'R002', dishIds: ['D006'] }]
  );

  const cuisineMatches = await searchRestaurants(
    { city: 'Pune', cuisine: 'NORTH' },
    { user }
  );
  assert.deepEqual(cuisineMatches.map(({ id }) => id), ['R001']);
});

test('spice bounds are inclusive and profile diet/allergen filters remain enforced', async () => {
  const results = await searchRestaurants(
    {
      city: 'Pune',
      cuisine: 'north',
      minSpice: 2,
      maxSpice: 3
    },
    { user }
  );
  assert.deepEqual(
    results[0].dishes.map(({ id }) => id),
    ['D002', 'D003']
  );
  assert.ok(
    results.every((restaurant) =>
      restaurant.dishes.every(
        (dish) =>
          dish.spice_level >= 2 &&
          dish.spice_level <= 3 &&
          dish.veg_type === 'veg' &&
          !dish.allergens.includes('peanut')
      )
    )
  );
  assert.deepEqual(
    await searchRestaurants({ city: 'Pune', query: 'spice' }, { user }).then(
      (matches) => matches.map(({ id }) => id)
    ),
    ['R001']
  );
});
