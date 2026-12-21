# Architecture

## Cart

`src/models/cart.js` stores one cart per user, keyed by the user's MongoDB ObjectId. Cart items persist only dish IDs and quantities; current dish records supply prices and policy data when `src/services/cart.js` adds or views items. The cart also stores its restaurant ID, cumulative allergen exclusions, and optional `maxTotal`.

The cart service checks dish eligibility through `src/services/policy.js` and restaurant availability through `src/services/restaurant-status.js`. A saved `maxTotal` overrides the profile budget, survives subsequent calls that omit it, and is cleared when the cart becomes empty. Allergen exclusions accumulate. If one conflicts with existing items, the service persists the exclusion and returns an error naming the items without adding the requested item; `viewCart` reports those conflicts so callers can remove items with `mode: 'set'` and quantity `0`.

The detailed view includes current database-backed prices, restaurant status, exclusions, the saved limit, and conflicts. The service is not currently mounted as an HTTP route.
