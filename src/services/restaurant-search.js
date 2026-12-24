import Dish from '../models/dish.js';
import Restaurant from '../models/restaurant.js';
import { averageCityCoordinates, estimateEtaMinutes } from './delivery-eta.js';
import { isDishAllowed } from './policy.js';
import { getRestaurantStatus } from './restaurant-status.js';

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune'
];
export const CUISINES = [
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food'
];

export function toRestaurantResponse(restaurant, status) {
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

export function toDishResponse(dish, etaMinutes) {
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

function executeLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

export function createRestaurantSearchService({
  RestaurantModel = Restaurant,
  DishModel = Dish,
  clock = () => new Date()
} = {}) {
  async function searchRestaurants(
    query,
    {
      user,
      hideClosed = false,
      restaurantLimit = Number.POSITIVE_INFINITY,
      dishesPerRestaurant = Number.POSITIVE_INFINITY
    } = {}
  ) {
    const textQuery = query.query?.trim().toLowerCase();
    const cityRestaurants = await executeLean(
      RestaurantModel.find({ city: query.city })
    );
    if (cityRestaurants.length === 0) return [];
    cityRestaurants.sort((left, right) => left.id.localeCompare(right.id));

    const destination =
      query.lat === undefined
        ? averageCityCoordinates(cityRestaurants)
        : { lat: query.lat, lng: query.lng };

    const matchingRestaurants = cityRestaurants.filter((restaurant) => {
      if (
        query.cuisine !== undefined &&
        !restaurant.cuisine.toLowerCase().includes(query.cuisine.trim().toLowerCase())
      ) {
        return false;
      }
      if (query.minRating !== undefined && restaurant.rating < query.minRating) {
        return false;
      }
      return !hideClosed || getRestaurantStatus(restaurant, clock) === 'open';
    });
    if (matchingRestaurants.length === 0) return [];

    const restaurantIds = matchingRestaurants.map((restaurant) => restaurant.id);
    const restaurantsById = new Map(
      matchingRestaurants.map((restaurant) => [restaurant.id, restaurant])
    );
    const dishes = await executeLean(
      DishModel.find({ restaurant_id: { $in: restaurantIds } })
    );
    const dishesByRestaurant = new Map();

    for (const dish of dishes) {
      const restaurant = restaurantsById.get(dish.restaurant_id);
      if (!restaurant) continue;
      const restaurantMatchesText =
        textQuery &&
        (restaurant.name.toLowerCase().includes(textQuery) ||
          restaurant.cuisine.toLowerCase().includes(textQuery));
      if (
        textQuery &&
        !restaurantMatchesText &&
        !dish.name.toLowerCase().includes(textQuery)
      ) {
        continue;
      }
      if (user && !isDishAllowed(user, dish)) continue;
      if (query.veg === true && dish.veg_type !== 'veg') continue;
      if (query.maxPrice !== undefined && dish.price > query.maxPrice) continue;
      if (query.minSpice !== undefined && dish.spice_level < query.minSpice) {
        continue;
      }
      if (query.maxSpice !== undefined && dish.spice_level > query.maxSpice) {
        continue;
      }

      const etaMinutes = estimateEtaMinutes(restaurant, dish, destination);
      if (query.maxEta !== undefined && etaMinutes > query.maxEta) continue;

      const matchingDishes = dishesByRestaurant.get(dish.restaurant_id) || [];
      matchingDishes.push(toDishResponse(dish, etaMinutes));
      dishesByRestaurant.set(dish.restaurant_id, matchingDishes);
    }

    return matchingRestaurants
      .filter((restaurant) => dishesByRestaurant.has(restaurant.id))
      .map((restaurant) => {
        const restaurantDishes = dishesByRestaurant
          .get(restaurant.id)
          .sort((left, right) => left.id.localeCompare(right.id))
          .slice(0, dishesPerRestaurant);

        return {
          ...toRestaurantResponse(
            restaurant,
            getRestaurantStatus(restaurant, clock)
          ),
          dishes: restaurantDishes
        };
      })
      .slice(0, restaurantLimit);
  }

  return { searchRestaurants };
}
