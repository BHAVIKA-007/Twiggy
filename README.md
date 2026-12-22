# Twiggy Genie

Twiggy Genie is an Express API backed by MongoDB and seeded from `data/twiggy_genie_v1`.

## Restaurant search

`GET /restaurants` requires `city` and accepts these optional query parameters:

- `cuisine`: exact dataset cuisine.
- `veg=true`: include only dishes whose `veg_type` is `veg`. Omitted or `false` does not restrict diet.
- `maxPrice`: maximum dish price in rupees (inclusive).
- `minRating`: minimum restaurant rating (inclusive).
- `maxEta`: maximum dish ETA in minutes (inclusive).
- `lat` and `lng`: destination coordinates; provide both or neither.

The route returns restaurants in the requested city that have at least one dish passing all supplied dish filters. Each result includes an explicit set of restaurant fields (excluding `description` and MongoDB `_id`), `status` (`open` or `closed`, calculated from `is_open` and `open_hours`), and matching dishes with `eta_minutes` (excluding MongoDB `_id`). Restaurant cuisine and rating filters apply to the restaurant; vegetarian, price, and ETA filters apply to each dish. Closed restaurants remain listed but are marked closed.

`GET /restaurants/:id/menu` returns the restaurant's menu and an open/closed `status` calculated from `is_open` and `open_hours`. Its restaurant summary deliberately excludes `description` and MongoDB `_id`; menu dishes omit MongoDB `_id`.

### Restaurant availability

Both restaurant endpoints use the shared `getRestaurantStatus` function in `src/services/restaurant-status.js`. An `is_open` value other than `true` always means closed. Otherwise, `open_hours` is evaluated in `Asia/Kolkata` using an injectable clock. The opening time is inclusive and the closing time is exclusive; ranges crossing midnight are supported.

### ETA assumptions

The shared helpers in `src/services/delivery-eta.js` define the ETA calculation:

- `EARTH_RADIUS_KM = 6371`, with Haversine straight-line distance.
- `TRAVEL_SPEED_KMH = 20`.
- `MINUTES_PER_HOUR = 60`; travel minutes are rounded up before adding the dish's `prep_minutes`.
- When destination coordinates are absent, use the arithmetic mean of all restaurant coordinates in the requested city.

## Cart service

`src/services/cart.js` exports `addToCart(userId, dishId, quantity, options)` and `viewCart(userId)` for internal service use; these functions are not mounted as HTTP routes. The cart is isolated by user and can contain dishes from only one restaurant. Adding items checks the user's diet and allergens, saved cart exclusions, and current restaurant status. A closed restaurant cannot receive new items.

`mode` defaults to `add` and increments quantity. `mode: 'set'` replaces quantity; setting it to `0` removes the item. `excludeAllergens` is normalized and accumulated on the cart, so later calls cannot silently remove earlier exclusions.

When an exclusion conflicts with existing items, it is saved, the requested item change is not applied, and the error names the conflicting items. Cart views include these conflicts; `set` quantity `0` remains available to remove them.

Dish prices are always read from the database when calculating cart totals; only dish IDs and quantities are stored. A saved `maxTotal` overrides the user's profile budget. Supplying a new positive `maxTotal` replaces the saved value; omitting it keeps the saved value. The profile budget applies when no cart limit is saved, and the saved limit is cleared when the cart is emptied. Cart views include the restaurant status, current unit and line prices, exclusions, `maxTotal`, conflicts, subtotal, and total.

## Order service

`src/services/order.js` exports `previewOrder(userId)` and `placeOrder(userId, confirmationId, options)` for internal use; there are no order HTTP routes yet. Preview rechecks current dish policy, saved exclusions, restaurant status, database prices, and the effective cart limit. It returns a random confirmation ID, total, ETA, destination, and an expiry five minutes after preview.

The confirmation is bound to the user and a fingerprint of their profile, cart contents, current prices, restaurant, and ETA inputs. Placement rechecks the same rules and atomically claims the unused, unexpired confirmation in MongoDB. Changed carts or prices invalidate it. Totals above ₹2000 require `confirmHighValue: true`; exactly ₹2000 does not. A successful order is created with status `PLACED`, then cart items, restaurant ID, and `maxTotal` are cleared. Saved allergen exclusions remain. If two different previews race on the same cart, only one cart compare-and-set can succeed; the provisional order from a losing placement is deleted.

Order destination uses the city-average coordinates of all restaurants in the user's profile city, matching search's no-coordinate fallback; the profile address is not geocoded. Each dish ETA uses the shared search formula (prep time plus rounded Haversine travel time at 20 km/h). Order ETA is the maximum item ETA, since the order is ready when its slowest item is ready.

`trackOrder(userId, orderId)` returns only an order owned by that user and calculates its live status from `createdAt`, `etaMinutes`, and the service's injectable clock. The assumed milestones are fractions of the ETA elapsed since `createdAt`: `PLACED` from 0% to under 10%, `ACCEPTED` from 10% to under 20%, `PREPARING` from 20% to under 70%, `OUT_FOR_DELIVERY` from 70% to under 100%, and `DELIVERED` at 100% or later. Each exact boundary advances to the next status; a zero-ETA order is delivered at creation. These fractions are named constants in the service, and status progression does not require a background job.

`cancelOrder(userId, orderId)` atomically sets `CANCELLED` and `cancelledAt` only while the same clock places the order in `PLACED` or `ACCEPTED`. The update also checks the time-derived cutoff in MongoDB, so a concurrent state change cannot make an ineligible cancellation succeed. `CANCELLED` is terminal and does not advance with elapsed time.

## Development

- `npm run dev` starts the server in watch mode.
- `npm start` starts the server.
- `npm run seed` validates and upserts the dataset by ID.
- `npm test` runs the Node.js test suite.

## Deploy manually to Render with MongoDB Atlas

The app reads the port from `process.env.PORT` (with a local fallback of `3000`) and connects using `MONGODB_URI`. The server binds to `0.0.0.0`, as required for a Render web service.

### MongoDB Atlas

1. Create or select an Atlas project and cluster. Choose Singapore for the cluster region when available (AWS `ap-southeast-1`).
2. Under **Database Access**, create a database user with `readWrite` access to the `twiggy_genie` database. Keep the username and password private.
3. Under **Network Access**, add the Render service's outbound IP ranges after creating the Render service (steps below). Do not use `0.0.0.0/0`.
4. In the Atlas cluster's **Connect → Drivers** panel, copy the connection URI. Use the `twiggy_genie` database name in the URI and URL-encode reserved characters in the database user's password.

### Render Web Service

1. Push the project to a Git provider repository and open the Render Dashboard.
2. Select **New → Web Service**, connect the repository, and configure:
   - **Runtime:** Node
   - **Region:** Singapore
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Add the required environment variable:
   - `MONGODB_URI`: the Atlas driver URI from the prior section. Enter it in Render's environment settings as a secret; do not put it in source control, README files, or logs.
4. `PORT` is supplied by Render; do not hard-code or set it to a fixed value. The app uses `process.env.PORT`.
5. After the service is created, open its **Connect → Outbound** panel. Add every listed CIDR range to the Atlas project's **Network Access** IP access list. Render may begin its first deploy before the allowlist is updated; once Atlas access is configured, trigger **Manual Deploy → Deploy latest commit** if needed.
6. Seed a new Atlas database before checking search results. Run `npm run seed` from this repository with `MONGODB_URI` temporarily set to the Atlas URI in the ignored local `.env` file, and allow your development machine's current IP in Atlas while seeding. Remove that temporary IP access entry afterward if it is no longer needed. Never commit or share the URI.
7. Wait for the Render deploy and `/health` check to succeed. This repository has not been deployed or verified on Render.

After you provide the live Render URL, verify it with both requests (using a city present in the dataset):

```text
GET https://<your-service>.onrender.com/health
GET https://<your-service>.onrender.com/restaurants?city=Bengaluru
```

Do not treat deployment as verified until both live requests have been called and return the expected responses.

Official references: [Render web services](https://render.com/docs/web-services), [Render regions](https://render.com/docs/regions), [Render outbound IP addresses](https://render.com/docs/outbound-ip-addresses), [Render health checks](https://render.com/docs/health-checks), [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/), and [Atlas driver connection](https://www.mongodb.com/docs/atlas/driver-connection/).
