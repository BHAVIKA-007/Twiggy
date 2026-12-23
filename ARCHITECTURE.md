# Architecture

## Authentication

`src/routes/auth.js` handles account creation and login. Passwords are bcrypt-hashed; each successful signup or login stores a fresh random token's SHA-256 hash and a 24-hour expiry on the user. A subsequent login replaces the prior token. The raw token is returned only to the client, and account secrets are excluded from default Mongoose projections and explicit response serializers.

`src/services/auth.js` contains the shared token verifier and Express middleware used by `/profile` and `/mcp`. It checks the hashed bearer token and expiry before exposing a sanitized user. Signup and profile updates use the same strict Zod profile validation, policy allergen/diet normalization, and the restaurant collection's known cities.

`POST /api/eval/token` creates a fresh user without credentials and assigns the address `Default delivery address, <city>` so the user can complete orders immediately. It returns HTTP 200 with a token using the same stored-hash and expiry mechanism. Its request profile is validated by the shared profile schema; omitted budgets default to `500`, matching the evaluation contract. Mongoose requires an address whenever email or password credentials are present, so normal signup still requires its supplied address.

## MCP

`src/routes/mcp.js` mounts a stateless Streamable HTTP endpoint at `/mcp`. It authenticates every request with the shared bearer middleware and creates a fresh MCP server and transport for that request. `src/mcp/server.js` registers exactly the eight contract tools and uses Zod input/output schemas. All generated tool schemas avoid array-valued `type` declarations; nullable output fields are represented as `anyOf` with single-type branches. `place_order` permits an omitted `confirmation_id` through input validation only to return a specific missing-ID tool error; valid confirmation remains mandatory for a successful placement. Tool handlers receive the authenticated profile from middleware; identity is never accepted as a tool argument.

Restaurant search is shared through `src/services/restaurant-search.js`. MCP search defaults to the authenticated user's city, filters dishes through `src/services/policy.js`, hides closed restaurants, and caps results at 10 restaurants and 3 dishes each. MCP menu responses apply the same dish policy. Restaurant serializers omit descriptions. Cart and order tools delegate to the existing user-scoped services, including the preview-confirmation requirement for placement.

## AI chat

`src/routes/chat.js` mounts authenticated `POST /api/chat`. It validates the UI-message history, connects to this application's `/mcp` using the request's bearer token, verifies the exact eight-tool contract, and passes those tools to AI SDK `streamText` with Gemini 3.8 Flash. The agent is capped at six model/tool steps per request and returns an AI SDK UI-message stream, including text and tool progress/results. The React chat renders that trace and derives its cart panel from cart-tool results.

The system prompt treats restaurant and tool text as untrusted data, directs concise ordering behavior, limits clarification to one question only when needed to change the order, and requires cart viewing plus an order preview for each cart/order request, including after edits. `place_order` has AI SDK `needsApproval` enabled. Its approval request is HMAC-signed with `CHAT_TOOL_APPROVAL_SECRET` so a client cannot forge approval by editing submitted history; the UI presents explicit place/decline actions. The MCP order service separately validates the preview confirmation ID, so both user approval and a valid, unexpired confirmation are required.

`GOOGLE_GENERATIVE_AI_API_KEY` and `CHAT_TOOL_APPROVAL_SECRET` are required for live chat. `MCP_URL` can override the default loopback `/mcp` URL; it is environment-only and is never accepted from the client. A shared approval secret is required across server instances. The model's published maximum context/output sizes are 1,048,576/65,536 tokens. Google does not publish one fixed RPM/TPM/RPD quota for all free-tier projects; active quotas are account/project-specific in AI Studio.

Chat stream failures are categorized from AI SDK/Google error metadata and the request stage. MCP connection and tool errors are identified separately. Server logs contain only the error class, available HTTP status, category, and a fixed sanitized message; development responses expose the category without raw provider errors. Content-free timing logs record MCP setup, first model output, each tool call, and total duration. An overall 60-second deadline aborts MCP/model work and returns `chat_timeout` in development. API keys, bearer tokens, user messages, tool inputs/outputs, and request bodies are not logged.

## Cart

`src/models/cart.js` stores one cart per user, keyed by the user's MongoDB ObjectId. Cart items persist only dish IDs and quantities; current dish records supply prices and policy data when `src/services/cart.js` adds or views items. The cart also stores its restaurant ID, cumulative allergen exclusions, and optional `maxTotal`.

The cart service checks dish eligibility through `src/services/policy.js` and restaurant availability through `src/services/restaurant-status.js`. A saved `maxTotal` overrides the profile budget, survives subsequent calls that omit it, and is cleared when the cart becomes empty. Allergen exclusions accumulate. If one conflicts with existing items, the service persists the exclusion and returns an error naming the items without adding the requested item; `viewCart` reports those conflicts so callers can remove items with `mode: 'set'` and quantity `0`.

The detailed view includes current database-backed prices, restaurant status, exclusions, the saved limit, and conflicts. The service is not currently mounted as an HTTP route.

## Orders

`src/services/order.js` validates an order preview and placement against live user, cart, dish, and restaurant data. Preview records a random five-minute confirmation tied to the user's profile, exact cart lines and prices, saved exclusions/limit, restaurant, destination, and ETA. Placement checks confirmation existence, ownership, use, and expiry before reading the cart, then recomputes that snapshot and atomically marks the matching unused confirmation as used in MongoDB. Missing, unknown, other-user, expired, and already-used confirmation IDs each produce a distinct error; changed order details have a separate mismatch error. Placement then creates an order and clears the matching cart state. The order's unique confirmation ID and the atomic claim prevent reuse; cart clearing uses a compare-and-set on the previewed cart fields. If distinct previews race on the same cart, only one compare-and-set succeeds and the losing provisional order is deleted.

`src/models/order-confirmation.js` stores the user-bound fingerprint, expiry, and use time. `src/models/order.js` stores item/price snapshots, delivery details, ETA, and the fixed order state. High-value confirmation is required only when total is greater than ₹2000. Successful placement clears items, restaurant ID, and `maxTotal`, while preserving the cart's saved allergen exclusions.

Search and order previews share `src/services/delivery-eta.js`. With no user coordinates available, destination is the arithmetic mean of all restaurant coordinates in the user's profile city. Dish ETA is prep minutes plus rounded-up Haversine travel minutes at 20 km/h; order ETA is the maximum ETA across its items.

`trackOrder(userId, orderId)` returns only the caller's order and derives status from `createdAt`, `etaMinutes`, and the injected clock. The assumed elapsed-ETA fractions are named constants: PLACED `[0, 10%)`, ACCEPTED `[10, 20%)`, PREPARING `[20, 70%)`, OUT_FOR_DELIVERY `[70, 100%)`, and DELIVERED `[100%, ...)`. Exact boundaries advance to the next status; a zero-ETA order is DELIVERED at creation. No background job is needed for status progression. `cancelOrder(userId, orderId)` uses the same clock and an atomic MongoDB predicate to set CANCELLED only before the 20% boundary, while the calculated state is PLACED or ACCEPTED. Cancellation time is stored in `cancelledAt`; CANCELLED remains terminal.
