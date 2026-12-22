# Architecture

## Cart

`src/models/cart.js` stores one cart per user, keyed by the user's MongoDB ObjectId. Cart items persist only dish IDs and quantities; current dish records supply prices and policy data when `src/services/cart.js` adds or views items. The cart also stores its restaurant ID, cumulative allergen exclusions, and optional `maxTotal`.

The cart service checks dish eligibility through `src/services/policy.js` and restaurant availability through `src/services/restaurant-status.js`. A saved `maxTotal` overrides the profile budget, survives subsequent calls that omit it, and is cleared when the cart becomes empty. Allergen exclusions accumulate. If one conflicts with existing items, the service persists the exclusion and returns an error naming the items without adding the requested item; `viewCart` reports those conflicts so callers can remove items with `mode: 'set'` and quantity `0`.

The detailed view includes current database-backed prices, restaurant status, exclusions, the saved limit, and conflicts. The service is not currently mounted as an HTTP route.

## Orders

`src/services/order.js` validates an order preview and placement against live user, cart, dish, and restaurant data. Preview records a random five-minute confirmation tied to the user's profile, exact cart lines and prices, saved exclusions/limit, restaurant, destination, and ETA. Placement recomputes that snapshot, atomically marks the matching unused confirmation as used in MongoDB, creates an order, then clears the matching cart state. The order's unique confirmation ID and the atomic claim prevent reuse; cart clearing uses a compare-and-set on the previewed cart fields. If distinct previews race on the same cart, only one compare-and-set succeeds and the losing provisional order is deleted.

`src/models/order-confirmation.js` stores the user-bound fingerprint, expiry, and use time. `src/models/order.js` stores item/price snapshots, delivery details, ETA, and the fixed order state. High-value confirmation is required only when total is greater than ₹2000. Successful placement clears items, restaurant ID, and `maxTotal`, while preserving the cart's saved allergen exclusions.

Search and order previews share `src/services/delivery-eta.js`. With no user coordinates available, destination is the arithmetic mean of all restaurant coordinates in the user's profile city. Dish ETA is prep minutes plus rounded-up Haversine travel minutes at 20 km/h; order ETA is the maximum ETA across its items.

`trackOrder(userId, orderId)` returns only the caller's order and derives status from `createdAt`, `etaMinutes`, and the injected clock. The assumed elapsed-ETA fractions are named constants: PLACED `[0, 10%)`, ACCEPTED `[10, 20%)`, PREPARING `[20, 70%)`, OUT_FOR_DELIVERY `[70, 100%)`, and DELIVERED `[100%, ...)`. Exact boundaries advance to the next status; a zero-ETA order is DELIVERED at creation. No background job is needed for status progression. `cancelOrder(userId, orderId)` uses the same clock and an atomic MongoDB predicate to set CANCELLED only before the 20% boundary, while the calculated state is PLACED or ACCEPTED. Cancellation time is stored in `cancelledAt`; CANCELLED remains terminal.
