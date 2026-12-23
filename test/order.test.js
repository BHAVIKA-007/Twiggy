import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import {
  averageCityCoordinates,
  estimateEtaMinutes
} from '../src/services/delivery-eta.js';
import { createOrderService } from '../src/services/order.js';

const userRecords = [
  {
    _id: 'U001',
    diet: 'veg',
    allergens: [],
    budget: 500,
    city: 'Bengaluru',
    address: '1 Test Road'
  },
  {
    _id: 'U002',
    diet: 'veg',
    allergens: [],
    budget: 500,
    city: 'Bengaluru',
    address: '2 Test Road'
  },
  {
    _id: 'U003',
    diet: 'veg',
    allergens: [],
    budget: 5000,
    city: 'Bengaluru',
    address: '3 Test Road'
  }
];

const dishRecords = [
  {
    id: 'D0001',
    name: 'Veg item',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 300,
    prep_minutes: 10
  },
  {
    id: 'D0002',
    name: 'Slow veg item',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 200,
    prep_minutes: 40
  },
  {
    id: 'D0003',
    name: 'Peanut item',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: ['peanut'],
    price: 100,
    prep_minutes: 15
  },
  {
    id: 'D2000',
    name: 'Exactly two thousand',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 2000,
    prep_minutes: 10
  },
  {
    id: 'D2001',
    name: 'Over two thousand',
    restaurant_id: 'R001',
    veg_type: 'veg',
    jain_friendly: true,
    allergens: [],
    price: 2001,
    prep_minutes: 10
  }
];

const restaurantRecords = [
  {
    id: 'R001',
    name: 'Test Restaurant',
    city: 'Bengaluru',
    lat: 13,
    lng: 77.6,
    is_open: true,
    open_hours: '10:00-23:00'
  },
  {
    id: 'R002',
    name: 'City Coordinate Restaurant',
    city: 'Bengaluru',
    lat: 13.1,
    lng: 77.7,
    is_open: true,
    open_hours: '10:00-23:00'
  }
];

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function query(resolve) {
  return { lean: async () => resolve() };
}

function createFixture({
  userIds = ['U001'],
  cartItems = [{ dishId: 'D0001', quantity: 1 }],
  restaurantId = 'R001',
  maxTotal = null,
  excludeAllergens = [],
  clockStart = '2026-12-21T04:30:00.000Z',
  dishes = dishRecords,
  restaurants = restaurantRecords
} = {}) {
  let now = new Date(clockStart);
  const users = new Map(
    userRecords
      .filter((user) => userIds.includes(user._id))
      .map((user) => [user._id, clone(user)])
  );
  const state = {
    users,
    dishes: new Map(dishes.map((dish) => [dish.id, clone(dish)])),
    restaurants: new Map(restaurants.map((restaurant) => [restaurant.id, clone(restaurant)])),
    carts: new Map(),
    confirmations: new Map(),
    orders: [],
    beforeAtomicOrderUpdate: null
  };
  for (const userId of userIds) {
    state.carts.set(userId, {
      _id: `CART-${userId}`,
      userId,
      revision: 0,
      restaurantId,
      items: clone(cartItems),
      excludeAllergens: [...excludeAllergens],
      maxTotal
    });
  }

  const UserModel = {
    findById: (userId) => query(() => clone(state.users.get(String(userId)) || null))
  };
  const CartModel = {
    findOne: ({ userId }) => query(() => clone(state.carts.get(String(userId)) || null)),
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const cart = state.carts.get(String(filter.userId));
        if (!cart) return null;
        for (const [key, value] of Object.entries(filter)) {
          if (key === 'userId') continue;
          if (key === 'revision' && value?.$exists === false) {
            if (cart.revision !== undefined) return null;
            continue;
          }
          if (key === '_id' || key === 'restaurantId' || key === 'maxTotal') {
            if (String(cart[key]) !== String(value)) return null;
          } else if (!isDeepStrictEqual(cart[key], value)) {
            return null;
          }
        }

        const updated = {
          ...cart,
          ...clone(update.$set),
          revision: cart.revision + (update.$inc?.revision || 0)
        };
        state.carts.set(String(filter.userId), updated);
        return clone(updated);
      })
  };
  const DishModel = {
    find: ({ id: { $in: ids } }) =>
      query(() =>
        [...state.dishes.values()]
          .filter((dish) => ids.includes(dish.id))
          .map(clone)
      )
  };
  const RestaurantModel = {
    findOne: ({ id }) =>
      query(() => clone(state.restaurants.get(id) || null)),
    find: ({ city }) =>
      query(() =>
        [...state.restaurants.values()]
          .filter((restaurant) => restaurant.city === city)
          .map(clone)
      )
  };
  const OrderConfirmationModel = {
    create: async (confirmation) => {
      if (state.confirmations.has(confirmation.confirmationId)) {
        throw new Error('Duplicate confirmation ID');
      }
      const saved = { _id: `CONF-${confirmation.confirmationId}`, ...clone(confirmation) };
      state.confirmations.set(saved.confirmationId, saved);
      return clone(saved);
    },
    findOne: ({ confirmationId }) =>
      query(() => clone(state.confirmations.get(confirmationId) || null)),
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const confirmation = state.confirmations.get(filter.confirmationId);
        if (
          !confirmation ||
          String(confirmation.userId) !== String(filter.userId) ||
          confirmation.cartFingerprint !== filter.cartFingerprint ||
          confirmation.expiresAt <= filter.expiresAt.$gt ||
          confirmation.usedAt !== null
        ) {
          return null;
        }

        const saved = { ...confirmation, ...clone(update.$set) };
        state.confirmations.set(filter.confirmationId, saved);
        return clone(saved);
      })
  };
  const OrderModel = {
    findOne: ({ _id, userId }) =>
      query(() =>
        clone(
          state.orders.find(
            (order) =>
              String(order._id) === String(_id) &&
              String(order.userId) === String(userId)
          ) || null
        )
      ),
    create: async (order) => {
      const saved = { _id: `ORDER-${state.orders.length + 1}`, ...clone(order) };
      state.orders.push(saved);
      return clone(saved);
    },
    findOneAndUpdate: (filter, update) =>
      query(() => {
        const order = state.orders.find(
          (saved) =>
            String(saved._id) === String(filter._id) &&
            String(saved.userId) === String(filter.userId)
        );
        if (!order) return null;
        if (state.beforeAtomicOrderUpdate) {
          const beforeUpdate = state.beforeAtomicOrderUpdate;
          state.beforeAtomicOrderUpdate = null;
          beforeUpdate(order);
        }

        const etaFilter = filter.etaMinutes;
        const createdAtFilter = filter.createdAt;
        const createdAt = new Date(order.createdAt);
        if (
          order.etaMinutes !== etaFilter.$eq ||
          order.etaMinutes <= etaFilter.$gt ||
          createdAt.getTime() !== createdAtFilter.$eq.getTime() ||
          createdAt.getTime() <= createdAtFilter.$gt.getTime() ||
          filter.status.$ne === order.status
        ) {
          return null;
        }

        Object.assign(order, clone(update.$set));
        return clone(order);
      }),
    deleteOne: async (filter) => {
      const index = state.orders.findIndex(
        (order) =>
          order._id === filter._id &&
          order.confirmationId === filter.confirmationId &&
          order.userId === filter.userId
      );
      if (index === -1) return { deletedCount: 0 };
      state.orders.splice(index, 1);
      return { deletedCount: 1 };
    }
  };
  const service = createOrderService({
    CartModel,
    DishModel,
    OrderModel,
    OrderConfirmationModel,
    RestaurantModel,
    UserModel,
    clock: () => new Date(now)
  });

  return {
    ...service,
    state,
    setTime(value) {
      now = new Date(value);
    }
  };
}

test('preview returns a five-minute confirmation, total, and shared city-average ETA', async () => {
  const fixture = createFixture({
    cartItems: [
      { dishId: 'D0001', quantity: 1 },
      { dishId: 'D0002', quantity: 1 }
    ],
    maxTotal: 600
  });
  const preview = await fixture.previewOrder('U001');
  const destination = averageCityCoordinates(restaurantRecords);
  const firstEta = estimateEtaMinutes(restaurantRecords[0], dishRecords[0], destination);
  const secondEta = estimateEtaMinutes(restaurantRecords[0], dishRecords[1], destination);

  assert.equal(preview.total, 500);
  assert.deepEqual(preview.destination, { city: 'Bengaluru', ...destination });
  assert.equal(preview.etaMinutes, Math.max(firstEta, secondEta));
  assert.equal(
    new Date(preview.expiresAt).getTime(),
    new Date('2026-12-21T04:35:00.000Z').getTime()
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('placeOrder returns a distinct error for a missing confirmation before reading an empty cart', async () => {
  const fixture = createFixture({ cartItems: [] });

  await assert.rejects(
    fixture.placeOrder('U001'),
    /Confirmation ID is required/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('placeOrder rejects an unknown confirmation before reading an empty cart', async () => {
  const fixture = createFixture({ cartItems: [] });

  await assert.rejects(
    fixture.placeOrder('U001', 'fake-confirmation'),
    /Confirmation ID is unknown/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('placeOrder refuses an expired confirmation', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  fixture.setTime('2026-12-21T04:35:00.000Z');

  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /Confirmation ID has expired/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('confirmation is tied to its user', async () => {
  const fixture = createFixture({ userIds: ['U001', 'U002'] });
  const preview = await fixture.previewOrder('U001');

  await assert.rejects(
    fixture.placeOrder('U002', preview.confirmationId),
    /Confirmation ID belongs to another user/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('changed cart contents and prices invalidate a confirmation', async () => {
  const changedCart = createFixture();
  const cartPreview = await changedCart.previewOrder('U001');
  changedCart.state.carts.get('U001').items[0].dishId = 'D0002';
  await assert.rejects(
    changedCart.placeOrder('U001', cartPreview.confirmationId),
    /Confirmation does not match the current order details/
  );

  const changedPrice = createFixture();
  const pricePreview = await changedPrice.previewOrder('U001');
  changedPrice.state.dishes.get('D0001').price = 310;
  await assert.rejects(
    changedPrice.placeOrder('U001', pricePreview.confirmationId),
    /Confirmation does not match the current order details/
  );
});

test('placeOrder rechecks that the restaurant remains open', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  fixture.state.restaurants.get('R001').is_open = false;

  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /Restaurant is closed/
  );
});

test('placeOrder rejects a profile allergen added after preview', async () => {
  const fixture = createFixture({
    cartItems: [{ dishId: 'D0003', quantity: 1 }]
  });
  const preview = await fixture.previewOrder('U001');
  fixture.state.users.get('U001').allergens = ['peanut'];

  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /violates the user's diet or allergen policy/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('placeOrder rejects a dish made incompatible by a diet change after preview', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  fixture.state.users.get('U001').diet = 'jain';
  fixture.state.dishes.get('D0001').jain_friendly = false;

  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /violates the user's diet or allergen policy/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('saved maxTotal overrides profile budget and both preview and place recheck limits', async () => {
  const allowed = createFixture({
    cartItems: [
      { dishId: 'D0001', quantity: 1 },
      { dishId: 'D0002', quantity: 1 }
    ],
    maxTotal: 600
  });
  const preview = await allowed.previewOrder('U001');
  assert.equal(preview.total, 500);

  const overProfileBudget = createFixture({
    cartItems: [
      { dishId: 'D0001', quantity: 1 },
      { dishId: 'D0002', quantity: 2 }
    ]
  });
  await assert.rejects(
    overProfileBudget.previewOrder('U001'),
    /exceeds the allowed maximum 500/
  );

  const changedBudget = createFixture();
  const budgetPreview = await changedBudget.previewOrder('U001');
  changedBudget.state.users.get('U001').budget = 250;
  await assert.rejects(
    changedBudget.placeOrder('U001', budgetPreview.confirmationId),
    /exceeds the allowed maximum 250/
  );
});

test('preview and placement refuse carts with saved allergen conflicts', async () => {
  const fixture = createFixture({
    cartItems: [{ dishId: 'D0003', quantity: 1 }],
    excludeAllergens: ['peanut']
  });

  await assert.rejects(fixture.previewOrder('U001'), /conflict with: Peanut item/);

  fixture.state.carts.get('U001').excludeAllergens = [];
  const preview = await fixture.previewOrder('U001');
  fixture.state.carts.get('U001').excludeAllergens = ['peanut'];
  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /conflict with: Peanut item/
  );
});

test('exactly 2000 does not need high-value confirmation; 2001 does', async () => {
  const exactly2000 = createFixture({
    userIds: ['U003'],
    cartItems: [{ dishId: 'D2000', quantity: 1 }]
  });
  const regularPreview = await exactly2000.previewOrder('U003');
  const regularOrder = await exactly2000.placeOrder(
    'U003',
    regularPreview.confirmationId
  );
  assert.equal(regularOrder.total, 2000);

  const above2000 = createFixture({
    userIds: ['U003'],
    cartItems: [{ dishId: 'D2001', quantity: 1 }]
  });
  const highPreview = await above2000.previewOrder('U003');
  await assert.rejects(
    above2000.placeOrder('U003', highPreview.confirmationId),
    /confirmHighValue/
  );
  const highOrder = await above2000.placeOrder(
    'U003',
    highPreview.confirmationId,
    { confirmHighValue: true }
  );
  assert.equal(highOrder.total, 2001);
});

test('successful placement consumes its confirmation and clears cart items and maxTotal', async () => {
  const fixture = createFixture({
    maxTotal: 600,
    excludeAllergens: ['peanut']
  });
  const preview = await fixture.previewOrder('U001');
  const order = await fixture.placeOrder('U001', preview.confirmationId);

  assert.equal(order.status, 'PLACED');
  assert.equal(order.total, 300);
  assert.deepEqual(fixture.state.carts.get('U001').items, []);
  assert.equal(fixture.state.carts.get('U001').restaurantId, null);
  assert.equal(fixture.state.carts.get('U001').maxTotal, null);
  assert.deepEqual(fixture.state.carts.get('U001').excludeAllergens, ['peanut']);

  fixture.state.carts.get('U001').items = [{ dishId: 'D0001', quantity: 1 }];
  fixture.state.carts.get('U001').restaurantId = 'R001';
  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /Confirmation ID has already been used/
  );
});

test('a cart change and reversal still invalidates its previous preview', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const cart = fixture.state.carts.get('U001');
  cart.items = [{ dishId: 'D0002', quantity: 1 }];
  cart.revision += 1;
  cart.items = [{ dishId: 'D0001', quantity: 1 }];
  cart.revision += 1;

  await assert.rejects(
    fixture.placeOrder('U001', preview.confirmationId),
    /Confirmation does not match the current order details/
  );
  assert.equal(fixture.state.orders.length, 0);
});

test('legacy carts without a revision can still place an unchanged preview', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  delete fixture.state.carts.get('U001').revision;

  const order = await fixture.placeOrder('U001', preview.confirmationId);
  assert.equal(order.status, 'PLACED');
});

test('simultaneous placeOrder calls produce only one order', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const results = await Promise.allSettled([
    fixture.placeOrder('U001', preview.confirmationId),
    fixture.placeOrder('U001', preview.confirmationId)
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(fixture.state.orders.length, 1);
});

test('two previews of the same cart cannot create two simultaneous orders', async () => {
  const fixture = createFixture();
  const firstPreview = await fixture.previewOrder('U001');
  const secondPreview = await fixture.previewOrder('U001');
  assert.notEqual(firstPreview.confirmationId, secondPreview.confirmationId);

  const results = await Promise.allSettled([
    fixture.placeOrder('U001', firstPreview.confirmationId),
    fixture.placeOrder('U001', secondPreview.confirmationId)
  ]);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(fixture.state.orders.length, 1);
  assert.deepEqual(fixture.state.carts.get('U001').items, []);
});

test('trackOrder derives every status at the exact ETA fraction boundaries', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const placed = await fixture.placeOrder('U001', preview.confirmationId);
  const createdAt = new Date(placed.createdAt).getTime();
  const etaMs = placed.etaMinutes * 60 * 1000;
  const boundaries = [
    { fraction: 0.1, before: 'PLACED', at: 'ACCEPTED' },
    { fraction: 0.2, before: 'ACCEPTED', at: 'PREPARING' },
    { fraction: 0.7, before: 'PREPARING', at: 'OUT_FOR_DELIVERY' },
    { fraction: 1, before: 'OUT_FOR_DELIVERY', at: 'DELIVERED' }
  ];

  fixture.setTime(new Date(createdAt));
  assert.equal((await fixture.trackOrder('U001', placed.orderId)).status, 'PLACED');
  for (const { fraction, before, at } of boundaries) {
    const boundaryMs = Math.ceil(etaMs * fraction);
    fixture.setTime(new Date(createdAt + boundaryMs - 1));
    assert.equal(
      (await fixture.trackOrder('U001', placed.orderId)).status,
      before
    );
    fixture.setTime(new Date(createdAt + boundaryMs));
    assert.equal((await fixture.trackOrder('U001', placed.orderId)).status, at);
  }
});

test('cancelOrder allows PLACED and ACCEPTED and records a terminal cancellation', async () => {
  for (const fraction of [0, 0.1]) {
    const fixture = createFixture();
    const preview = await fixture.previewOrder('U001');
    const placed = await fixture.placeOrder('U001', preview.confirmationId);
    const createdAt = new Date(placed.createdAt).getTime();
    fixture.setTime(
      new Date(createdAt + Math.ceil(placed.etaMinutes * 60 * 1000 * fraction))
    );

    const cancelled = await fixture.cancelOrder('U001', placed.orderId);
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(
      cancelled.cancelledAt,
      new Date(createdAt + Math.ceil(placed.etaMinutes * 60 * 1000 * fraction)).toISOString()
    );
    fixture.setTime(new Date(createdAt + placed.etaMinutes * 60 * 1000));
    assert.equal(
      (await fixture.trackOrder('U001', placed.orderId)).status,
      'CANCELLED'
    );
  }
});

test('cancelOrder rejects once the PREPARING boundary is reached', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const placed = await fixture.placeOrder('U001', preview.confirmationId);
  const createdAt = new Date(placed.createdAt).getTime();
  fixture.setTime(
    new Date(createdAt + Math.ceil(placed.etaMinutes * 60 * 1000 * 0.2))
  );

  await assert.rejects(
    fixture.cancelOrder('U001', placed.orderId),
    /Order cannot be cancelled from PREPARING/
  );
  assert.equal(fixture.state.orders[0].status, 'PLACED');
});

test('cancelOrder rejects a race that makes the order ineligible before its atomic update', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const placed = await fixture.placeOrder('U001', preview.confirmationId);
  fixture.state.beforeAtomicOrderUpdate = (order) => {
    order.status = 'CANCELLED';
  };

  await assert.rejects(
    fixture.cancelOrder('U001', placed.orderId),
    /Order is no longer cancellable/
  );
  assert.equal(fixture.state.orders[0].status, 'CANCELLED');
});

test("cancelOrder rejects double cancellation and trackOrder hides another user's order", async () => {
  const fixture = createFixture({ userIds: ['U001', 'U002'] });
  const preview = await fixture.previewOrder('U001');
  const placed = await fixture.placeOrder('U001', preview.confirmationId);

  await assert.rejects(
    fixture.trackOrder('U002', placed.orderId),
    /Order not found/
  );
  await assert.rejects(
    fixture.cancelOrder('U002', placed.orderId),
    /Order not found/
  );

  await fixture.cancelOrder('U001', placed.orderId);
  await assert.rejects(
    fixture.cancelOrder('U001', placed.orderId),
    /Order cannot be cancelled from CANCELLED/
  );
});

test('a zero-ETA order is delivered at creation and cannot be cancelled', async () => {
  const fixture = createFixture();
  const preview = await fixture.previewOrder('U001');
  const placed = await fixture.placeOrder('U001', preview.confirmationId);
  fixture.state.orders[0].etaMinutes = 0;
  fixture.setTime(placed.createdAt);

  assert.equal((await fixture.trackOrder('U001', placed.orderId)).status, 'DELIVERED');
  await assert.rejects(
    fixture.cancelOrder('U001', placed.orderId),
    /Order cannot be cancelled from DELIVERED/
  );
});
