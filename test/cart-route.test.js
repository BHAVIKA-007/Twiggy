import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import request from 'supertest';
import { createCartRouter } from '../src/routes/cart.js';
import { hashToken } from '../src/services/auth.js';

const tokens = {
  U001: 'cart-token-one',
  U002: 'cart-token-two'
};
const users = Object.entries(tokens).map(([id, token]) => ({
  _id: id,
  email: `${id.toLowerCase()}@example.test`,
  passwordHash: 'secret-password-hash',
  token,
  tokenHash: hashToken(token),
  tokenExpiresAt: new Date(Date.now() + 60_000),
  diet: 'veg',
  allergens: [],
  city: 'Bengaluru',
  budget: 500
}));

function query(resolve) {
  return { lean: async () => resolve() };
}

function createFixture() {
  const calls = [];
  const UserModel = {
    findOne: (filter) =>
      query(
        () =>
          users.find(
            (user) =>
              user.tokenHash === filter.tokenHash &&
              user.tokenExpiresAt > filter.tokenExpiresAt.$gt
          ) || null
      )
  };
  const app = express();
  app.use(
    '/api/cart',
    createCartRouter({
      UserModel,
      viewCartService: async (userId) => {
        calls.push(userId);
        return {
          userId,
          restaurant: {
            id: `R${userId.slice(-3)}`,
            name: `Restaurant for ${userId}`,
            status: 'open',
            description: 'must-not-leak',
            token: 'must-not-leak'
          },
          items: [
            {
              dishId: `dish-${userId}`,
              name: `Dish for ${userId}`,
              quantity: 2,
              unitPrice: 75,
              lineTotal: 150,
              tokenHash: 'must-not-leak'
            }
          ],
          excludeAllergens: ['peanut'],
          maxTotal: 400,
          conflicts: [
            {
              dishId: `conflict-${userId}`,
              name: `Conflict for ${userId}`,
              quantity: 1,
              allergens: ['peanut'],
              token: 'must-not-leak'
            }
          ],
          subtotal: 150,
          total: 150,
          token: 'must-not-leak',
          tokenHash: 'must-not-leak'
        };
      }
    })
  );
  return { app, calls };
}

test('GET /api/cart requires a valid bearer token', async () => {
  const { app } = createFixture();

  assert.equal((await request(app).get('/api/cart')).status, 401);
  assert.equal(
    (await request(app).get('/api/cart').set('Authorization', 'Bearer invalid'))
      .status,
    401
  );
});

test('GET /api/cart returns only the authenticated user cart without secrets', async () => {
  const { app, calls } = createFixture();

  const response = await request(app)
    .get('/api/cart?userId=U002')
    .set('Authorization', `Bearer ${tokens.U001}`);

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['U001']);
  assert.deepEqual(response.body, {
    restaurant: {
      id: 'R001',
      name: 'Restaurant for U001',
      status: 'open'
    },
    items: [
      {
        dishId: 'dish-U001',
        name: 'Dish for U001',
        quantity: 2,
        unitPrice: 75,
        lineTotal: 150
      }
    ],
    excludeAllergens: ['peanut'],
    maxTotal: 400,
    conflicts: [
      {
        dishId: 'conflict-U001',
        name: 'Conflict for U001',
        quantity: 1,
        allergens: ['peanut']
      }
    ],
    subtotal: 150,
    total: 150
  });
  assert.doesNotMatch(
    response.text,
    /must-not-leak|tokenHash|passwordHash|description/
  );
});

test('GET /api/cart isolates carts between authenticated users', async () => {
  const { app, calls } = createFixture();

  const firstUser = await request(app)
    .get('/api/cart')
    .set('Authorization', `Bearer ${tokens.U001}`);
  const secondUser = await request(app)
    .get('/api/cart')
    .set('Authorization', `Bearer ${tokens.U002}`);

  assert.equal(firstUser.body.items[0].dishId, 'dish-U001');
  assert.equal(secondUser.body.items[0].dishId, 'dish-U002');
  assert.deepEqual(calls, ['U001', 'U002']);
});
