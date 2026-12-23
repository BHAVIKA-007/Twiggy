import { Router } from 'express';
import { z } from 'zod';
import Dish from '../models/dish.js';
import Restaurant from '../models/restaurant.js';
import {
  CITIES,
  CUISINES,
  createRestaurantSearchService,
  toDishResponse,
  toRestaurantResponse
} from '../services/restaurant-search.js';
import { getRestaurantStatus } from '../services/restaurant-status.js';

function numberQuery(schema) {
  return z.preprocess(
    (value) => {
      if (value === undefined) return undefined;
      if (typeof value !== 'string' || value.trim() === '') return Number.NaN;
      return Number(value);
    },
    schema.optional()
  );
}

const querySchema = z
  .object({
    city: z.enum(CITIES),
    cuisine: z.enum(CUISINES).optional(),
    veg: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
    maxPrice: numberQuery(z.number().int().nonnegative()),
    minRating: numberQuery(z.number().min(0).max(5)),
    maxEta: numberQuery(z.number().int().nonnegative()),
    lat: numberQuery(z.number().min(-90).max(90)),
    lng: numberQuery(z.number().min(-180).max(180))
  })
  .strict()
  .superRefine((query, context) => {
    if ((query.lat === undefined) !== (query.lng === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'lat and lng must be provided together',
        path: ['lat']
      });
    }
  });

const restaurantIdSchema = z.string().regex(/^R\d{3}$/);

export function createRestaurantsRouter({
  RestaurantModel = Restaurant,
  DishModel = Dish,
  clock = () => new Date(),
  searchService = createRestaurantSearchService({
    RestaurantModel,
    DishModel,
    clock
  })
} = {}) {
  const router = Router();

  router.get('/:id/menu', async (request, response, next) => {
    const parsedId = restaurantIdSchema.safeParse(request.params.id);
    if (!parsedId.success) {
      return response.status(400).json({ error: 'Invalid restaurant ID' });
    }

    try {
      const restaurant = await RestaurantModel.findOne({
        id: parsedId.data
      }).lean();
      if (!restaurant) {
        return response.status(404).json({ error: 'Restaurant not found' });
      }

      const dishes = await DishModel.find({
        restaurant_id: restaurant.id
      }).lean();

      return response.status(200).json({
        restaurant: toRestaurantResponse(
          restaurant,
          getRestaurantStatus(restaurant, clock)
        ),
        dishes: dishes
          .sort((left, right) => left.id.localeCompare(right.id))
          .map((dish) => toDishResponse(dish))
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/', async (request, response, next) => {
    const parsedQuery = querySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      return response.status(400).json({
        error: 'Invalid query parameters',
        details: parsedQuery.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      });
    }

    try {
      const results = await searchService.searchRestaurants(parsedQuery.data);
      return response.status(200).json(results);
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createRestaurantsRouter();
