import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import request from 'supertest';
import { createAuthMiddleware, hashToken, TOKEN_TTL_MS } from '../src/services/auth.js';
import { createAuthRouter } from '../src/routes/auth.js';
import { createProfileRouter } from '../src/routes/profile.js';

const cities = ['Bengaluru', 'Mumbai'];
const validProfile = {
  address: '12 Example Road',
  diet: 'veg',
  allergens: [],
  city: 'Bengaluru',
  budget: 500
};

function query(resolve) {
  return {
    select() {
      return this;
    },
    lean() {
      return Promise.resolve(resolve());
    }
  };
}

function createFixture() {
  const state = {
    users: new Map(),
    nextId: 1,
    now: new Date('2026-12-22T05:30:00.000Z')
  };
  const UserModel = {
    create: async (user) => {
      const duplicate = [...state.users.values()].some(
        (stored) => stored.email === user.email
      );
      if (duplicate) {
        const error = new Error('Duplicate email');
        error.code = 11000;
        error.keyPattern = { email: 1 };
        throw error;
      }

      const created = { ...user, _id: `U${state.nextId++}` };
      state.users.set(created._id, created);
      return created;
    },
    findOne: (filter) =>
      query(() => {
        if (filter.email) {
          return (
            [...state.users.values()].find((user) => user.email === filter.email) ||
            null
          );
        }

        const user = [...state.users.values()].find(
          (stored) =>
            stored.tokenHash === filter.tokenHash &&
            stored.tokenExpiresAt > filter.tokenExpiresAt.$gt
        );
        return user || null;
      }),
    findByIdAndUpdate: (id, update) =>
      query(() => {
        const user = state.users.get(String(id));
        if (!user) return null;
        Object.assign(user, update.$set);
        return user;
      })
  };
  const RestaurantModel = {
    distinct: async () => cities
  };
  const clock = () => new Date(state.now);
  const app = express();
  const authMiddleware = createAuthMiddleware({ UserModel, clock });

  app.use(express.json());
  app.use('/auth', createAuthRouter({ UserModel, RestaurantModel, clock }));
  app.use(
    '/profile',
    createProfileRouter({
      UserModel,
      RestaurantModel,
      clock,
      authMiddleware
    })
  );

  return { app, state };
}

async function signup(app, email, overrides = {}) {
  return request(app)
    .post('/auth/signup')
    .send({
      email,
      password: 'valid-password',
      ...validProfile,
      ...overrides
    });
}

test('signup creates a bcrypt-backed account and returns only a random token', async () => {
  const { app, state } = createFixture();
  const response = await signup(app, 'User@Example.com');

  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.match(response.body.token, /^[a-f0-9]{64}$/);
  assert.equal(Object.keys(response.body).join(','), 'token');

  const user = [...state.users.values()][0];
  assert.equal(user.email, 'user@example.com');
  assert.notEqual(user.passwordHash, 'valid-password');
  assert.equal(user.tokenHash, hashToken(response.body.token));
  assert.notEqual(user.tokenHash, response.body.token);
  assert.equal(user.tokenExpiresAt.getTime(), state.now.getTime() + TOKEN_TTL_MS);
});

test('signup rejects duplicate email addresses', async () => {
  const { app } = createFixture();
  assert.equal((await signup(app, 'duplicate@example.com')).status, 201);

  const duplicate = await signup(app, 'DUPLICATE@example.com');
  assert.equal(duplicate.status, 409);
});

test('login rejects a wrong password and issues a token for valid credentials', async () => {
  const { app } = createFixture();
  await signup(app, 'login@example.com');

  const wrongPassword = await request(app)
    .post('/auth/login')
    .send({ email: 'login@example.com', password: 'wrong-password' });
  assert.equal(wrongPassword.status, 401);

  const login = await request(app)
    .post('/auth/login')
    .send({ email: 'LOGIN@example.com', password: 'valid-password' });
  assert.equal(login.status, 200);
  assert.match(login.body.token, /^[a-f0-9]{64}$/);
});

test('profile requires a present, valid, unexpired bearer token', async () => {
  const { app, state } = createFixture();
  const signupResponse = await signup(app, 'token@example.com');
  const token = signupResponse.body.token;

  const missing = await request(app).get('/profile');
  assert.equal(missing.status, 401);

  const invalid = await request(app)
    .get('/profile')
    .set('Authorization', 'Bearer invalid-token');
  assert.equal(invalid.status, 401);

  state.now = new Date(state.now.getTime() + TOKEN_TTL_MS);
  const expired = await request(app)
    .get('/profile')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(expired.status, 401);
});

test('profile rejects unknown allergens and cities outside restaurant data', async () => {
  const { app } = createFixture();
  const signupResponse = await signup(app, 'profile-validation@example.com');
  const token = signupResponse.body.token;

  for (const invalidProfile of [
    { ...validProfile, allergens: ['mystery'] },
    { ...validProfile, city: 'Unknown City' },
    { ...validProfile, diet: 'carnivore' },
    { ...validProfile, budget: -1 }
  ]) {
    const response = await request(app)
      .put('/profile')
      .set('Authorization', `Bearer ${token}`)
      .send(invalidProfile);
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'Invalid profile');
  }
});

test('profile reads and updates remain isolated to the authenticated user', async () => {
  const { app, state } = createFixture();
  const firstSignup = await signup(app, 'first@example.com');
  const secondSignup = await signup(app, 'second@example.com', {
    city: 'Mumbai',
    address: '34 Other Street'
  });
  const firstToken = firstSignup.body.token;
  const secondToken = secondSignup.body.token;

  const firstProfile = await request(app)
    .get('/profile')
    .set('Authorization', `Bearer ${firstToken}`);
  assert.equal(firstProfile.status, 200);
  assert.deepEqual(firstProfile.body, validProfile);
  assert.equal('passwordHash' in firstProfile.body, false);
  assert.equal('tokenHash' in firstProfile.body, false);

  const updatedProfile = { ...validProfile, address: '99 New Street', budget: 900 };
  const update = await request(app)
    .put('/profile')
    .set('Authorization', `Bearer ${firstToken}`)
    .send(updatedProfile);
  assert.equal(update.status, 200);
  assert.deepEqual(update.body, updatedProfile);

  const secondProfile = await request(app)
    .get('/profile')
    .set('Authorization', `Bearer ${secondToken}`);
  assert.equal(secondProfile.status, 200);
  assert.equal(secondProfile.body.address, '34 Other Street');
  assert.equal(secondProfile.body.budget, 500);

  const firstUser = state.users.get('U1');
  assert.equal(firstUser.passwordHash.includes('valid-password'), false);
});
