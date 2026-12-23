import assert from 'node:assert/strict';
import test from 'node:test';
import { createCartService } from '../src/services/cart.js';

const userRecords = [
  { _id: 'U001', diet: 'nonveg', allergens: [], budget: 1000 },
  { _id: 'U002', diet: 'nonveg', allergens: [], budget: 1000 },
  { _id: 'U003', diet: 'veg', allergens: [], budget: 1000 },
  { _id: 'U004', diet: 'nonveg', allergens: ['peanut'], budget: 1000 },
  { _id: 'U005', diet: 'nonveg', allergens: [], budget: 250 },
  { _id: 'U006', diet: 'nonveg', allergens: [], budget: 500 },
  { _id: 'U007', diet: 'nonveg', allergens: [], budget: 500 }
];

const dishRecords = [
  {
    id: 'D0001',
    name: 'Plain dish',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 100
  },
  {
    id: 'D0002',
    name: 'Egg dish',
    restaurant_id: 'R001',
    veg_type: 'egg',
    jain_friendly: false,
    allergens: [],
    price: 75
  },
  {
    id: 'D0003',
    name: 'Peanut dish',
    restaurant_id: 'R001',
    veg_type: 'nonveg',
    jain_friendly: false,
    allergens: ['peanut'],
    price: 150
  },
  {
    id: 'D0004',
    name: 'Other restaurant dish',
    restaurant_id: 'R002',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 125
  },
  {
    id: 'D0005',
    name: 'Closed restaurant dish',
    restaurant_id: 'R003',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 80
  },
  {
    id: 'D0006',
    name: '275 rupee dish',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 275
  },
  {
    id: 'D0007',
    name: 'Second peanut dish',
    restaurant_id: 'R001',
    veg_type: 'nonveg',
    jain_friendly: false,
    allergens: ['peanut'],
    price: 140
  }
];

const restaurantRecords = [
  {
    id: 'R001',
    name: 'Open One',
    is_open: true,
    open_hours: '10:00-23:00'
  },
  {
    id: 'R002',
    name: 'Open Two',
    is_open: true,
    open_hours: '10:00-23:00'
  },
  {
    id: 'R003',
    name: 'Closed Three',
    is_open: false,
    open_hours: '10:00-23:00'
  }
];

function query(resolve) {
  return { lean: async () => resolve() };
}

function createFixture({
  clock = () => new Date('2026-12-21T04:30:00.000Z')
} = {}) {
  const state = {
    users: new Map(userRecords.map((user) => [user._id, { ...user }])),
    dishes: new Map(dishRecords.map((dish) => [dish.id, { ...dish }])),
    restaurants: new Map(
      restaurantRecords.map((restaurant) => [restaurant.id, { ...restaurant }])
    ),
    carts: new Map()
  };
  const CartModel = {
    findOne: ({ userId }) =>
      query(() => state.carts.get(String(userId)) || null),
    findOneAndUpdate: ({ userId }, update) =>
      query(() => {
        const cart = {
          ...update.$set,
          revision: (state.carts.get(String(userId))?.revision || 0) +
            (update.$inc?.revision || 0),
          items: update.$set.items.map((item) => ({ ...item })),
          excludeAllergens: [...update.$set.excludeAllergens]
        };
        state.carts.set(String(userId), cart);
        return cart;
      })
  };
  const DishModel = {
    findOne: ({ id }) =>
      query(() => state.dishes.get(id) || null),
    find: ({ id: { $in: ids } }) =>
      query(() => [...state.dishes.values()].filter((dish) => ids.includes(dish.id)))
  };
  const RestaurantModel = {
    findOne: ({ id }) =>
      query(() => state.restaurants.get(id) || null)
  };
  const UserModel = {
    findById: (id) => query(() => state.users.get(String(id)) || null)
  };
  const service = createCartService({
    CartModel,
    DishModel,
    RestaurantModel,
    UserModel,
    clock
  });

  return { ...service, state };
}

test('cart rejects dishes that violate user diet or allergens', async () => {
  const { addToCart } = createFixture();

  await assert.rejects(addToCart('U003', 'D0002', 1), /diet or allergen policy/);
  await assert.rejects(addToCart('U004', 'D0003', 1), /diet or allergen policy/);
});

test('cart rejects dishes from a closed restaurant', async () => {
  const { addToCart } = createFixture();

  await assert.rejects(addToCart('U001', 'D0005', 1), /Restaurant is closed/);

  const outsideHours = createFixture({
    clock: () => new Date('2026-12-21T17:30:00.000Z')
  });
  await assert.rejects(
    outsideHours.addToCart('U001', 'D0001', 1),
    /Restaurant is closed/
  );
});

test('cart rejects a second restaurant without changing existing contents', async () => {
  const { addToCart, viewCart } = createFixture();
  await addToCart('U001', 'D0001', 1);

  await assert.rejects(
    addToCart('U001', 'D0004', 1),
    /only one restaurant/
  );
  assert.deepEqual(
    (await viewCart('U001')).items.map((item) => item.dishId),
    ['D0001']
  );
});

test('cart rejects invalid quantities and modes', async () => {
  const { addToCart } = createFixture();

  for (const quantity of [0, -1, 1.5, Number.NaN]) {
    await assert.rejects(addToCart('U001', 'D0001', quantity), /quantity/);
  }
  await assert.rejects(
    addToCart('U001', 'D0001', 1, { mode: 'replace' }),
    /mode/
  );
  await assert.rejects(
    addToCart('U001', 'D0001', -1, { mode: 'set' }),
    /quantity/
  );
});

test('add increments quantity, set replaces it, and set zero removes the item', async () => {
  const { addToCart, viewCart } = createFixture();

  let cart = await addToCart('U001', 'D0001', 2);
  assert.equal(cart.items[0].quantity, 2);
  assert.equal(cart.items[0].unitPrice, 100);
  assert.equal(cart.restaurant.status, 'open');
  assert.equal(cart.total, 200);

  cart = await addToCart('U001', 'D0001', 3);
  assert.equal(cart.items[0].quantity, 5);
  assert.equal(cart.total, 500);

  cart = await addToCart('U001', 'D0001', 4, { mode: 'set' });
  assert.equal(cart.items[0].quantity, 4);
  assert.equal(cart.total, 400);

  cart = await addToCart('U001', 'D0001', 0, { mode: 'set' });
  assert.deepEqual(cart.items, []);
  assert.equal(cart.restaurant, null);
  assert.equal(cart.total, 0);
  assert.deepEqual((await viewCart('U001')).items, []);

  cart = await addToCart('U001', 'D0004', 1);
  assert.equal(cart.restaurant.id, 'R002');
});

test('cart saves exclusion conflicts, reports them, and allows conflicting items to be removed', async () => {
  const { addToCart, viewCart } = createFixture();

  await addToCart('U001', 'D0003', 1, { maxTotal: 600 });
  await addToCart('U001', 'D0007', 1);

  await assert.rejects(
    addToCart('U001', 'D0001', 1, { excludeAllergens: ['Groundnut'] }),
    (error) => {
      assert.match(error.message, /Peanut dish \(D0003/);
      assert.match(error.message, /Second peanut dish \(D0007/);
      return true;
    }
  );

  let cart = await viewCart('U001');
  assert.deepEqual(cart.excludeAllergens, ['peanut']);
  assert.deepEqual(
    cart.conflicts.map(({ dishId, allergens }) => ({ dishId, allergens })),
    [
      { dishId: 'D0003', allergens: ['peanut'] },
      { dishId: 'D0007', allergens: ['peanut'] }
    ]
  );
  assert.equal(cart.maxTotal, 600);
  assert.deepEqual(
    cart.items.map((item) => item.dishId),
    ['D0003', 'D0007']
  );

  cart = await addToCart('U001', 'D0003', 0, { mode: 'set' });
  assert.deepEqual(
    cart.conflicts.map(({ dishId }) => dishId),
    ['D0007']
  );
  assert.deepEqual(
    cart.items.map((item) => item.dishId),
    ['D0007']
  );

  cart = await addToCart('U001', 'D0007', 0, { mode: 'set' });
  assert.deepEqual(cart.items, []);
  assert.deepEqual(cart.conflicts, []);
  assert.equal(cart.maxTotal, null);
  assert.deepEqual(cart.excludeAllergens, ['peanut']);
});

test('maxTotal overrides budget, persists when omitted, replaces, and clears when empty', async () => {
  const { addToCart } = createFixture();

  let cart = await addToCart('U006', 'D0006', 1, { maxTotal: 600 });
  assert.equal(cart.total, 275);
  assert.equal(cart.maxTotal, 600);

  cart = await addToCart('U006', 'D0006', 1);
  assert.equal(cart.total, 550);
  assert.equal(cart.maxTotal, 600);

  await assert.rejects(
    addToCart('U006', 'D0006', 1),
    /allowed maximum 600/
  );

  cart = await addToCart('U006', 'D0006', 1, { maxTotal: 900 });
  assert.equal(cart.total, 825);
  assert.equal(cart.maxTotal, 900);

  cart = await addToCart('U006', 'D0006', 0, { mode: 'set' });
  assert.equal(cart.maxTotal, null);
});

test('profile budget applies when maxTotal is absent and maxTotal must be positive', async () => {
  const { addToCart } = createFixture();

  await assert.rejects(
    addToCart('U007', 'D0006', 2),
    /allowed maximum 500/
  );
  for (const maxTotal of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      addToCart('U007', 'D0006', 1, { maxTotal }),
      /maxTotal must be a positive number/
    );
  }
});

test('cart total uses current database prices', async () => {
  const { addToCart, viewCart, state } = createFixture();

  let cart = await addToCart('U005', 'D0001', 2);
  assert.equal(cart.total, 200);

  state.dishes.get('D0001').price = 120;
  cart = await viewCart('U005');
  assert.equal(cart.items[0].unitPrice, 120);
  assert.equal(cart.total, 240);
  await assert.rejects(
    addToCart('U005', 'D0001', 1),
    /allowed maximum 250/
  );
});

test('users cannot view or modify another user cart', async () => {
  const { addToCart, viewCart } = createFixture();

  await addToCart('U001', 'D0001', 2);
  assert.deepEqual((await viewCart('U002')).items, []);

  await addToCart('U002', 'D0002', 1);
  assert.deepEqual(
    (await viewCart('U001')).items.map((item) => item.dishId),
    ['D0001']
  );
  assert.deepEqual(
    (await viewCart('U002')).items.map((item) => item.dishId),
    ['D0002']
  );
});
