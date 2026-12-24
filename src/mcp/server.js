import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import Dish from '../models/dish.js';
import Restaurant from '../models/restaurant.js';
import { addToCart, viewCart } from '../services/cart.js';
import {
  CITIES,
  createRestaurantSearchService,
  toDishResponse,
  toRestaurantResponse
} from '../services/restaurant-search.js';
import { getRestaurantStatus } from '../services/restaurant-status.js';
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder
} from '../services/order.js';
import { isDishAllowed } from '../services/policy.js';
import { chatOrderApprovalStore } from '../services/chat-order-approval.js';

const restaurantSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    lat: z.number(),
    lng: z.number(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    price_band: z.number(),
    status: z.enum(['open', 'closed'])
  })
  .strict();

const dishSchema = z
  .object({
    id: z.string(),
    restaurant_id: z.string(),
    name: z.string(),
    veg_type: z.string(),
    jain_friendly: z.boolean(),
    spice_level: z.number(),
    allergens: z.array(z.string()),
    price: z.number(),
    prep_minutes: z.number(),
    rating: z.number()
  })
  .strict();

const searchDishSchema = dishSchema.extend({
  eta_minutes: z.number()
});

const searchOutputSchema = z
  .object({
    restaurants: z.array(
      restaurantSchema.extend({ dishes: z.array(searchDishSchema) }).strict()
    )
  })
  .strict();

const menuOutputSchema = z
  .object({
    restaurant: restaurantSchema,
    dishes: z.array(dishSchema)
  })
  .strict();

const cartOutputSchema = z
  .object({
    userId: z.string(),
    restaurant: z
      .union([
        z
          .object({
            id: z.string(),
            name: z.string(),
            status: z.enum(['open', 'closed'])
          }),
        z.literal(null)
      ]),
    items: z.array(
      z
        .object({
          dishId: z.string(),
          name: z.string(),
          quantity: z.number().int(),
          unitPrice: z.number(),
          lineTotal: z.number()
        })
        .strict()
    ),
    excludeAllergens: z.array(z.string()),
    maxTotal: z.union([z.number(), z.literal(null)]),
    conflicts: z.array(
      z
        .object({
          dishId: z.string(),
          name: z.string(),
          quantity: z.number().int(),
          allergens: z.array(z.string())
        })
        .strict()
    ),
    subtotal: z.number(),
    total: z.number()
  })
  .strict();

const destinationSchema = z
  .object({
    city: z.string(),
    lat: z.number(),
    lng: z.number()
  })
  .strict();

const previewOutputSchema = z
  .object({
    confirmationId: z.string(),
    total: z.number(),
    etaMinutes: z.number().int(),
    destination: destinationSchema,
    expiresAt: z.iso.datetime()
  })
  .strict();

const orderItemSchema = z
  .object({
    dishId: z.string(),
    name: z.string(),
    quantity: z.number().int(),
    unitPrice: z.number(),
    lineTotal: z.number()
  })
  .strict();

const placeOrderOutputSchema = z
  .object({
    orderId: z.string(),
    confirmationId: z.string(),
    restaurantId: z.string(),
    items: z.array(orderItemSchema),
    total: z.number(),
    etaMinutes: z.number().int(),
    destination: destinationSchema,
    status: z.literal('PLACED'),
    createdAt: z.iso.datetime()
  })
  .strict();

const trackedOrderOutputSchema = z
  .object({
    orderId: z.string(),
    confirmationId: z.string(),
    restaurantId: z.string(),
    restaurantName: z.string(),
    items: z.array(orderItemSchema),
    city: z.string(),
    deliveryAddress: z.string(),
    destination: destinationSchema,
    total: z.number(),
    etaMinutes: z.number().int(),
    status: z.enum([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED'
    ]),
    createdAt: z.iso.datetime(),
    cancelledAt: z.iso.datetime().optional()
  })
  .strict();

const noArgumentsSchema = z.object({}).strict();
const restaurantIdSchema = z
  .object({
    restaurant_id: z.string().regex(/^R\d{3}$/)
  })
  .strict();
const cartInputSchema = z
  .object({
    dish_id: z.string().min(1),
    quantity: z.number().int().nonnegative(),
    mode: z.enum(['add', 'set']).default('add'),
    exclude_allergens: z.array(z.string()).default([]),
    max_total: z.number().positive().optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (input.mode === 'add' && input.quantity < 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'quantity must be a positive integer in add mode',
        path: ['quantity']
      });
    }
  });

function executeLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function success(value) {
  return { structuredContent: value };
}

function toolError(error) {
  if (!(error instanceof Error)) throw error;
  return {
    isError: true,
    content: [{ type: 'text', text: error.message }]
  };
}

async function runTool(handler) {
  try {
    return success(await handler());
  } catch (error) {
    return toolError(error);
  }
}

export function createTwiggyMcpServer({
  user,
  RestaurantModel = Restaurant,
  DishModel = Dish,
  clock = () => new Date(),
  searchService = createRestaurantSearchService({
    RestaurantModel,
    DishModel,
    clock
  }),
  addToCartService = addToCart,
  viewCartService = viewCart,
  previewOrderService = previewOrder,
  placeOrderService = placeOrder,
  trackOrderService = trackOrder,
  cancelOrderService = cancelOrder,
  orderApprovalStore = chatOrderApprovalStore
}) {
  if (!user || user._id === undefined || user._id === null) {
    throw new TypeError('Authenticated user is required');
  }

  const userId = String(user._id);
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0'
  });

  server.registerTool(
    'search_restaurants',
    {
      description:
        'Search open restaurants and menu items allowed by the authenticated user profile. Optional parameters: city limits results to a city (defaults to the profile city); query is a case-insensitive partial match against dish names, restaurant names, and cuisine; cuisine is a case-insensitive partial cuisine match; veg filters to vegetarian dishes; max_price sets the maximum dish price; min_rating sets the minimum restaurant rating; max_eta sets the maximum dish ETA in minutes; min_spice and max_spice set inclusive spice-level bounds.',
      inputSchema: z
        .object({
          city: z.enum(CITIES).optional(),
          query: z.string().trim().min(1).max(100).optional(),
          cuisine: z.string().trim().min(1).max(100).optional(),
          veg: z.boolean().optional(),
          max_price: z.number().finite().nonnegative().optional(),
          min_rating: z.number().min(0).max(5).optional(),
          max_eta: z.number().int().nonnegative().optional(),
          min_spice: z.number().int().min(1).max(5).optional(),
          max_spice: z.number().int().min(0).max(5).optional()
        })
        .strict(),
      outputSchema: searchOutputSchema
    },
    (input) =>
      runTool(async () => ({
        restaurants: await searchService.searchRestaurants(
          {
            city: input.city || user.city,
            query: input.query,
            cuisine: input.cuisine,
            veg: input.veg,
            maxPrice: input.max_price,
            minRating: input.min_rating,
            maxEta: input.max_eta,
            minSpice: input.min_spice,
            maxSpice: input.max_spice
          },
          {
            user,
            hideClosed: true,
            restaurantLimit: 10,
            dishesPerRestaurant: 3
          }
        )
      }))
  );

  server.registerTool(
    'get_menu',
    {
      description: 'Get a restaurant menu filtered by the authenticated user profile.',
      inputSchema: restaurantIdSchema,
      outputSchema: menuOutputSchema
    },
    (input) =>
      runTool(async () => {
        const restaurant = await executeLean(
          RestaurantModel.findOne({ id: input.restaurant_id })
        );
        if (!restaurant) throw new Error('Restaurant not found');

        const dishes = await executeLean(
          DishModel.find({ restaurant_id: restaurant.id })
        );
        return {
          restaurant: toRestaurantResponse(
            restaurant,
            getRestaurantStatus(restaurant, clock)
          ),
          dishes: dishes
            .filter((dish) => isDishAllowed(user, dish))
            .sort((left, right) => left.id.localeCompare(right.id))
            .map((dish) => toDishResponse(dish))
        };
      })
  );

  server.registerTool(
    'add_to_cart',
    {
      description: 'Add or update an item in the authenticated user cart.',
      inputSchema: cartInputSchema,
      outputSchema: cartOutputSchema
    },
    (input) =>
      runTool(async () => {
        await orderApprovalStore.invalidateUserPreviews(userId);
        return addToCartService(userId, input.dish_id, input.quantity, {
          mode: input.mode,
          excludeAllergens: input.exclude_allergens,
          maxTotal: input.max_total
        });
      })
  );

  server.registerTool(
    'view_cart',
    {
      description: 'View the authenticated user cart.',
      inputSchema: noArgumentsSchema,
      outputSchema: cartOutputSchema
    },
    () => runTool(() => viewCartService(userId))
  );

  server.registerTool(
    'preview_order',
    {
      description: 'Preview the authenticated user cart and issue a confirmation ID.',
      inputSchema: noArgumentsSchema,
      outputSchema: previewOutputSchema
    },
    () => runTool(() => previewOrderService(userId))
  );

  server.registerTool(
    'place_order',
    {
      description:
        'Place an order using a valid preview confirmation ID. Set confirm_high_value to true when the total exceeds ₹2000.',
      inputSchema: z
        .object({
          confirmation_id: z.string().optional(),
          confirm_high_value: z.boolean().optional()
        })
        .strict(),
      outputSchema: placeOrderOutputSchema
    },
    (input) =>
      runTool(async () => {
        if (
          input.confirmation_id === undefined ||
          input.confirmation_id === null ||
          String(input.confirmation_id).trim() === ''
        ) {
          throw new Error('Confirmation ID is required');
        }
        const placed = await placeOrderService(userId, input.confirmation_id, {
          confirmHighValue: input.confirm_high_value === true
        });
        await orderApprovalStore.invalidateUserPreviews(userId);
        return placed;
      })
  );

  server.registerTool(
    'track_order',
    {
      description: 'Track an order owned by the authenticated user.',
      inputSchema: z.object({ order_id: z.string().min(1) }).strict(),
      outputSchema: trackedOrderOutputSchema
    },
    (input) => runTool(() => trackOrderService(userId, input.order_id))
  );

  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel a cancellable order owned by the authenticated user.',
      inputSchema: z.object({ order_id: z.string().min(1) }).strict(),
      outputSchema: trackedOrderOutputSchema
    },
    (input) => runTool(() => cancelOrderService(userId, input.order_id))
  );

  return server;
}
