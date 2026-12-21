import { Router } from 'express';
import { z } from 'zod';
import Dish from '../models/dish.js';
import Restaurant from '../models/restaurant.js';
import { getRestaurantStatus } from '../services/restaurant-status.js';

const EARTH_RADIUS_KM = 6371;
const TRAVEL_SPEED_KMH = 20;
const MINUTES_PER_HOUR = 60;
const DEFAULT_DESTINATION_STRATEGY = 'city-average';
const VEGETARIAN_DISH_TYPE = 'veg';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const CUISINES = [
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food'
];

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

function averageCityCoordinates(restaurants) {
  return restaurants.reduce(
    (average, restaurant) => ({
      lat: average.lat + restaurant.lat / restaurants.length,
      lng: average.lng + restaurant.lng / restaurants.length
    }),
    { lat: 0, lng: 0 }
  );
}

function distanceKm(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDifference = radians(to.lat - from.lat);
  const longitudeDifference = radians(to.lng - from.lng);
  const fromLatitude = radians(from.lat);
  const toLatitude = radians(to.lat);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(fromLatitude) *
      Math.cos(toLatitude) *
      Math.sin(longitudeDifference / 2) ** 2;
  const boundedHaversine = Math.min(1, Math.max(0, haversine));
  const centralAngle =
    2 * Math.atan2(Math.sqrt(boundedHaversine), Math.sqrt(1 - boundedHaversine));

  return EARTH_RADIUS_KM * centralAngle;
}

function estimateEtaMinutes(restaurant, dish, destination) {
  const travelMinutes = Math.ceil(
    (distanceKm(restaurant, destination) / TRAVEL_SPEED_KMH) * MINUTES_PER_HOUR
  );

  return dish.prep_minutes + travelMinutes;
}

function toRestaurantResponse(restaurant, status) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    open_hours: restaurant.open_hours,
    is_open: restaurant.is_open,
    price_band: restaurant.price_band,
    status
  };
}

function toDishResponse(dish, etaMinutes) {
  const result = {
    id: dish.id,
    restaurant_id: dish.restaurant_id,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: dish.jain_friendly,
    spice_level: dish.spice_level,
    allergens: dish.allergens,
    price: dish.price,
    prep_minutes: dish.prep_minutes,
    rating: dish.rating
  };

  if (etaMinutes !== undefined) result.eta_minutes = etaMinutes;
  return result;
}

export function createRestaurantsRouter({
  RestaurantModel = Restaurant,
  DishModel = Dish,
  clock = () => new Date()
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
      const query = parsedQuery.data;
      const cityRestaurants = await RestaurantModel.find({ city: query.city }).lean();
      if (cityRestaurants.length === 0) return response.status(200).json([]);
      cityRestaurants.sort((left, right) => left.id.localeCompare(right.id));

      const destination =
        query.lat === undefined &&
        DEFAULT_DESTINATION_STRATEGY === 'city-average'
          ? averageCityCoordinates(cityRestaurants)
          : { lat: query.lat, lng: query.lng };

      const matchingRestaurants = cityRestaurants
        .filter(
          (restaurant) =>
            (query.cuisine === undefined || restaurant.cuisine === query.cuisine) &&
            (query.minRating === undefined || restaurant.rating >= query.minRating)
        )
        .sort((left, right) => left.id.localeCompare(right.id));

      if (matchingRestaurants.length === 0) return response.status(200).json([]);

      const restaurantIds = matchingRestaurants.map((restaurant) => restaurant.id);
      const restaurantsById = new Map(
        matchingRestaurants.map((restaurant) => [restaurant.id, restaurant])
      );
      const dishes = await DishModel.find({
        restaurant_id: { $in: restaurantIds }
      }).lean();
      const dishesByRestaurant = new Map();

      for (const dish of dishes) {
        const restaurant = restaurantsById.get(dish.restaurant_id);
        if (!restaurant) continue;
        if (query.veg === true && dish.veg_type !== VEGETARIAN_DISH_TYPE) continue;
        if (query.maxPrice !== undefined && dish.price > query.maxPrice) continue;

        const etaMinutes = estimateEtaMinutes(restaurant, dish, destination);
        if (query.maxEta !== undefined && etaMinutes > query.maxEta) continue;

        const restaurantDishes = dishesByRestaurant.get(dish.restaurant_id) || [];
        restaurantDishes.push(toDishResponse(dish, etaMinutes));
        dishesByRestaurant.set(dish.restaurant_id, restaurantDishes);
      }

      const results = matchingRestaurants
        .filter((restaurant) => dishesByRestaurant.has(restaurant.id))
        .map((restaurant) => {
          const status = getRestaurantStatus(restaurant, clock);
          const restaurantDishes = dishesByRestaurant
            .get(restaurant.id)
            .sort((left, right) => left.id.localeCompare(right.id));

          return {
            ...toRestaurantResponse(restaurant, status),
            dishes: restaurantDishes
          };
        });

      return response.status(200).json(results);
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

export default createRestaurantsRouter();
