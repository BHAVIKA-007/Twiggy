export const EARTH_RADIUS_KM = 6371;
export const TRAVEL_SPEED_KMH = 20;
export const MINUTES_PER_HOUR = 60;

export function averageCityCoordinates(restaurants) {
  if (!Array.isArray(restaurants) || restaurants.length === 0) {
    throw new Error('Cannot calculate coordinates for an empty city');
  }

  return restaurants.reduce(
    (average, restaurant) => ({
      lat: average.lat + restaurant.lat / restaurants.length,
      lng: average.lng + restaurant.lng / restaurants.length
    }),
    { lat: 0, lng: 0 }
  );
}

export function distanceKm(from, to) {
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

export function estimateEtaMinutes(restaurant, dish, destination) {
  const travelMinutes = Math.ceil(
    (distanceKm(restaurant, destination) / TRAVEL_SPEED_KMH) * MINUTES_PER_HOUR
  );

  return dish.prep_minutes + travelMinutes;
}
