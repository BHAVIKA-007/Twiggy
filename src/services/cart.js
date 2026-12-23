import Cart from '../models/cart.js';
import Dish from '../models/dish.js';
import Restaurant from '../models/restaurant.js';
import User from '../models/user.js';
import { isDishAllowed, normalizeAllergen } from './policy.js';
import { getRestaurantStatus } from './restaurant-status.js';

function executeLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function requireIdentifier(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new TypeError(`${label} is required`);
  }
}

function validateQuantity(quantity, mode) {
  if (!Number.isSafeInteger(quantity) || quantity < (mode === 'set' ? 0 : 1)) {
    throw new TypeError(
      mode === 'set'
        ? 'quantity must be a non-negative integer in set mode'
        : 'quantity must be a positive integer'
    );
  }
}

function normalizeAllergenList(allergens, label) {
  if (!Array.isArray(allergens)) {
    throw new TypeError(`${label} must be an array`);
  }

  const normalized = Array.from(allergens, normalizeAllergen);
  if (normalized.some((allergen) => allergen === null)) {
    throw new Error(`${label} contains an unknown allergen`);
  }

  return [...new Set(normalized)].sort();
}

function mergeAllergens(saved, requested) {
  return [...new Set([...saved, ...requested])].sort();
}

function assertUser(user) {
  if (!user) throw new Error('User not found');
  if (!Array.isArray(user.allergens)) {
    throw new Error('User allergen data is missing or invalid');
  }
  if (!Number.isFinite(user.budget) || user.budget < 0) {
    throw new Error('User budget is missing or invalid');
  }
}

function assertCartItems(items) {
  if (!Array.isArray(items)) throw new Error('Cart item data is invalid');

  const dishIds = new Set();
  for (const item of items) {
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
}

function assertItemsBelongToRestaurant(items, dishesById, restaurantId) {
  if (items.length > 0 && !restaurantId) {
    throw new Error('Cart restaurant data is missing');
  }

  for (const item of items) {
    if (dishesById.get(item.dishId).restaurant_id !== restaurantId) {
      throw new Error('Cart contains dishes from multiple restaurants');
    }
  }
}

function assertAllowed(user, dish) {
  if (!isDishAllowed(user, dish)) {
    throw new Error(`Dish ${dish.id} violates the user's diet or allergen policy`);
  }
}

function findExclusionConflicts(items, dishesById, excludeAllergens) {
  return items.reduce((conflicts, item) => {
    const dish = dishesById.get(item.dishId);
    const allergens = Array.from(dish.allergens, normalizeAllergen).filter(
      (allergen) => excludeAllergens.includes(allergen)
    );

    if (allergens.length > 0) {
      conflicts.push({
        dishId: dish.id,
        name: dish.name,
        quantity: item.quantity,
        allergens: [...new Set(allergens)].sort()
      });
    }

    return conflicts;
  }, []);
}

function createConflictError(conflicts) {
  const items = conflicts
    .map(
      ({ dishId, name, allergens }) =>
        `${name} (${dishId}; ${allergens.join(', ')})`
    )
    .join('; ');

  return new Error(`Cart allergen exclusions conflict with: ${items}`);
}

function assertDishPrice(dish) {
  if (
    !dish ||
    typeof dish.id !== 'string' ||
    typeof dish.name !== 'string' ||
    !Number.isFinite(dish.price) ||
    dish.price < 0
  ) {
    throw new Error(`Dish ${dish && dish.id ? dish.id : 'unknown'} has invalid data`);
  }
}

function toCartView(
  userId,
  restaurant,
  dishesById,
  items,
  excludeAllergens,
  maxTotal,
  conflicts,
  clock
) {
  const cartItems = items
    .map((item) => {
      const dish = dishesById.get(item.dishId);
      assertDishPrice(dish);

      const lineTotal = dish.price * item.quantity;
      if (!Number.isFinite(lineTotal)) {
        throw new Error(`Dish ${dish.id} has an invalid cart line total`);
      }
      return {
        dishId: dish.id,
        name: dish.name,
        quantity: item.quantity,
        unitPrice: dish.price,
        lineTotal
      };
    })
    .sort((left, right) => left.dishId.localeCompare(right.dishId));
  const total = cartItems.reduce((sum, item) => sum + item.lineTotal, 0);
  if (!Number.isFinite(total)) throw new Error('Cart total is invalid');

  return {
    userId: String(userId),
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          status: getRestaurantStatus(restaurant, clock)
        }
      : null,
    items: cartItems,
    excludeAllergens,
    maxTotal,
    conflicts,
    subtotal: total,
    total
  };
}

export function createCartService({
  CartModel = Cart,
  DishModel = Dish,
  RestaurantModel = Restaurant,
  UserModel = User,
  clock = () => new Date()
} = {}) {
  async function getUser(userId) {
    const user = await executeLean(UserModel.findById(userId));
    assertUser(user);
    return user;
  }

  async function getCart(userId) {
    const cart = await executeLean(CartModel.findOne({ userId }));
    if (!cart) {
      return {
        userId,
        restaurantId: null,
        items: [],
        excludeAllergens: [],
        maxTotal: null,
        exists: false
      };
    }

    assertCartItems(cart.items);
    if (cart.items.length > 0 && !cart.restaurantId) {
      throw new Error('Cart restaurant data is missing');
    }
    const maxTotal = cart.maxTotal === undefined ? null : cart.maxTotal;
    if (
      maxTotal !== null &&
      (!Number.isFinite(maxTotal) || maxTotal <= 0)
    ) {
      throw new Error('Saved cart maxTotal is invalid');
    }
    return {
      userId,
      restaurantId: cart.restaurantId || null,
      items: cart.items.map(({ dishId, quantity }) => ({ dishId, quantity })),
      excludeAllergens: normalizeAllergenList(
        cart.excludeAllergens,
        'Saved allergen exclusions'
      ),
      maxTotal,
      exists: true
    };
  }

  async function getDishes(items) {
    if (items.length === 0) return new Map();

    const ids = [...new Set(items.map((item) => item.dishId))];
    const dishes = await executeLean(DishModel.find({ id: { $in: ids } }));
    if (!Array.isArray(dishes)) throw new Error('Dish query returned invalid data');
    const dishesById = new Map(dishes.map((dish) => [dish.id, dish]));

    if (ids.some((id) => !dishesById.has(id))) {
      throw new Error('Cart contains a dish that no longer exists');
    }
    return dishesById;
  }

  async function getRestaurant(restaurantId) {
    const restaurant = await executeLean(
      RestaurantModel.findOne({ id: restaurantId })
    );
    if (!restaurant) throw new Error('Cart restaurant not found');
    return restaurant;
  }

  async function viewCart(userId) {
    requireIdentifier(userId, 'userId');
    const [user, cart] = await Promise.all([
      getUser(userId),
      getCart(userId)
    ]);
    const dishesById = await getDishes(cart.items);
    assertItemsBelongToRestaurant(
      cart.items,
      dishesById,
      cart.restaurantId
    );

    for (const item of cart.items) {
      const dish = dishesById.get(item.dishId);
      assertAllowed(user, dish);
      assertDishPrice(dish);
    }
    const conflicts = findExclusionConflicts(
      cart.items,
      dishesById,
      cart.excludeAllergens
    );

    const restaurant =
      cart.items.length > 0 ? await getRestaurant(cart.restaurantId) : null;

    return toCartView(
      userId,
      restaurant,
      dishesById,
      cart.items,
      cart.excludeAllergens,
      cart.maxTotal,
      conflicts,
      clock
    );
  }

  async function saveCart(
    userId,
    restaurantId,
    items,
    excludeAllergens,
    maxTotal
  ) {
    const saved = await executeLean(
      CartModel.findOneAndUpdate(
        { userId },
        {
          $set: {
            userId,
            restaurantId,
            items,
            excludeAllergens,
            maxTotal
          },
          $inc: { revision: 1 }
        },
        {
          returnDocument: 'after',
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true
        }
      )
    );
    if (!saved) throw new Error('Cart could not be saved');
  }

  async function addToCart(userId, dishId, quantity, options = {}) {
    requireIdentifier(userId, 'userId');
    requireIdentifier(dishId, 'dishId');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('options must be an object');
    }

    const { mode = 'add', excludeAllergens = [], maxTotal } = options;
    if (mode !== 'add' && mode !== 'set') {
      throw new TypeError('mode must be "add" or "set"');
    }
    validateQuantity(quantity, mode);
    const requestedExclusions = normalizeAllergenList(
      excludeAllergens,
      'excludeAllergens'
    );
    if (
      maxTotal !== undefined &&
      (!Number.isFinite(maxTotal) || maxTotal <= 0)
    ) {
      throw new TypeError('maxTotal must be a positive number');
    }

    const [user, cart] = await Promise.all([
      getUser(userId),
      getCart(userId)
    ]);
    const exclusions = mergeAllergens(
      cart.excludeAllergens,
      requestedExclusions
    );
    const nextMaxTotal =
      maxTotal === undefined ? cart.maxTotal : maxTotal;
    const nextItems = cart.items.map(({ dishId: existingId, quantity: current }) => ({
      dishId: existingId,
      quantity: current
    }));
    const existingIndex = nextItems.findIndex((item) => item.dishId === dishId);
    const previousQuantity =
      existingIndex === -1 ? 0 : nextItems[existingIndex].quantity;
    const isNonIncreasingSet =
      mode === 'set' && quantity <= previousQuantity;
    const isRemoval = mode === 'set' && quantity === 0;

    const currentDishes = await getDishes(cart.items);
    assertItemsBelongToRestaurant(
      cart.items,
      currentDishes,
      cart.restaurantId
    );
    for (const item of cart.items) {
      assertAllowed(user, currentDishes.get(item.dishId));
      assertDishPrice(currentDishes.get(item.dishId));
    }

    const currentConflicts = findExclusionConflicts(
      cart.items,
      currentDishes,
      exclusions
    );
    if (!isRemoval && currentConflicts.length > 0) {
      await saveCart(
        userId,
        cart.restaurantId,
        cart.items,
        exclusions,
        cart.items.length > 0 ? nextMaxTotal : null
      );
      throw createConflictError(currentConflicts);
    }

    if (isRemoval) {
      if (existingIndex !== -1) nextItems.splice(existingIndex, 1);
    } else {
      const selectedDish = await executeLean(
        DishModel.findOne({ id: dishId })
      );
      if (!selectedDish) throw new Error(`Dish ${dishId} not found`);
      assertDishPrice(selectedDish);

      const restaurantId = selectedDish.restaurant_id;
      if (cart.restaurantId && cart.restaurantId !== restaurantId) {
        throw new Error('A cart can contain dishes from only one restaurant');
      }

      const restaurant = await getRestaurant(restaurantId);
      if (getRestaurantStatus(restaurant, clock) !== 'open') {
        throw new Error('Restaurant is closed');
      }

      assertAllowed(user, selectedDish);
      const requestedDishConflicts = findExclusionConflicts(
        [{ dishId, quantity }],
        new Map([[dishId, selectedDish]]),
        exclusions
      );
      if (requestedDishConflicts.length > 0) {
        await saveCart(
          userId,
          cart.restaurantId,
          cart.items,
          exclusions,
          cart.items.length > 0 ? nextMaxTotal : null
        );
        throw createConflictError(requestedDishConflicts);
      }

      const nextQuantity =
        mode === 'add'
          ? (existingIndex === -1 ? 0 : nextItems[existingIndex].quantity) + quantity
          : quantity;
      if (existingIndex === -1) {
        nextItems.push({ dishId, quantity: nextQuantity });
      } else {
        nextItems[existingIndex].quantity = nextQuantity;
      }
    }

    assertCartItems(nextItems);
    const dishesById = await getDishes(nextItems);
    const nextRestaurantId =
      nextItems.length === 0
        ? null
        : cart.restaurantId || dishesById.get(nextItems[0].dishId).restaurant_id;
    assertItemsBelongToRestaurant(
      nextItems,
      dishesById,
      nextRestaurantId
    );
    for (const item of nextItems) {
      const dish = dishesById.get(item.dishId);
      assertAllowed(user, dish);
      assertDishPrice(dish);
    }
    const subtotal = nextItems.reduce(
      (sum, item) => sum + dishesById.get(item.dishId).price * item.quantity,
      0
    );
    if (!Number.isFinite(subtotal)) throw new Error('Cart total is invalid');
    const savedMaxTotal = nextItems.length === 0 ? null : nextMaxTotal;
    const cap = savedMaxTotal === null ? user.budget : savedMaxTotal;
    if (subtotal > cap && !isNonIncreasingSet) {
      throw new Error(`Cart total ${subtotal} exceeds the allowed maximum ${cap}`);
    }

    if (
      cart.exists ||
      nextItems.length > 0 ||
      exclusions.length > 0 ||
      savedMaxTotal !== null
    ) {
      await saveCart(userId, nextRestaurantId, nextItems, exclusions, savedMaxTotal);
    }

    return viewCart(userId);
  }

  return { addToCart, viewCart };
}

const cartService = createCartService();

export const addToCart = cartService.addToCart;
export const viewCart = cartService.viewCart;
