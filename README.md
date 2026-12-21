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

The route returns restaurants in the requested city that have at least one dish passing all supplied dish filters. Each result includes its dataset fields, `status` (`open` or `closed`, calculated from `is_open` and `open_hours`), and the matching dishes with `eta_minutes`. Restaurant cuisine and rating filters apply to the restaurant; vegetarian, price, and ETA filters apply to each dish. Closed restaurants remain listed but are marked closed.

`GET /restaurants/:id/menu` returns the restaurant's menu and an open/closed `status` calculated from `is_open` and `open_hours`. Its restaurant summary deliberately excludes `description`.

### Restaurant availability

Both restaurant endpoints use the shared `getRestaurantStatus` function in `src/services/restaurant-status.js`. An `is_open` value other than `true` always means closed. Otherwise, `open_hours` is evaluated in `Asia/Kolkata` using an injectable clock. The opening time is inclusive and the closing time is exclusive; ranges crossing midnight are supported.

### ETA assumptions

The named constants in `src/routes/restaurants.js` define the ETA calculation:

- `EARTH_RADIUS_KM = 6371`, with Haversine straight-line distance.
- `TRAVEL_SPEED_KMH = 20`.
- `MINUTES_PER_HOUR = 60`; travel minutes are rounded up before adding the dish's `prep_minutes`.
- `DEFAULT_DESTINATION_STRATEGY = 'city-average'`: if `lat` and `lng` are omitted, use the arithmetic mean of all restaurant coordinates in the requested city.

## Development

- `npm run dev` starts the server in watch mode.
- `npm start` starts the server.
- `npm run seed` validates and upserts the dataset by ID.
- `npm test` runs the Node.js test suite.
