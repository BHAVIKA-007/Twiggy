import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import test from 'node:test';
import { createRestaurantsRouter } from '../src/routes/restaurants.js';

const restaurants = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url), 'utf8')
);
const dishes = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url), 'utf8')
);

function createTestApp(clock = () => new Date('2026-12-21T12:30:00.000Z')) {
  const RestaurantModel = {
    findOne: ({ id }) => ({
      lean: async () => {
        const restaurant = restaurants.find((entry) => entry.id === id);
        return restaurant ? { ...restaurant, _id: `mongo-${restaurant.id}` } : null;
      }
    }),
    find: ({ city }) => ({
      lean: async () =>
        restaurants
          .filter((restaurant) => restaurant.city === city)
          .map((restaurant) => ({ ...restaurant, _id: `mongo-${restaurant.id}` }))
    })
  };
  const DishModel = {
    find: (query) => ({
      lean: async () =>
        dishes.filter((dish) =>
          typeof query.restaurant_id === 'string'
            ? dish.restaurant_id === query.restaurant_id
            : query.restaurant_id.$in.includes(dish.restaurant_id)
        ).map((dish) => ({ ...dish, _id: `mongo-${dish.id}` }))
    })
  };
  const app = express();

  app.use(
    '/restaurants',
    createRestaurantsRouter({ RestaurantModel, DishModel, clock })
  );
  return app;
}

const app = createTestApp();

async function search(query) {
  return request(app).get('/restaurants').query(query);
}

test('GET /restaurants filters by cuisine', async () => {
  const response = await search({ city: 'Bengaluru', cuisine: 'South Indian' });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  assert.ok(response.body.every((restaurant) => restaurant.cuisine === 'South Indian'));
});

test('GET /restaurants omits descriptions and MongoDB _id fields', async () => {
  const response = await search({ city: 'Bengaluru' });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  for (const restaurant of response.body) {
    assert.equal(Object.hasOwn(restaurant, 'description'), false);
    assert.equal(Object.hasOwn(restaurant, '_id'), false);
    for (const dish of restaurant.dishes) {
      assert.equal(Object.hasOwn(dish, '_id'), false);
    }
  }
});

test('GET /restaurants filters dishes to vegetarian when veg=true', async () => {
  const response = await search({ city: 'Bengaluru', veg: true });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  assert.ok(
    response.body.every((restaurant) =>
      restaurant.dishes.every((dish) => dish.veg_type === 'veg')
    )
  );
});

test('GET /restaurants leaves dish types unrestricted when veg=false', async () => {
  const response = await search({ city: 'Bengaluru', veg: false });
  const resultDishes = response.body.flatMap((restaurant) => restaurant.dishes);

  assert.equal(response.status, 200);
  assert.ok(resultDishes.some((dish) => dish.veg_type !== 'veg'));
});

test('GET /restaurants applies maxPrice to dish prices', async () => {
  const response = await search({ city: 'Bengaluru', maxPrice: 150 });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  assert.ok(
    response.body.every((restaurant) =>
      restaurant.dishes.every((dish) => dish.price <= 150)
    )
  );
});

test('GET /restaurants filters by minimum restaurant rating', async () => {
  const response = await search({ city: 'Bengaluru', minRating: 4.7 });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  assert.ok(response.body.every((restaurant) => restaurant.rating >= 4.7));
});

test('GET /restaurants applies maxEta to dish ETAs', async () => {
  const response = await search({
    city: 'Bengaluru',
    maxEta: 30,
    lat: 13.04221,
    lng: 77.61355
  });

  assert.equal(response.status, 200);
  assert.ok(response.body.length > 0);
  assert.ok(
    response.body.every((restaurant) =>
      restaurant.dishes.every((dish) => dish.eta_minutes <= 30)
    )
  );
});

test('GET /restaurants combines restaurant and dish filters', async () => {
  const response = await search({
    city: 'Bengaluru',
    cuisine: 'South Indian',
    veg: true,
    maxPrice: 343,
    minRating: 4.7,
    maxEta: 25,
    lat: 13,
    lng: 77.6
  });

  assert.equal(response.status, 200);
  assert.ok(response.body.some((restaurant) => restaurant.id === 'R001'));
  const result = response.body.find((restaurant) => restaurant.id === 'R001');
  assert.ok(
    result.dishes.every(
      (dish) =>
        dish.veg_type === 'veg' &&
        dish.price <= 343 &&
        dish.eta_minutes <= 25
    )
  );
});

test('GET /restaurants returns HTTP 400 for invalid or incomplete query input', async () => {
  const missingCity = await search({});
  const unpairedLocation = await search({ city: 'Bengaluru', lat: 13 });
  const invalidFilter = await search({ city: 'Bengaluru', maxPrice: 'not-a-number' });

  assert.equal(missingCity.status, 400);
  assert.equal(unpairedLocation.status, 400);
  assert.equal(invalidFilter.status, 400);
});

test('GET /restaurants returns an empty array when no dishes match', async () => {
  const response = await search({ city: 'Bengaluru', maxPrice: 0 });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, []);
});

test('GET /restaurants calculates a hand-checked dish ETA', async () => {
  const response = await search({
    city: 'Bengaluru',
    veg: true,
    maxPrice: 343,
    maxEta: 25,
    lat: 13,
    lng: 77.6
  });
  const restaurant = response.body.find((entry) => entry.id === 'R001');
  const dish = restaurant.dishes.find((entry) => entry.id === 'D0001');

  assert.equal(response.status, 200);
  assert.equal(dish.prep_minutes, 10);
  assert.equal(dish.eta_minutes, 25);
});

test('GET /restaurants uses the city coordinate average when location is omitted', async () => {
  const response = await search({
    city: 'Bengaluru',
    veg: true,
    maxPrice: 343,
    maxEta: 37
  });
  const restaurant = response.body.find((entry) => entry.id === 'R001');
  const dish = restaurant.dishes.find((entry) => entry.id === 'D0001');

  assert.equal(dish.eta_minutes, 37);
});

test('GET /restaurants labels results from the dataset open flag', async () => {
  const response = await search({ city: 'Bengaluru' });
  const closedRestaurant = response.body.find((restaurant) => restaurant.id === 'R013');

  assert.equal(closedRestaurant.is_open, false);
  assert.equal(closedRestaurant.status, 'closed');
  assert.ok(response.body.some((restaurant) => restaurant.status === 'open'));
});

test('GET /restaurants/:id/menu returns a restaurant and its dishes without description', async () => {
  const response = await request(app).get('/restaurants/R001/menu');

  assert.equal(response.status, 200);
  assert.equal(response.body.restaurant.id, 'R001');
  assert.equal(response.body.restaurant.status, 'open');
  assert.equal(response.body.dishes.length, 25);
  assert.equal(Object.hasOwn(response.body.restaurant, 'description'), false);
  assert.equal(Object.hasOwn(response.body.restaurant, '_id'), false);
  assert.ok(response.body.dishes.every((dish) => !Object.hasOwn(dish, '_id')));
});

test('GET /restaurants/:id/menu returns 404 for an unknown valid ID', async () => {
  const response = await request(app).get('/restaurants/R999/menu');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, { error: 'Restaurant not found' });
});

test('GET /restaurants/:id/menu returns 400 for a malformed ID', async () => {
  const response = await request(app).get('/restaurants/restaurant-1/menu');

  assert.equal(response.status, 400);
  assert.deepEqual(response.body, { error: 'Invalid restaurant ID' });
});

test('GET /restaurants/:id/menu includes a closed restaurant menu and status', async () => {
  const response = await request(app).get('/restaurants/R013/menu');

  assert.equal(response.status, 200);
  assert.equal(response.body.restaurant.is_open, false);
  assert.equal(response.body.restaurant.status, 'closed');
  assert.equal(response.body.dishes.length, 25);
  assert.equal(Object.hasOwn(response.body.restaurant, 'description'), false);
  assert.equal(Object.hasOwn(response.body.restaurant, '_id'), false);
  assert.ok(response.body.dishes.every((dish) => !Object.hasOwn(dish, '_id')));
});

test('search and menu statuses honor regular and overnight opening boundaries', async () => {
  const cases = [
    {
      id: 'R001',
      city: 'Bengaluru',
      instant: '2026-12-21T04:30:00.000Z',
      expected: 'open'
    },
    {
      id: 'R001',
      city: 'Bengaluru',
      instant: '2026-12-21T17:30:00.000Z',
      expected: 'closed'
    },
    {
      id: 'R010',
      city: 'Hyderabad',
      instant: '2026-12-21T12:30:00.000Z',
      expected: 'open'
    },
    {
      id: 'R010',
      city: 'Hyderabad',
      instant: '2026-12-21T20:30:00.000Z',
      expected: 'closed'
    }
  ];

  for (const scenario of cases) {
    const scenarioApp = createTestApp(() => new Date(scenario.instant));
    const searchResponse = await request(scenarioApp)
      .get('/restaurants')
      .query({ city: scenario.city });
    const menuResponse = await request(scenarioApp).get(
      `/restaurants/${scenario.id}/menu`
    );
    const searchResult = searchResponse.body.find(
      (restaurant) => restaurant.id === scenario.id
    );

    assert.equal(searchResult.status, scenario.expected);
    assert.equal(menuResponse.body.restaurant.status, scenario.expected);
  }
});

test('search and menu statuses remain closed when is_open is false', async () => {
  const scenarioApp = createTestApp(() => new Date('2026-12-21T06:30:00.000Z'));
  const searchResponse = await request(scenarioApp)
    .get('/restaurants')
    .query({ city: 'Bengaluru' });
  const menuResponse = await request(scenarioApp).get('/restaurants/R013/menu');
  const searchResult = searchResponse.body.find(
    (restaurant) => restaurant.id === 'R013'
  );

  assert.equal(searchResult.status, 'closed');
  assert.equal(menuResponse.body.restaurant.status, 'closed');
});
