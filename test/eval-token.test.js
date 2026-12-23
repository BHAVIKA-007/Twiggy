import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import test from 'node:test';
import request from 'supertest';
import { createAuthMiddleware, hashToken } from '../src/services/auth.js';
import { createEvalRouter } from '../src/routes/eval.js';
import { createCartService } from '../src/services/cart.js';
import { createOrderService } from '../src/services/order.js';
import {
  DEFAULT_EVAL_BUDGET,
  validateEvalProfile
} from '../src/services/profile-validation.js';

const intents = JSON.parse(
  await readFile(
    new URL('../data/twiggy_genie_v1/intents.json', import.meta.url),
    'utf8'
  )
);
const restaurants = JSON.parse(
  await readFile(
    new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url),
    'utf8'
  )
);
const cities = [...new Set(restaurants.map((restaurant) => restaurant.city))];
const baseProfile = {
  diet: 'veg',
  allergens: [],
  city: 'Bengaluru'
};

function query(resolve) {
  return {
    lean() {
      return Promise.resolve(resolve());
    }
  };
}

function createFixture() {
  const state = { users: new Map(), nextId: 1 };
  const UserModel = {
    create: async (profile) => {
      const user = { ...profile, _id: `E${state.nextId++}` };
      state.users.set(user._id, user);
      return user;
    },
    findByIdAndUpdate: (id, update) =>
      query(() => {
        const user = state.users.get(String(id));
        if (!user) return null;
        Object.assign(user, update.$set);
        return user;
      }),
    findById: (id) => query(() => state.users.get(String(id)) || null),
    findOne: (filter) =>
      query(() => {
        const user = [...state.users.values()].find(
          (candidate) =>
            candidate.tokenHash === filter.tokenHash &&
            candidate.tokenExpiresAt > filter.tokenExpiresAt.$gt
        );
        return user || null;
      })
  };
  const RestaurantModel = {
    distinct: async () => cities
  };
  const app = express();
  const authMiddleware = createAuthMiddleware({ UserModel });

  app.use(express.json());
  app.use('/api/eval', createEvalRouter({ UserModel, RestaurantModel }));
  app.get('/protected', authMiddleware, (request, response) => {
    return response.status(200).json({
      userId: request.authenticatedUser._id,
      address: request.authenticatedUser.address,
      hasEmail: request.authenticatedUser.email !== undefined
    });
  });

  return { app, state, UserModel };
}

function createEvalOrderServices(UserModel) {
  const now = new Date('2026-12-22T05:30:00.000Z');
  const restaurant = {
    id: 'R001',
    name: 'Test Restaurant',
    city: 'Bengaluru',
    lat: 13,
    lng: 77.6,
    is_open: true,
    open_hours: '00:00-23:59'
  };
  const dish = {
    id: 'D0001',
    name: 'Veg item',
    restaurant_id: restaurant.id,
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 300,
    prep_minutes: 10
  };
  const state = {
    carts: new Map(),
    confirmations: new Map(),
    orders: [],
    nextCartId: 1
  };
  const clone = (value) =>
    value === undefined ? undefined : structuredClone(value);
  const restaurantsById = new Map([[restaurant.id, restaurant]]);
  const dishesById = new Map([[dish.id, dish]]);
  const RestaurantModel = {
    findOne: ({ id }) => query(() => clone(restaurantsById.get(id) || null)),
    find: ({ city }) =>
      query(() =>
        [...restaurantsById.values()].filter((item) => item.city === city).map(clone)
      )
  };
  const DishModel = {
    findOne: ({ id }) => query(() => clone(dishesById.get(id) || null)),
    find: ({ id: { $in: ids } }) =>
      query(() =>
        [...dishesById.values()]
          .filter((item) => ids.includes(item.id))
          .map(clone)
      )
  };
  const CartModel = {
    findOne: ({ userId }) =>
      query(() => clone(state.carts.get(String(userId)) || null)),
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const userId = String(filter.userId);
        const current = state.carts.get(userId);
        if (filter._id !== undefined && String(current?._id) !== String(filter._id)) {
          return null;
        }
        for (const key of [
          'restaurantId',
          'maxTotal',
          'items',
          'excludeAllergens'
        ]) {
          if (
            filter[key] !== undefined &&
            JSON.stringify(current?.[key]) !== JSON.stringify(filter[key])
          ) {
            return null;
          }
        }

        const saved = {
          ...(current || { _id: `C${state.nextCartId++}` }),
          ...clone(update.$set)
        };
        state.carts.set(userId, saved);
        return clone(saved);
      })
  };
  const OrderConfirmationModel = {
    create: async (confirmation) => {
      const saved = {
        _id: `CONF-${confirmation.confirmationId}`,
        ...clone(confirmation)
      };
      state.confirmations.set(saved.confirmationId, saved);
      return clone(saved);
    },
    findOne: ({ confirmationId }) =>
      query(() => clone(state.confirmations.get(confirmationId) || null)),
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const current = state.confirmations.get(filter.confirmationId);
        if (
          !current ||
          String(current.userId) !== String(filter.userId) ||
          current.cartFingerprint !== filter.cartFingerprint ||
          current.expiresAt <= filter.expiresAt.$gt ||
          current.usedAt !== null
        ) {
          return null;
        }
        const saved = { ...current, ...clone(update.$set) };
        state.confirmations.set(saved.confirmationId, saved);
        return clone(saved);
      })
  };
  const OrderModel = {
    create: async (order) => {
      const saved = { _id: `O${state.orders.length + 1}`, ...clone(order) };
      state.orders.push(saved);
      return clone(saved);
    },
    deleteOne: async ({ _id, confirmationId, userId }) => {
      const index = state.orders.findIndex(
        (order) =>
          order._id === _id &&
          order.confirmationId === confirmationId &&
          String(order.userId) === String(userId)
      );
      if (index === -1) return { deletedCount: 0 };
      state.orders.splice(index, 1);
      return { deletedCount: 1 };
    }
  };
  const cartService = createCartService({
    CartModel,
    DishModel,
    RestaurantModel,
    UserModel,
    clock: () => new Date(now)
  });
  const orderService = createOrderService({
    CartModel,
    DishModel,
    OrderModel,
    OrderConfirmationModel,
    RestaurantModel,
    UserModel,
    clock: () => new Date(now)
  });

  return { cartService, orderService, state };
}

test('eval profiles accept all intent profiles and default missing budgets to 500', () => {
  assert.equal(intents.length, 40);

  for (const intent of intents) {
    const parsed = validateEvalProfile(intent.profile, cities);
    assert.equal(parsed.success, true, `intent ${intent.id} should be valid`);
    assert.equal(
      parsed.data.budget,
      intent.profile.budget === undefined
        ? DEFAULT_EVAL_BUDGET
        : intent.profile.budget,
      `intent ${intent.id} budget`
    );
  }

  assert.equal(DEFAULT_EVAL_BUDGET, 500);
});

test('POST /api/eval/token creates fresh users with default addresses for every diet', async () => {
  const { app, state } = createFixture();

  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
    const response = await request(app)
      .post('/api/eval/token')
      .send({ ...baseProfile, diet, budget: 500 });

    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(response.body), ['token']);
    assert.match(response.body.token, /^[a-f0-9]{64}$/);
    const user = [...state.users.values()].at(-1);
    assert.equal(user.diet, diet);
    assert.equal(user.address, `Default delivery address, ${baseProfile.city}`);
    assert.equal(user.email, undefined);
    assert.equal(user.passwordHash, undefined);
    assert.equal(user.tokenHash, hashToken(response.body.token));
  }

  assert.equal(state.users.size, 4);
  assert.equal(new Set([...state.users.keys()]).size, 4);
});

test('each eval token authenticates as its newly created user', async () => {
  const { app, state } = createFixture();
  const first = await request(app).post('/api/eval/token').send(baseProfile);
  const second = await request(app).post('/api/eval/token').send(baseProfile);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(first.body.token, second.body.token);
  assert.equal(state.users.size, 2);

  const authenticated = await request(app)
    .get('/protected')
    .set('Authorization', `Bearer ${second.body.token}`);
  assert.equal(authenticated.status, 200);
  assert.deepEqual(authenticated.body, {
    userId: 'E2',
    address: `Default delivery address, ${baseProfile.city}`,
    hasEmail: false
  });
});

test('eval users can preview and place an order without profile changes', async () => {
  const { app, state, UserModel } = createFixture();
  const response = await request(app)
    .post('/api/eval/token')
    .send({ ...baseProfile, budget: 500 });

  assert.equal(response.status, 200);
  const user = [...state.users.values()][0];
  assert.equal(user.address, `Default delivery address, ${baseProfile.city}`);
  const originalProfile = {
    address: user.address,
    diet: user.diet,
    allergens: [...user.allergens],
    city: user.city,
    budget: user.budget
  };

  const { cartService, orderService, state: orderState } =
    createEvalOrderServices(UserModel);
  await cartService.addToCart(user._id, 'D0001', 1);
  const preview = await orderService.previewOrder(user._id);
  const placed = await orderService.placeOrder(user._id, preview.confirmationId);

  assert.equal(placed.status, 'PLACED');
  assert.equal(placed.total, 300);
  assert.equal(orderState.orders.length, 1);
  assert.deepEqual(
    {
      address: user.address,
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
      budget: user.budget
    },
    originalProfile
  );
});

test('eval token rejects invalid profiles without creating users', async () => {
  const { app, state } = createFixture();

  for (const profile of [
    { ...baseProfile, diet: 'carnivore' },
    { ...baseProfile, allergens: ['unknown'] },
    { ...baseProfile, city: 'Unknown City' },
    { ...baseProfile, budget: -1 },
    { ...baseProfile, email: 'not-allowed@example.com' },
    { ...baseProfile, address: 'Client-provided address is not accepted' }
  ]) {
    const response = await request(app).post('/api/eval/token').send(profile);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'Invalid profile');
  }

  assert.equal(state.users.size, 0);
});
