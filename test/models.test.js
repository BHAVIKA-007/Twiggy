import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { connectDB } from '../src/db.js';
import Cart from '../src/models/cart.js';
import Dish from '../src/models/dish.js';
import Order from '../src/models/order.js';
import OrderConfirmation from '../src/models/order-confirmation.js';
import Restaurant from '../src/models/restaurant.js';
import User from '../src/models/user.js';

const restaurants = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url), 'utf8')
);
const dishes = JSON.parse(
  await readFile(new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url), 'utf8')
);

async function assertDatasetMapsToModel(Model, datasetRows, label) {
  const datasetFields = Object.keys(datasetRows[0]).sort();
  const modelFields = Object.keys(Model.schema.paths)
    .filter((field) => field !== '_id' && field !== '__v')
    .sort();

  assert.deepEqual(modelFields, datasetFields, `${label} fields must match the dataset`);

  for (const [index, row] of datasetRows.entries()) {
    assert.deepEqual(
      Object.keys(row).sort(),
      datasetFields,
      `${label} row ${index} must have the complete dataset shape`
    );

    for (const [field, value] of Object.entries(row)) {
      const path = Model.schema.path(field);
      const expectedType = Array.isArray(value)
        ? 'Array'
        : typeof value === 'string'
          ? 'String'
          : typeof value === 'boolean'
            ? 'Boolean'
            : typeof value === 'number'
              ? 'Number'
              : null;

      assert.equal(path.instance, expectedType, `${label}.${field} type`);
      if (Array.isArray(value)) {
        assert.equal(
          path.getEmbeddedSchemaType().instance,
          'String',
          `${label}.${field} element type`
        );
      }
    }

    await new Model(row).validate();
  }
}

test('restaurant model maps and validates every dataset row', async () => {
  await assertDatasetMapsToModel(Restaurant, restaurants, 'restaurant');
});

test('dish model maps and validates every dataset row', async () => {
  await assertDatasetMapsToModel(Dish, dishes, 'dish');
});

test('user model defines and validates the user policy fields', async () => {
  const fields = Object.keys(User.schema.paths)
    .filter((field) => field !== '_id' && field !== '__v')
    .sort();

  assert.deepEqual(fields, [
    'address',
    'allergens',
    'budget',
    'city',
    'diet',
    'email',
    'passwordHash',
    'tokenExpiresAt',
    'tokenHash'
  ]);
  assert.equal(User.schema.path('email').instance, 'String');
  assert.equal(User.schema.path('email').options.unique, true);
  assert.equal(User.schema.path('email').options.sparse, true);
  assert.equal(User.schema.path('passwordHash').options.select, false);
  assert.equal(User.schema.path('tokenHash').options.select, false);
  assert.equal(User.schema.path('tokenExpiresAt').instance, 'Date');
  assert.equal(User.schema.path('diet').instance, 'String');
  assert.deepEqual(User.schema.path('diet').enumValues, [
    'veg',
    'jain',
    'eggetarian',
    'nonveg'
  ]);
  assert.equal(User.schema.path('allergens').instance, 'Array');
  assert.equal(User.schema.path('allergens').getEmbeddedSchemaType().instance, 'String');
  assert.equal(User.schema.path('budget').instance, 'Number');
  assert.equal(User.schema.path('city').instance, 'String');
  assert.equal(User.schema.path('address').instance, 'String');

  await new User({
    diet: 'veg',
    budget: 500,
    city: 'Bengaluru',
    address: '12 Example Road'
  }).validate();
  await assert.rejects(
    new User({
      diet: 'unknown',
      budget: 500,
      city: 'Bengaluru',
      address: '12 Example Road'
    }).validate()
  );

  await new User({
    diet: 'veg',
    allergens: [],
    budget: 500,
    city: 'Bengaluru'
  }).validate();
  await assert.rejects(
    new User({
      email: 'signup@example.com',
      passwordHash: 'hashed-password',
      diet: 'veg',
      allergens: [],
      budget: 500,
      city: 'Bengaluru'
    }).validate()
  );
});

test('cart model stores one user cart with dish quantities and allergen exclusions', async () => {
  const fields = Object.keys(Cart.schema.paths)
    .filter((field) => field !== '_id' && field !== '__v')
    .sort();

  assert.deepEqual(fields, [
    'excludeAllergens',
    'items',
    'maxTotal',
    'restaurantId',
    'revision',
    'userId'
  ]);
  assert.equal(Cart.schema.path('userId').instance, 'ObjectId');
  assert.equal(Cart.schema.path('restaurantId').instance, 'String');
  assert.equal(Cart.schema.path('maxTotal').instance, 'Number');
  assert.equal(Cart.schema.path('revision').instance, 'Number');
  assert.equal(Cart.schema.path('items').instance, 'Array');
  assert.equal(Cart.schema.path('excludeAllergens').instance, 'Array');
  assert.equal(Cart.schema.path('userId').options.unique, true);

  const validCart = new Cart({
    userId: new User()._id,
    restaurantId: 'R001',
    maxTotal: 600,
    items: [{ dishId: 'D0001', quantity: 2 }],
    excludeAllergens: ['peanut']
  });
  await validCart.validate();
  await assert.rejects(
    new Cart({
      userId: new User()._id,
      items: [{ dishId: 'D0001', quantity: 0 }]
    }).validate()
  );
  await assert.rejects(
    new Cart({
      userId: new User()._id,
      maxTotal: 0
    }).validate()
  );
});

test('order models validate snapshots and confirmation single-use fields', async () => {
  const userId = new User()._id;
  const order = new Order({
    userId,
    confirmationId: 'confirmation-id',
    restaurantId: 'R001',
    restaurantName: 'Test Restaurant',
    items: [
      {
        dishId: 'D0001',
        name: 'Test dish',
        quantity: 1,
        unitPrice: 2000,
        lineTotal: 2000
      }
    ],
    city: 'Bengaluru',
    deliveryAddress: '1 Test Road',
    destination: { city: 'Bengaluru', lat: 13, lng: 77.6 },
    total: 2000,
    etaMinutes: 25,
    status: 'PLACED',
    createdAt: new Date()
  });
  await order.validate();
  assert.deepEqual(Order.schema.path('status').enumValues, [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED'
  ]);
  assert.equal(Order.schema.path('confirmationId').options.unique, true);
  order.status = 'CANCELLED';
  order.cancelledAt = new Date();
  await order.validate();

  const confirmation = new OrderConfirmation({
    confirmationId: 'confirmation-id',
    userId,
    cartFingerprint: 'fingerprint',
    expiresAt: new Date(Date.now() + 300000)
  });
  await confirmation.validate();
  assert.equal(OrderConfirmation.schema.path('confirmationId').options.unique, true);
});

test('connectDB requires a MongoDB URI', () => {
  assert.throws(() => connectDB(''), /MONGODB_URI is required/);
});
