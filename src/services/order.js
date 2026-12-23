import { createHash, randomUUID } from 'node:crypto';
import Cart from '../models/cart.js';
import Dish from '../models/dish.js';
import Order from '../models/order.js';
import OrderConfirmation from '../models/order-confirmation.js';
import Restaurant from '../models/restaurant.js';
import User from '../models/user.js';
import { averageCityCoordinates, estimateEtaMinutes } from './delivery-eta.js';
import { isDishAllowed, normalizeAllergen } from './policy.js';
import { getRestaurantStatus } from './restaurant-status.js';

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
const HIGH_VALUE_THRESHOLD = 2000;
const ORDER_STATUS = 'PLACED';
const PLACED_END_ETA_FRACTION = 0.1;
const ACCEPTED_END_ETA_FRACTION = 0.2;
const PREPARING_END_ETA_FRACTION = 0.7;
const OUT_FOR_DELIVERY_END_ETA_FRACTION = 1;
const MINUTES_TO_MILLISECONDS = 60 * 1000;
const CANCELLABLE_ORDER_STATUSES = ['PLACED', 'ACCEPTED'];

function executeLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function requireIdentifier(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new TypeError(`${label} is required`);
  }
}

function assertClockDate(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError('clock must return a valid Date');
  }
  return value;
}

function getOrderStatus(order, now) {
  if (order.status === 'CANCELLED') return 'CANCELLED';

  const createdAt = new Date(order.createdAt);
  if (
    Number.isNaN(createdAt.getTime()) ||
    !Number.isSafeInteger(order.etaMinutes) ||
    order.etaMinutes < 0
  ) {
    throw new Error('Order tracking data is invalid');
  }

  const elapsedMs = now.getTime() - createdAt.getTime();
  if (elapsedMs < 0) return 'PLACED';

  const etaMs = order.etaMinutes * MINUTES_TO_MILLISECONDS;
  if (etaMs === 0 || elapsedMs >= etaMs * OUT_FOR_DELIVERY_END_ETA_FRACTION) {
    return 'DELIVERED';
  }
  if (elapsedMs >= etaMs * PREPARING_END_ETA_FRACTION) {
    return 'OUT_FOR_DELIVERY';
  }
  if (elapsedMs >= etaMs * ACCEPTED_END_ETA_FRACTION) {
    return 'PREPARING';
  }
  if (elapsedMs >= etaMs * PLACED_END_ETA_FRACTION) {
    return 'ACCEPTED';
  }
  return 'PLACED';
}

function orderResult(order, status) {
  const result = {
    orderId: String(order._id),
    confirmationId: order.confirmationId,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurantName,
    items: order.items,
    city: order.city,
    deliveryAddress: order.deliveryAddress,
    destination: order.destination,
    total: order.total,
    etaMinutes: order.etaMinutes,
    status,
    createdAt: new Date(order.createdAt).toISOString()
  };
  if (order.cancelledAt) {
    result.cancelledAt = new Date(order.cancelledAt).toISOString();
  }
  return result;
}

function normalizeAllergens(values, label) {
  if (!Array.isArray(values)) throw new Error(`${label} is missing or invalid`);

  const normalized = Array.from(values, normalizeAllergen);
  if (normalized.some((allergen) => allergen === null)) {
    throw new Error(`${label} contains an unknown allergen`);
  }
  return [...new Set(normalized)].sort();
}

function findExcludedAllergens(dish, exclusions) {
  return [...new Set(
    Array.from(dish.allergens, normalizeAllergen).filter((allergen) =>
      exclusions.includes(allergen)
    )
  )].sort();
}

function conflictError(conflicts) {
  const names = conflicts
    .map(({ name, dishId, allergens }) =>
      `${name} (${dishId}; ${allergens.join(', ')})`
    )
    .join('; ');
  return new Error(`Order refused because cart exclusions conflict with: ${names}`);
}

function fingerprintFor(snapshot) {
  const fingerprintData = {
    userId: String(snapshot.user._id),
    profile: {
      diet: snapshot.user.diet,
      allergens: snapshot.user.allergens,
      budget: snapshot.user.budget,
      city: snapshot.user.city,
      address: snapshot.user.address
    },
    restaurant: {
      id: snapshot.restaurant.id,
      lat: snapshot.restaurant.lat,
      lng: snapshot.restaurant.lng,
      is_open: snapshot.restaurant.is_open,
      open_hours: snapshot.restaurant.open_hours
    },
    destination: snapshot.destination,
    cart: {
      revision: snapshot.cartRevision,
      restaurantId: snapshot.cart.restaurantId,
      excludeAllergens: snapshot.excludeAllergens,
      maxTotal: snapshot.maxTotal,
      items: snapshot.items.map((item) => ({
        dishId: item.dishId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        prepMinutes: item.prepMinutes
      }))
    },
    total: snapshot.total,
    etaMinutes: snapshot.etaMinutes
  };

  return createHash('sha256').update(JSON.stringify(fingerprintData)).digest('hex');
}

export function createOrderService({
  CartModel = Cart,
  DishModel = Dish,
  OrderModel = Order,
  OrderConfirmationModel = OrderConfirmation,
  RestaurantModel = Restaurant,
  UserModel = User,
  clock = () => new Date(),
  confirmationIdGenerator = randomUUID
} = {}) {
  async function buildSnapshot(userId, now) {
    const user = await executeLean(UserModel.findById(userId));
    if (!user) throw new Error('User not found');
    if (
      !Array.isArray(user.allergens) ||
      !Number.isFinite(user.budget) ||
      user.budget < 0 ||
      typeof user.city !== 'string' ||
      user.city.trim() === '' ||
      typeof user.address !== 'string' ||
      user.address.trim() === ''
    ) {
      throw new Error('User profile is incomplete or invalid');
    }

    const cart = await executeLean(CartModel.findOne({ userId: user._id }));
    if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
      throw new Error('Cart is empty');
    }
    if (!cart.restaurantId) throw new Error('Cart restaurant data is missing');

    const excludeAllergens = normalizeAllergens(
      cart.excludeAllergens,
      'Saved allergen exclusions'
    );
    const maxTotal = cart.maxTotal === undefined ? null : cart.maxTotal;
    const cartRevision = cart.revision === undefined ? 0 : cart.revision;
    if (!Number.isSafeInteger(cartRevision) || cartRevision < 0) {
      throw new Error('Cart revision is invalid');
    }
    if (maxTotal !== null && (!Number.isFinite(maxTotal) || maxTotal <= 0)) {
      throw new Error('Saved cart maxTotal is invalid');
    }

    const dishIds = new Set();
    for (const item of cart.items) {
      if (
        !item ||
        typeof item.dishId !== 'string' ||
        item.dishId.trim() === '' ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 ||
        dishIds.has(item.dishId)
      ) {
        throw new Error('Cart item data is invalid');
      }
      dishIds.add(item.dishId);
    }

    const dishes = await executeLean(
      DishModel.find({ id: { $in: [...dishIds] } })
    );
    if (!Array.isArray(dishes)) throw new Error('Dish query returned invalid data');
    const dishesById = new Map(dishes.map((dish) => [dish.id, dish]));
    if ([...dishIds].some((id) => !dishesById.has(id))) {
      throw new Error('Cart contains a dish that no longer exists');
    }

    const conflicts = [];
    const items = cart.items
      .map(({ dishId, quantity }) => {
        const dish = dishesById.get(dishId);
        if (
          !dish ||
          typeof dish.name !== 'string' ||
          typeof dish.restaurant_id !== 'string' ||
          !Number.isFinite(dish.price) ||
          dish.price < 0 ||
          !Number.isSafeInteger(dish.prep_minutes) ||
          dish.prep_minutes < 0
        ) {
          throw new Error(`Dish ${dishId} has invalid order data`);
        }
        if (dish.restaurant_id !== cart.restaurantId) {
          throw new Error('Cart contains dishes from multiple restaurants');
        }
        if (!isDishAllowed(user, dish)) {
          throw new Error(`Dish ${dishId} violates the user's diet or allergen policy`);
        }

        const allergens = findExcludedAllergens(dish, excludeAllergens);
        if (allergens.length > 0) {
          conflicts.push({
            dishId: dish.id,
            name: dish.name,
            quantity,
            allergens
          });
        }

        return {
          dishId: dish.id,
          name: dish.name,
          quantity,
          unitPrice: dish.price,
          lineTotal: dish.price * quantity,
          prepMinutes: dish.prep_minutes
        };
      })
      .sort((left, right) => left.dishId.localeCompare(right.dishId));

    if (conflicts.length > 0) throw conflictError(conflicts);

    const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
    if (!Number.isFinite(total)) throw new Error('Order total is invalid');
    const limit = maxTotal === null ? user.budget : maxTotal;
    if (total > limit) {
      throw new Error(`Order total ${total} exceeds the allowed maximum ${limit}`);
    }

    const restaurant = await executeLean(
      RestaurantModel.findOne({ id: cart.restaurantId })
    );
    if (!restaurant) throw new Error('Cart restaurant not found');
    if (getRestaurantStatus(restaurant, () => now) !== 'open') {
      throw new Error('Restaurant is closed');
    }

    const cityRestaurants = await executeLean(
      RestaurantModel.find({ city: user.city })
    );
    if (!Array.isArray(cityRestaurants) || cityRestaurants.length === 0) {
      throw new Error(`No restaurant coordinates found for city ${user.city}`);
    }
    cityRestaurants.sort((left, right) => left.id.localeCompare(right.id));
    const coordinates = averageCityCoordinates(cityRestaurants);
    if (!Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lng)) {
      throw new Error(`Invalid restaurant coordinates for city ${user.city}`);
    }

    const destination = { city: user.city, ...coordinates };
    const etaMinutes = Math.max(
      ...items.map((item) =>
        estimateEtaMinutes(
          restaurant,
          { prep_minutes: item.prepMinutes },
          destination
        )
      )
    );
    if (!Number.isSafeInteger(etaMinutes)) throw new Error('Order ETA is invalid');

    return {
      user,
      cart,
      cartRevision,
      restaurant,
      items,
      total,
      limit,
      maxTotal,
      excludeAllergens,
      destination,
      etaMinutes
    };
  }

  async function previewOrder(userId) {
    requireIdentifier(userId, 'userId');
    const now = assertClockDate(clock());
    const snapshot = await buildSnapshot(userId, now);
    const confirmationId = confirmationIdGenerator();
    if (typeof confirmationId !== 'string' || confirmationId.trim() === '') {
      throw new Error('Confirmation ID generator returned an invalid ID');
    }
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
    const cartFingerprint = fingerprintFor(snapshot);

    await OrderConfirmationModel.create({
      confirmationId,
      userId: snapshot.user._id,
      cartFingerprint,
      expiresAt,
      usedAt: null
    });

    return {
      confirmationId,
      total: snapshot.total,
      etaMinutes: snapshot.etaMinutes,
      destination: snapshot.destination,
      expiresAt: expiresAt.toISOString()
    };
  }

  async function placeOrder(userId, confirmationId, options = {}) {
    requireIdentifier(userId, 'userId');
    if (
      confirmationId === undefined ||
      confirmationId === null ||
      String(confirmationId).trim() === ''
    ) {
      throw new Error('Confirmation ID is required');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('options must be an object');
    }
    if (
      options.confirmHighValue !== undefined &&
      typeof options.confirmHighValue !== 'boolean'
    ) {
      throw new TypeError('confirmHighValue must be a boolean');
    }

    const now = assertClockDate(clock());
    await validateConfirmation(confirmationId, userId, now);
    const snapshot = await buildSnapshot(userId, now);
    if (snapshot.total > HIGH_VALUE_THRESHOLD && options.confirmHighValue !== true) {
      throw new Error('High-value orders require confirmHighValue: true');
    }

    const cartFingerprint = fingerprintFor(snapshot);
    const claimed = await executeLean(
      OrderConfirmationModel.findOneAndUpdate(
        {
          confirmationId,
          userId: snapshot.user._id,
          cartFingerprint,
          expiresAt: { $gt: now },
          usedAt: null
        },
        { $set: { usedAt: now } },
        { returnDocument: 'after' }
      )
    );
    if (!claimed) {
      await validateConfirmation(confirmationId, userId, now);
      throw new Error('Confirmation does not match the current order details');
    }

    const orderData = {
      userId: snapshot.user._id,
      confirmationId,
      restaurantId: snapshot.restaurant.id,
      restaurantName: snapshot.restaurant.name,
      items: snapshot.items.map(({ prepMinutes, ...item }) => item),
      city: snapshot.user.city,
      deliveryAddress: snapshot.user.address,
      destination: snapshot.destination,
      total: snapshot.total,
      etaMinutes: snapshot.etaMinutes,
      status: ORDER_STATUS,
      createdAt: now
    };
    const order = await OrderModel.create(orderData);

    const clearedCart = await executeLean(
      CartModel.findOneAndUpdate(
        {
          _id: snapshot.cart._id,
          userId: snapshot.user._id,
          revision:
            snapshot.cart.revision === undefined
              ? { $exists: false }
              : snapshot.cartRevision,
          restaurantId: snapshot.cart.restaurantId,
          items: snapshot.cart.items,
          excludeAllergens: snapshot.cart.excludeAllergens,
          maxTotal: snapshot.maxTotal
        },
        {
          $set: {
            restaurantId: null,
            items: [],
            maxTotal: null
          },
          $inc: { revision: 1 }
        },
        { returnDocument: 'after', runValidators: true }
      )
    );
    if (!clearedCart) {
      const cleanup = await OrderModel.deleteOne({
        _id: order._id,
        userId: snapshot.user._id,
        confirmationId
      });
      if (cleanup.deletedCount !== 1) {
        throw new Error('Cart changed during order placement and the created order could not be rolled back');
      }
      throw new Error('Cart changed during order placement; confirmation cannot be reused');
    }

    return {
      orderId: String(order._id),
      confirmationId,
      restaurantId: orderData.restaurantId,
      items: orderData.items,
      total: orderData.total,
      etaMinutes: orderData.etaMinutes,
      destination: orderData.destination,
      status: orderData.status,
      createdAt: now.toISOString()
    };
  }

  async function validateConfirmation(confirmationId, userId, now) {
    const confirmation = await executeLean(
      OrderConfirmationModel.findOne({ confirmationId })
    );
    if (!confirmation) throw new Error('Confirmation ID is unknown');
    if (String(confirmation.userId) !== String(userId)) {
      throw new Error('Confirmation ID belongs to another user');
    }
    if (confirmation.usedAt !== null) {
      throw new Error('Confirmation ID has already been used');
    }
    const expiresAt = new Date(confirmation.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) {
      throw new Error('Confirmation expiry is invalid');
    }
    if (expiresAt <= now) throw new Error('Confirmation ID has expired');
  }

  async function trackOrder(userId, orderId) {
    requireIdentifier(userId, 'userId');
    requireIdentifier(orderId, 'orderId');
    const now = assertClockDate(clock());
    const order = await executeLean(
      OrderModel.findOne({ _id: orderId, userId })
    );
    if (!order) throw new Error('Order not found');

    return orderResult(order, getOrderStatus(order, now));
  }

  async function cancelOrder(userId, orderId) {
    requireIdentifier(userId, 'userId');
    requireIdentifier(orderId, 'orderId');
    const now = assertClockDate(clock());
    const order = await executeLean(
      OrderModel.findOne({ _id: orderId, userId })
    );
    if (!order) throw new Error('Order not found');

    const status = getOrderStatus(order, now);
    if (!CANCELLABLE_ORDER_STATUSES.includes(status)) {
      throw new Error(`Order cannot be cancelled from ${status}`);
    }

    const cancellationDeadline = new Date(
      now.getTime() -
        order.etaMinutes *
          MINUTES_TO_MILLISECONDS *
          ACCEPTED_END_ETA_FRACTION
    );
    const cancelled = await executeLean(
      OrderModel.findOneAndUpdate(
        {
          _id: order._id,
          userId: order.userId,
          etaMinutes: { $eq: order.etaMinutes, $gt: 0 },
          createdAt: {
            $eq: order.createdAt,
            $gt: cancellationDeadline
          },
          status: { $ne: 'CANCELLED' }
        },
        { $set: { status: 'CANCELLED', cancelledAt: now } },
        { returnDocument: 'after', runValidators: true }
      )
    );
    if (!cancelled) throw new Error('Order is no longer cancellable');

    return orderResult(cancelled, 'CANCELLED');
  }

  return { previewOrder, placeOrder, trackOrder, cancelOrder };
}

const orderService = createOrderService();

export const previewOrder = orderService.previewOrder;
export const placeOrder = orderService.placeOrder;
export const trackOrder = orderService.trackOrder;
export const cancelOrder = orderService.cancelOrder;
