import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectIntentSearch,
  findCuisineProbe
} from '../scripts/debug-search.js';
import {
  createRestaurantSearchService,
  CUISINES
} from '../src/services/restaurant-search.js';

function fixtureModel(rows, selectRows) {
  return {
    find(query) {
      const matches = selectRows(query, rows);
      return { lean: async () => matches };
    }
  };
}

function makeSearchService(restaurants, dishes) {
  return createRestaurantSearchService({
    RestaurantModel: fixtureModel(
      restaurants,
      (query, rows) => rows.filter((restaurant) => restaurant.city === query.city)
    ),
    DishModel: fixtureModel(dishes, (query, rows) => {
      const restaurantIds = new Set(query.restaurant_id.$in);
      return rows.filter((dish) => restaurantIds.has(dish.restaurant_id));
    }),
    clock: () => new Date('2026-12-23T06:30:00.000Z')
  }).searchRestaurants;
}

function restaurant(id, city, cuisine, isOpen = true) {
  return {
    id,
    name: id,
    city,
    cuisine,
    lat: 18.5,
    lng: 73.8,
    rating: 4.2,
    open_hours: '09:00-21:00',
    is_open: isOpen,
    price_band: 2
  };
}

function dish(id, restaurantId, name, vegType, allergens = []) {
  return {
    id,
    restaurant_id: restaurantId,
    name,
    veg_type: vegType,
    jain_friendly: vegType === 'veg',
    spice_level: 2,
    allergens,
    price: 180,
    prep_minutes: 15,
    rating: 4
  };
}

test('debug search reports staged filters and a dish hidden by model compaction', async () => {
  const restaurants = [
    restaurant('R1', 'Pune', 'Biryani'),
    restaurant('R2', 'Pune', 'Biryani', false)
  ];
  const dishes = [
    dish('D1', 'R1', 'Aloo Paratha', 'veg'),
    dish('D2', 'R1', 'Vegetable Rice', 'veg'),
    dish('D3', 'R1', 'Paneer Biryani', 'veg'),
    dish('D4', 'R2', 'Paneer Biryani', 'veg')
  ];
  const intent = {
    id: 5,
    text: 'order 10 paneer biryanis for the office',
    profile: { city: 'Pune', diet: 'veg', allergens: [], budget: 400 }
  };

  const report = await inspectIntentSearch({
    intent,
    searchRestaurants: makeSearchService(restaurants, dishes),
    cuisines: CUISINES,
    dishes
  });

  assert.deepEqual(report.counts, {
    city: 2,
    openHoursIst: 1,
    diet: 1,
    allergens: 1,
    mcpSearchResults: 1,
    cuisineProbe: 1
  });
  assert.deepEqual(report.cuisineProbe, {
    kind: 'cuisine',
    value: 'Biryani'
  });
  assert.deepEqual(report.matchingDishes, {
    candidates: [
      {
        id: 'D3',
        name: 'Paneer Biryani',
        includedInMcpResult: true,
        mcpDishIndex: 2,
        cutByTwoDishCompaction: true
      },
      {
        id: 'D4',
        name: 'Paneer Biryani',
        includedInMcpResult: false,
        mcpDishIndex: null,
        cutByTwoDishCompaction: false
      }
    ],
    existsInDatabase: true,
    includedInMcpResult: true,
    cutByTwoDishCompaction: true
  });
});

test('dish text passed as cuisine is exact-matched, while allergens can remove it', async () => {
  const restaurants = [restaurant('R3', 'Chennai', 'Seafood')];
  const dishes = [
    dish('D5', 'R3', 'Prawn Curry', 'nonveg', ['shellfish'])
  ];
  const intent = {
    id: 3,
    text: 'I want prawn curry',
    profile: {
      city: 'Chennai',
      diet: 'nonveg',
      allergens: ['shellfish']
    }
  };

  const report = await inspectIntentSearch({
    intent,
    searchRestaurants: makeSearchService(restaurants, dishes),
    cuisines: CUISINES,
    dishes
  });

  assert.deepEqual(report.counts, {
    city: 1,
    openHoursIst: 1,
    diet: 1,
    allergens: 0,
    mcpSearchResults: 0,
    cuisineProbe: 0
  });
  assert.deepEqual(report.cuisineProbe, {
    kind: 'dish',
    value: 'Prawn Curry',
    dishId: 'D5'
  });
  assert.deepEqual(report.matchingDishes, {
    candidates: [
      {
        id: 'D5',
        name: 'Prawn Curry',
        includedInMcpResult: false,
        mcpDishIndex: null,
        cutByTwoDishCompaction: false
      }
    ],
    existsInDatabase: true,
    includedInMcpResult: false,
    cutByTwoDishCompaction: false
  });
});

test('debug search skips a cuisine probe when the text names no cuisine or dish', () => {
  assert.equal(
    findCuisineProbe('something nice', CUISINES, [
      dish('D6', 'R4', 'Paneer Biryani', 'veg')
    ]),
    null
  );
});
