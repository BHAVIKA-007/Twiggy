import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { createEvalRouter } from '../src/routes/eval.js';
import { createMcpRouter } from '../src/routes/mcp.js';
import { hashToken } from '../src/services/auth.js';
import { createTestChatOrderApprovalStore } from './helpers/chat-order-approval.js';

const now = new Date('2026-12-22T05:30:00.000Z');
const validProfile = {
  diet: 'veg',
  allergens: [],
  city: 'Bengaluru',
  address: '1 Test Road',
  budget: 500
};

function query(resolve) {
  return {
    lean() {
      return Promise.resolve(resolve());
    }
  };
}

function cartResult(userId, items = []) {
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
  return {
    userId,
    restaurant: items.length
      ? { id: 'R001', name: 'Test Restaurant', status: 'open' }
      : null,
    items,
    excludeAllergens: [],
    maxTotal: null,
    conflicts: [],
    subtotal: total,
    total
  };
}

function containsTypeArray(schema) {
  if (Array.isArray(schema)) return schema.some(containsTypeArray);
  if (!schema || typeof schema !== 'object') return false;
  return Object.entries(schema).some(
    ([key, value]) =>
      (key === 'type' && Array.isArray(value)) || containsTypeArray(value)
  );
}

function createOrderServices() {
  const carts = new Map();
  const confirmations = new Map();
  const orders = new Map();

  return {
    addToCartService: async (userId, dishId, quantity) => {
      const items = [{ dishId, name: 'Veg item', quantity, unitPrice: 100, lineTotal: 100 * quantity }];
      carts.set(userId, items);
      return cartResult(userId, items);
    },
    viewCartService: async (userId) =>
      cartResult(userId, carts.get(userId) || []),
    previewOrderService: async (userId) => {
      const items = carts.get(userId) || [];
      if (items.length === 0) throw new Error('Cart is empty');
      const confirmationId = `confirm-${userId}`;
      confirmations.set(confirmationId, {
        userId,
        expiresAt: new Date(now.getTime() + 60_000),
        usedAt: null
      });
      return {
        confirmationId,
        total: items.reduce((sum, item) => sum + item.lineTotal, 0),
        etaMinutes: 30,
        destination: { city: 'Bengaluru', lat: 12.9, lng: 77.6 },
        expiresAt: new Date(now.getTime() + 60_000).toISOString()
      };
    },
    placeOrderService: async (userId, confirmationId, options = {}) => {
      if (
        confirmationId === undefined ||
        confirmationId === null ||
        String(confirmationId).trim() === ''
      ) {
        throw new Error('Confirmation ID is required');
      }
      const confirmation = confirmations.get(confirmationId);
      if (!confirmation) throw new Error('Confirmation ID is unknown');
      if (confirmation.userId !== userId) {
        throw new Error('Confirmation ID belongs to another user');
      }
      if (confirmation.usedAt !== null) {
        throw new Error('Confirmation ID has already been used');
      }
      if (confirmation.expiresAt <= now) {
        throw new Error('Confirmation ID has expired');
      }
      const items = carts.get(userId) || [];
      const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
      if (total > 2000 && options.confirmHighValue !== true) {
        throw new Error('High-value orders require confirmHighValue: true');
      }
      confirmation.usedAt = new Date(now);
      const order = {
        orderId: `order-${userId}-${orders.size + 1}`,
        confirmationId,
        restaurantId: 'R001',
        restaurantName: 'Test Restaurant',
        items,
        city: 'Bengaluru',
        deliveryAddress: '1 Test Road',
        destination: { city: 'Bengaluru', lat: 12.9, lng: 77.6 },
        total,
        etaMinutes: 30,
        status: 'PLACED',
        createdAt: now.toISOString()
      };
      orders.set(order.orderId, { userId, order });
      carts.delete(userId);
      const {
        restaurantName: _restaurantName,
        city: _city,
        deliveryAddress: _deliveryAddress,
        ...placeOrderResult
      } = order;
      return placeOrderResult;
    },
    trackOrderService: async (userId, orderId) => {
      const record = orders.get(orderId);
      if (!record || record.userId !== userId) {
        throw new Error('Order not found');
      }
      return record.order;
    },
    cancelOrderService: async (userId, orderId) => {
      const record = orders.get(orderId);
      if (!record || record.userId !== userId) {
        throw new Error('Order not found');
      }
      record.order.status = 'CANCELLED';
      record.order.cancelledAt = now.toISOString();
      return record.order;
    },
    carts,
    confirmations
  };
}

async function createFixture({ serverOptions = {}, users = null } = {}) {
  const orderApprovalStore = createTestChatOrderApprovalStore();
  const userRecords =
    users ||
    [
      { _id: 'U001', token: 'token-one', ...validProfile },
      { _id: 'U002', token: 'token-two', ...validProfile }
    ];
  const storedUsers = userRecords.map(({ token, ...user }) => ({
    ...user,
    tokenHash: hashToken(token),
    tokenExpiresAt: new Date(now.getTime() + 60_000)
  }));
  const UserModel = {
    findOne: (filter) =>
      query(() =>
        storedUsers.find(
          (user) =>
            user.tokenHash === filter.tokenHash &&
            user.tokenExpiresAt > filter.tokenExpiresAt.$gt
        ) || null
      ),
    create: async (user) => {
      const created = {
        ...user,
        _id: 'EVAL001',
        tokenHash: null,
        tokenExpiresAt: null
      };
      storedUsers.push(created);
      return created;
    },
    findByIdAndUpdate: (userId, update) =>
      query(() => {
        const user = storedUsers.find((candidate) => candidate._id === userId);
        if (!user) return null;
        Object.assign(user, update.$set);
        return user;
      })
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/eval',
    createEvalRouter({
      UserModel,
      RestaurantModel: { distinct: async () => ['Bengaluru'] },
      clock: () => new Date(now)
    })
  );
  app.use(
    '/mcp',
    createMcpRouter({
      UserModel,
      clock: () => new Date(now),
      serverOptions,
      orderApprovalStore
    })
  );
  const httpServer = app.listen(0, '127.0.0.1');
  await once(httpServer, 'listening');
  const address = httpServer.address();
  const url = new URL(`http://127.0.0.1:${address.port}/mcp`);

  return {
    url,
    app,
    async createClient(token) {
      const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
      const transport = new StreamableHTTPClientTransport(url, {
        requestInit: {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          }
        }
      });
      await client.connect(transport);
      return client;
    },
    async close() {
      await new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
    },
    orderApprovalStore
  };
}

test('an evaluation bearer token can search, add, preview, and place using the confirmation ID', async (t) => {
  const serviceOptions = createOrderServices();
  const fixture = await createFixture({
    serverOptions: {
      ...serviceOptions,
      searchService: { searchRestaurants: async () => [] }
    },
    users: [{ _id: 'U002', token: 'token-two', ...validProfile }]
  });
  t.after(() => fixture.close());
  const evalResponse = await request(fixture.app)
    .post('/api/eval/token')
    .send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 3000
    });
  assert.equal(evalResponse.status, 200);
  assert.equal(typeof evalResponse.body.token, 'string');
  const client = await fixture.createClient(evalResponse.body.token);
  const otherClient = await fixture.createClient('token-two');
  t.after(async () => Promise.all([client.close(), otherClient.close()]));

  const tools = await client.listTools();
  assert.deepEqual(
    tools.tools.map(({ name }) => name),
    [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order'
    ]
  );
  assert.ok(tools.tools.every((tool) => tool.inputSchema && tool.outputSchema));
  assert.ok(
    tools.tools.every(
      (tool) =>
        !containsTypeArray(tool.inputSchema) &&
        !containsTypeArray(tool.outputSchema)
    ),
    'tool schemas must not contain array-valued type declarations'
  );
  const cartSchema = tools.tools.find((tool) => tool.name === 'view_cart').outputSchema;
  assert.deepEqual(
    cartSchema.properties.restaurant.anyOf.map(({ type }) => type).sort(),
    ['null', 'object']
  );
  assert.deepEqual(
    cartSchema.properties.maxTotal.anyOf.map(({ type }) => type).sort(),
    ['null', 'number']
  );

  const search = await client.callTool({
    name: 'search_restaurants',
    arguments: {}
  });
  assert.deepEqual(search.structuredContent.restaurants, []);

  const added = await client.callTool({
    name: 'add_to_cart',
    arguments: { dish_id: 'D0001', quantity: 2 }
  });
  assert.equal(added.structuredContent.total, 200);
  const spoofedIdentity = await client.callTool({
    name: 'view_cart',
    arguments: { user_id: 'U002' }
  });
  assert.equal(spoofedIdentity.isError, true);

  const preview = await client.callTool({
    name: 'preview_order',
    arguments: {}
  });
  assert.equal(preview.structuredContent.total, 200);
  assert.equal(typeof preview.structuredContent.confirmationId, 'string');

  const placed = await client.callTool({
    name: 'place_order',
    arguments: { confirmation_id: preview.structuredContent.confirmationId }
  });
  assert.equal(placed.isError, undefined);
  assert.equal(placed.structuredContent.status, 'PLACED');
  assert.equal(placed.structuredContent.orderId, 'order-EVAL001-1');
  const replayed = await client.callTool({
    name: 'place_order',
    arguments: { confirmation_id: preview.structuredContent.confirmationId }
  });
  assert.equal(replayed.isError, true);

  const tracked = await client.callTool({
    name: 'track_order',
    arguments: { order_id: placed.structuredContent.orderId }
  });
  assert.equal(tracked.structuredContent.status, 'PLACED');

  const otherUserCart = await otherClient.callTool({
    name: 'view_cart',
    arguments: {}
  });
  assert.deepEqual(otherUserCart.structuredContent.items, []);

  const otherUserOrder = await otherClient.callTool({
    name: 'track_order',
    arguments: { order_id: placed.structuredContent.orderId }
  });
  assert.equal(otherUserOrder.isError, true);
  assert.match(otherUserOrder.content[0].text, /order not found/i);
});

test('MCP rejects high-value orders without the flag and accepts them with it', async (t) => {
  const serviceOptions = createOrderServices();
  const fixture = await createFixture({
    serverOptions: serviceOptions,
    users: []
  });
  t.after(() => fixture.close());
  const evalResponse = await request(fixture.app)
    .post('/api/eval/token')
    .send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 3000
    });
  assert.equal(evalResponse.status, 200);
  const client = await fixture.createClient(evalResponse.body.token);
  t.after(() => client.close());

  const added = await client.callTool({
    name: 'add_to_cart',
    arguments: { dish_id: 'D0001', quantity: 21 }
  });
  assert.equal(added.structuredContent.total, 2100);
  const preview = await client.callTool({
    name: 'preview_order',
    arguments: {}
  });
  assert.equal(preview.structuredContent.total, 2100);

  const withoutFlag = await client.callTool({
    name: 'place_order',
    arguments: { confirmation_id: preview.structuredContent.confirmationId }
  });
  assert.equal(withoutFlag.isError, true);
  assert.match(withoutFlag.content[0].text, /High-value orders require/);

  const withFlag = await client.callTool({
    name: 'place_order',
    arguments: {
      confirmation_id: preview.structuredContent.confirmationId,
      confirm_high_value: true
    }
  });
  assert.equal(withFlag.isError, undefined);
  assert.equal(withFlag.structuredContent.total, 2100);
});

test('MCP place_order validates missing and unknown confirmation IDs', async (t) => {
  const serviceOptions = createOrderServices();
  let placeOrderCalls = 0;
  const placeOrder = serviceOptions.placeOrderService;
  serviceOptions.placeOrderService = async (...args) => {
    placeOrderCalls += 1;
    return placeOrder(...args);
  };
  const fixture = await createFixture({ serverOptions: serviceOptions });
  t.after(() => fixture.close());
  const client = await fixture.createClient('token-one');
  t.after(() => client.close());

  const callPlaceOrder = (confirmationId) =>
    client.callTool({
      name: 'place_order',
      arguments:
        confirmationId === undefined
          ? {}
          : { confirmation_id: confirmationId }
    });

  const missing = await callPlaceOrder();
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /Confirmation ID is required/);

  const blank = await callPlaceOrder('');
  assert.equal(blank.isError, true);
  assert.match(blank.content[0].text, /Confirmation ID is required/);

  const fakeId = await callPlaceOrder('fake-confirmation');
  assert.equal(fakeId.isError, true);
  assert.match(fakeId.content[0].text, /Confirmation ID is unknown/);
  assert.equal(placeOrderCalls, 1);
});

test('MCP client cannot initialize without a bearer token', async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.close());
  const client = new Client({ name: 'twiggy-unauthenticated-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(fixture.url);
  t.after(async () => {
    await client.close();
    await transport.close();
  });

  await assert.rejects(client.connect(transport));
});

test('MCP restaurant tools filter by profile, hide closed venues, and cap results', async (t) => {
  const restaurants = Array.from({ length: 12 }, (_, index) => ({
    id: `R${String(index + 1).padStart(3, '0')}`,
    name: `Restaurant ${index + 1}`,
    city: index === 11 ? 'Mumbai' : 'Bengaluru',
    cuisine: 'Biryani',
    lat: 12.9 + index / 100,
    lng: 77.6,
    rating: 4.5,
    open_hours: '00:00-23:59',
    is_open: index !== 10,
    price_band: 2
  }));
  const dishes = restaurants.flatMap((restaurant) => [
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `${restaurant.id}-D${index + 1}`,
      restaurant_id: restaurant.id,
      name: `Veg item ${index + 1}`,
      veg_type: 'veg',
      jain_friendly: true,
      spice_level: index + 1,
      allergens: [],
      price: 100,
      prep_minutes: 10,
      rating: 4.5
    })),
    {
      id: `${restaurant.id}-PEANUT`,
      restaurant_id: restaurant.id,
      name: 'Peanut item',
      veg_type: 'veg',
      jain_friendly: true,
      spice_level: 5,
      allergens: ['peanut'],
      price: 100,
      prep_minutes: 10,
      rating: 4
    },
    {
      id: `${restaurant.id}-EGG`,
      restaurant_id: restaurant.id,
      name: 'Egg item',
      veg_type: 'egg',
      jain_friendly: false,
      spice_level: 5,
      allergens: [],
      price: 100,
      prep_minutes: 10,
      rating: 4
    }
  ]);
  const RestaurantModel = {
    find: (filter) =>
      query(() => restaurants.filter((restaurant) => restaurant.city === filter.city)),
    findOne: (filter) =>
      query(() => restaurants.find((restaurant) => restaurant.id === filter.id) || null)
  };
  const DishModel = {
    find: (filter) => {
      if (filter.restaurant_id && filter.restaurant_id.$in) {
        return query(() =>
          dishes.filter((dish) => filter.restaurant_id.$in.includes(dish.restaurant_id))
        );
      }
      return query(() =>
        dishes.filter((dish) => dish.restaurant_id === filter.restaurant_id)
      );
    }
  };
  const fixture = await createFixture({
    serverOptions: { RestaurantModel, DishModel },
    users: [
      {
        _id: 'U001',
        token: 'token-one',
        ...validProfile,
        allergens: ['peanut']
      }
    ]
  });
  t.after(() => fixture.close());
  const client = await fixture.createClient('token-one');
  t.after(() => client.close());

  const search = await client.callTool({
    name: 'search_restaurants',
    arguments: {}
  });
  const results = search.structuredContent.restaurants;
  assert.equal(results?.length, 10, JSON.stringify(search));
  assert.ok(results.every((restaurant) => restaurant.city === 'Bengaluru'));
  assert.ok(results.every((restaurant) => restaurant.status === 'open'));
  assert.ok(results.every((restaurant) => restaurant.dishes.length === 3));
  assert.ok(
    results.every((restaurant) =>
      restaurant.dishes.every(
        (dish) => dish.veg_type === 'veg' && !dish.allergens.includes('peanut')
      )
    )
  );
  assert.equal(
    results.some((restaurant) =>
      Object.prototype.hasOwnProperty.call(restaurant, 'description')
    ),
    false
  );

  const spicy = await client.callTool({
    name: 'search_restaurants',
    arguments: { min_spice: 5 }
  });
  assert.ok(
    spicy.structuredContent.restaurants.every((restaurant) =>
      restaurant.dishes.every((dish) => dish.spice_level >= 5)
    )
  );

  const tools = await client.listTools();
  const searchTool = tools.tools.find((tool) => tool.name === 'search_restaurants');
  assert.match(searchTool.description, /query.*dish names, restaurant names, and cuisine/i);
  assert.match(searchTool.description, /min_spice and max_spice/i);
  const filtered = await client.callTool({
    name: 'search_restaurants',
    arguments: {
      query: 'RESTAURANT 2',
      cuisine: 'bir',
      min_spice: 2,
      max_spice: 3
    }
  });
  assert.deepEqual(
    filtered.structuredContent.restaurants.map(({ id, dishes: matchingDishes }) => ({
      id,
      spiceLevels: matchingDishes.map(({ spice_level }) => spice_level)
    })),
    [{ id: 'R002', spiceLevels: [2, 3] }]
  );

  const menu = await client.callTool({
    name: 'get_menu',
    arguments: { restaurant_id: 'R001' }
  });
  assert.ok(menu.structuredContent.dishes.length > 0);
  assert.ok(
    menu.structuredContent.dishes.every(
      (dish) => dish.veg_type === 'veg' && !dish.allergens.includes('peanut')
    )
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(menu.structuredContent.restaurant, 'description'),
    false
  );
});
