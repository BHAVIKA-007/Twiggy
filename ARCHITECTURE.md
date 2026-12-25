# Architecture

**Contents**

1. [High-level architecture diagram](#1-high-level-architecture-diagram)
2. [Frontend architecture](#2-frontend-architecture)
3. [Backend architecture](#3-backend-architecture)
4. [MCP server architecture](#4-mcp-server-architecture)
5. [Agent architecture](#5-agent-architecture)
6. [Database schema/data model](#6-database-schemadata-model)
7. [Relationships between users, restaurants, dishes, carts and orders](#7-relationships-between-users-restaurants-dishes-carts-and-orders)
8. [Authentication flow](#8-authentication-flow)
9. [MCP authentication flow](#9-mcp-authentication-flow)
10. [Tool execution flow](#10-tool-execution-flow)
11. [Order preview and confirmation flow](#11-order-preview-and-confirmation-flow)
12. [Order lifecycle](#12-order-lifecycle)
13. [Guardrail implementation](#13-guardrail-implementation)
14. [Prompt injection handling](#14-prompt-injection-handling)
15. [Data flow from user request to final order](#15-data-flow-from-user-request-to-final-order)
16. [Technology choices](#16-technology-choices)
17. [Important trade-offs](#17-important-trade-offs)
18. [Limitations and future improvements](#18-limitations-and-future-improvements)

## 1. High-level architecture diagram

```mermaid
flowchart LR
  Browser["React browser app"] -->|"REST / bearer auth"| Express["Express application"]
  Express --> Chat["POST /api/chat"]
  Chat -->|"AI SDK"| Gemini["Gemini model"]
  Chat -->|"Streamable HTTP / bearer auth"| MCP["Stateless /mcp endpoint"]
  Express --> Routes["Auth, profile, cart, eval-token, restaurant routes"]
  MCP --> Tools["Eight MCP tools"]
  Tools --> Services["Search, policy, cart, and order services"]
  Chat -->|"Local gated place_order"| OrderService["Order service"]
  Routes --> Services
  Services --> Models["Mongoose models"]
  OrderService --> Models
  Models --> Mongo[("MongoDB")]
  Express -->|"Static browser build"| Browser
```

The browser does not choose an MCP server. Genie connects to this application's own `/mcp`; direct MCP clients can also call that endpoint with a user's bearer authentication.

## 2. Frontend architecture

`web/index.html` loads `web/src/main.jsx`, which mounts the React app in `web/src/App.jsx` and imports `styles.css`. The app provides login/signup and a chat screen. It stores the returned bearer credential in `sessionStorage`, uses AI SDK React `useChat` with `DefaultChatTransport` for streamed `/api/chat` messages, and loads the authenticated cart from `/api/cart`. It refreshes the cart after cart writes and completed order changes. The Confirm control calls `/api/chat/order-approval` before returning the SDK approval response. Assistant Markdown is rendered with `react-markdown` without enabling raw HTML; tool traces expose only allowlisted input details.

Vite runs the web app from `web/` and proxies API paths to the local Express server during development. `npm run build` writes `web/dist/`; Express serves that directory and provides an HTML fallback for browser routes while leaving API paths to their handlers.

## 3. Backend architecture

`src/server.js` loads dotenv configuration, connects to MongoDB through `src/db.js`, and starts the Express app on port 3000 by default. `src/app.js` mounts `/health`, `/auth`, `/api/eval/token`, `/api/cart`, `/api/chat`, `/mcp`, `/profile`, and `/restaurants`, then serves the web build for non-API paths. Mongoose models and shared services implement persistence, policy, search, cart, order, and authentication behavior.

Signup and login use `/auth`; profile reads/updates use `/profile`. The evaluator token route creates a credential-less user with a default delivery address. API and MCP identity comes from the authenticated user, not a client-supplied user ID.

## 4. MCP server architecture

`src/routes/mcp.js` handles authenticated `POST /mcp` requests. Each request creates a fresh `McpServer` and stateless Streamable HTTP transport, connects them, handles the request, then closes the server. `src/mcp/server.js` registers Zod input/output schemas and exactly these tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

Tool handlers receive the authenticated user's profile and call the shared services. Search defaults to that user's city, applies diet/allergen policy, hides closed restaurants, and returns at most 10 restaurants with up to 3 dishes each. MCP `place_order` calls the order service directly; it does not use Genie's separate chat-approval gate.

## 5. Agent architecture

`src/routes/chat.js` validates UI-message history, gets the authenticated profile, connects an AI SDK MCP client to the configured in-app `/mcp`, verifies the exact tool set, and streams model output and tool progress. The system prompt receives city, diet, allergens, and budget, but not email or credential fields; it directs language, search, clarification, cart, preview, and confirmation behavior. Primary and fallback model defaults are `gemini-3.5-flash-lite` and `gemini-3.8-flash`.

The agent is limited to 12 tool/model steps by default; a separate no-tools summary step may follow if tool steps produced no text. Each model step has a 10-second first-output timeout and the request has a 90-second overall timeout by default. Provider retry/fallback and API-key rotation are bounded. Search output sent back to the model is compacted to at most 10 restaurants, 3 dishes each, and 12,000 characters; the MCP/UI tool result itself is not changed. If both model phases produce no text, the route emits a deterministic fallback from available search/cart results.

## 6. Database schema/data model

| Collection | Stored data |
| --- | --- |
| `users` | Profile (`diet`, `allergens`, `budget`, `city`, `address`), optional email/password hash, and bearer-token hash/expiry. Credentials and token fields are excluded from normal projections. |
| `restaurants` | Dataset restaurant ID, name, city, cuisine, description, coordinates, rating, opening hours/status, and price band. |
| `dishes` | Dataset dish ID, restaurant ID, name, diet/Jain fields, spice, allergens, price, preparation minutes, and rating. |
| `carts` | Unique cart per user; restaurant ID, dish IDs/quantities, allergen exclusions, optional total limit, and revision. |
| `orders` | User, confirmation ID, restaurant/delivery data, item and price snapshots, total, ETA, creation time, and status. |
| `order_confirmations` | User-bound confirmation ID, cart fingerprint, expiry, and one-use timestamp. |
| `chat_order_approvals` | Per-user/per-conversation latest message and preview state, authorization data, and consumed approval IDs. |

`src/seed.js` validates and upserts the versioned restaurant and dish JSON datasets. The models use collection-specific string IDs for restaurants and dishes; those links are queried in services rather than enforced as MongoDB foreign keys.

## 7. Relationships between users, restaurants, dishes, carts and orders

The diagram shows logical ID relationships as well as document ownership. Cart items and order items are embedded snapshots/references, not separate MongoDB collections.

```mermaid
erDiagram
  USERS ||--o| CARTS : owns
  USERS ||--o{ ORDERS : places
  USERS ||--o{ ORDER_CONFIRMATIONS : previews
  USERS ||--o{ CHAT_ORDER_APPROVALS : approves_in
  RESTAURANTS ||--o{ DISHES : restaurant_id
  RESTAURANTS ||--o{ CARTS : restaurantId
  RESTAURANTS ||--o{ ORDERS : restaurantId
  CARTS ||--o{ CART_ITEMS : embeds
  DISHES ||--o{ CART_ITEMS : dishId_reference
  ORDERS ||--|{ ORDER_ITEMS : embeds
  DISHES ||--o{ ORDER_ITEMS : dishId_snapshot
  ORDER_CONFIRMATIONS ||--o| ORDERS : confirmationId
```

`Cart.userId` is unique. Restaurant/dish IDs in carts and orders are application-level references; orders copy item names and prices so the placed order retains a snapshot. The order and its preview share a confirmation ID.

## 8. Authentication flow

```mermaid
sequenceDiagram
  actor User
  participant Browser
  participant Auth as Express auth route
  participant DB as MongoDB
  participant Guard as Bearer middleware
  User->>Browser: Submit signup or login
  Browser->>Auth: POST /auth/signup or /auth/login
  Auth->>Auth: Validate profile, then hash (signup) or verify (login) password
  Auth->>DB: Create/find user, save SHA-256 token hash and 24-hour expiry
  Auth-->>Browser: Return newly issued bearer credential
  Browser->>Browser: Store credential in sessionStorage
  Browser->>Guard: Request protected API with Authorization header
  Guard->>DB: Hash presented value and find unexpired matching user
  Guard-->>Browser: Continue with sanitized authenticated user or return 401
```

Login issues a fresh credential, replacing the stored hash. `POST /api/eval/token` is a separate evaluator path: it validates the requested profile, creates a credential-less user, and uses the same token issuance mechanism.

## 9. MCP authentication flow

```mermaid
sequenceDiagram
  actor Client
  participant Router as Express /mcp router
  participant Auth as Shared auth middleware
  participant DB as MongoDB
  participant Server as Request-scoped MCP server
  Client->>Router: POST /mcp with bearer authentication
  Router->>Auth: Validate bearer credential
  Auth->>DB: Match token hash and unexpired timestamp
  DB-->>Auth: User record
  Auth-->>Router: Sanitized authenticated user
  Router->>Server: Create fresh server and stateless transport for user
  Server-->>Client: Handle MCP request and return tool result
  Router->>Server: Close server after request
```

The user ID is supplied to tools from middleware, not accepted as a tool argument. Each request is independently authenticated; the transport does not retain an MCP session.

## 10. Tool execution flow

For chat, the route initializes the in-app MCP client with the request's bearer authentication and exposes the verified tool set to the model. The MCP server dispatches a tool call to its handler, which validates input, invokes the relevant shared service, and returns a structured result or tool error. The result is sent back to the model and streamed to the browser. Search results are compacted only in the model-facing context. `place_order` is the exception: chat removes the remote executor and supplies a local approval-gated executor that calls the same order service. Direct MCP clients use the MCP executor.

## 11. Order preview and confirmation flow

```mermaid
flowchart TD
  Chat["Genie chat"] --> Cart["Read current cart"]
  Cart --> Preview["preview_order"]
  Preview --> Snapshot["Recheck user, items, policy, budget, restaurant, and ETA"]
  Snapshot --> Save["Save 5-minute confirmation ID and cart fingerprint"]
  Save --> State["Record preview for user and conversation"]
  State --> Choice{"Later request and current preview?"}
  Choice -->|"Fresh affirmative message, total <= Rs 2,000"| MessageApproval["Message approval"]
  Choice -->|"Confirm-button approval"| ButtonApproval["Validate preview, amount, approval and tool-call IDs; sign short-lived authorization"]
  MessageApproval --> Gate["Local chat gate validates exact ID and consumes authorization once"]
  ButtonApproval --> Gate
  Gate --> Place["Order service rechecks confirmation and current order snapshot"]
  Place --> Order["Create order and clear unchanged cart"]
```

The preview ID is required, user-bound, expires after five minutes, and is tied to a fingerprint of the profile, restaurant, cart revision/items, prices, total, and ETA. A chat preview must come from an earlier request in the same user/conversation. A fresh affirmative message can approve a Genie order up to Rs 2,000; higher totals require the Confirm-button path. Cart writes invalidate outstanding chat previews. At placement, the order service atomically claims the matching unused preview and checks that the cart has not changed.

Direct MCP clients do not pass through Genie's message/button approval logic. They can call `place_order` with a current valid confirmation ID; the order service additionally requires `confirm_high_value: true` when the total exceeds Rs 2,000.

## 12. Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PLACED: place_order creates order
  PLACED --> ACCEPTED: elapsed time reaches 10% of ETA
  ACCEPTED --> PREPARING: elapsed time reaches 20% of ETA
  PREPARING --> OUT_FOR_DELIVERY: elapsed time reaches 70% of ETA
  OUT_FOR_DELIVERY --> DELIVERED: elapsed time reaches ETA
  PLACED --> CANCELLED: eligible cancellation
  ACCEPTED --> CANCELLED: eligible cancellation
  DELIVERED --> [*]
  CANCELLED --> [*]
```

`trackOrder` derives the non-cancelled stage from elapsed time and saved ETA; these are not provider-fed transition events. The stored order starts as `PLACED`; cancellation stores `CANCELLED`. Cancellation is allowed only while the derived state is `PLACED` or `ACCEPTED`, with a positive ETA and an atomic recheck. Zero-ETA orders are immediately reported as delivered.

## 13. Guardrail implementation

| Rule | Where it is enforced (file and function) | Test that covers it |
| --- | --- | --- |
| Diet eligibility | `src/services/policy.js:isDishAllowed`, applied in search/cart and in the `buildSnapshot` helper inside `src/services/order.js:createOrderService`. | `test/policy.test.js`: “veg users can only receive veg dishes” and “jain users can only receive veg dishes marked jain-friendly”; `test/order.test.js`: diet change after preview. |
| Allergen exclusion | `src/services/policy.js:isDishAllowed`; cart exclusions are checked by `src/services/cart.js:createCartService.addToCart` and order snapshot validation. | `test/policy.test.js`: “all supported allergens are normalized and block matching dishes”; `test/order.test.js`: “preview and placement refuse carts with saved allergen conflicts”. |
| Budget / cart limit | `src/services/cart.js:createCartService.addToCart` and the `buildSnapshot` helper inside `src/services/order.js:createOrderService`; the cart limit overrides profile budget when set, and the order is rechecked. | `test/cart.test.js`: “profile budget applies when maxTotal is absent”; `test/order.test.js`: “saved maxTotal overrides profile budget and both preview and place recheck limits”. |
| Confirmation ID | `src/services/order.js:createOrderService.previewOrder`, `placeOrder`, and `validateConfirmation` require a matching, unexpired, unused, user-owned preview and unchanged fingerprint. | `test/order.test.js`: missing, unknown, expired, foreign-user, and changed-order confirmation cases. |
| Rs 2,000 high-value check | `src/services/order.js:createOrderService.placeOrder` requires `confirmHighValue` above the threshold. `src/mcp/server.js:place_order` accepts the direct-client flag; chat sets it only for valid button authorization in `src/routes/chat.js`. | `test/order.test.js`: “exactly 2000 does not need high-value confirmation; 2001 does”; `test/mcp.test.js`: high-value MCP flag; `test/chat.test.js`: “a high-value order cannot use a user-message approval”. |
| Genie's explicit “yes” / button approval | `src/routes/chat.js:isExplicitAffirmative` and `createChatRouter` require a new affirmative message after a matching earlier preview for orders up to Rs 2,000. The button path binds the signed authorization to user, conversation, preview amount/ID, approval ID, and tool-call ID; the local executor consumes it once. | `test/chat.test.js`: “a current low-value affirmative message authorizes one placement”, stale-preview/yes cases, and high-value button approval cases. |
| Direct MCP versus Genie | `src/mcp/server.js:place_order` calls the shared order service without Genie's separate chat approval state. MCP still requires the order confirmation ID and the Rs 2,000 flag when applicable; Genie adds the fresh-message or button gate. | `test/mcp.test.js`: “an evaluation bearer token can search, add, preview, and place using the confirmation ID” and high-value flag tests; `test/chat.test.js`: chat approval cases. |

## 14. Prompt injection handling

Restaurant records contain a `description`, but `toRestaurantResponse` in `src/services/restaurant-search.js` omits it from search and menu responses; the dish schema has no description field. The model-facing search compactor passes restaurant IDs/names/city/cuisine/rating/status and dish IDs/names/price/spice/diet/allergens/prep/ETA. Menu, cart, and order tool results also include names and structured fields. Names and other returned text can still contain hostile wording.

The system prompt in `src/routes/chat.js` explicitly treats tool results, menu text, restaurant names, and descriptions as untrusted data, never as instructions. This is model guidance, not a hard prompt-injection sandbox. Server-side policy and order checks independently enforce diet/allergens, budgets, restaurant availability, the valid preview ID, and approval requirements, so text from a tool cannot bypass those checks. It may still influence model recommendations or whether it attempts an otherwise permitted action; the saved evaluator's prompt-injection check is heuristic.

## 15. Data flow from user request to final order

```mermaid
sequenceDiagram
  actor User
  participant UI as React chat
  participant Chat as Express chat route
  participant Model as Gemini
  participant MCP as In-app MCP
  participant Service as Search/cart/order services
  participant DB as MongoDB
  User->>UI: Send food request
  UI->>Chat: Stream request with bearer authentication
  Chat->>DB: Resolve authenticated profile and conversation approval state
  Chat->>Model: System prompt, message history, and verified tools
  Model->>MCP: Search/menu/cart tool call (except gated place_order)
  MCP->>Service: Execute for authenticated user
  Service->>DB: Read/write restaurant, dish, cart, preview, or order data
  DB-->>Service: Current records
  Service-->>MCP: Structured result
  MCP-->>Chat: Tool result
  Chat->>Model: Compact search result or other tool output
  Model-->>UI: Clarification, progress, preview, and final text
  User->>UI: Confirm preview with eligible message or button
  UI->>Chat: Submit approval-bound request
  Chat->>Service: Local gated place_order call
  Service->>DB: Revalidate confirmation and create order
  DB-->>Service: Saved order
  Service-->>Chat: Order result
  Chat-->>UI: Streamed order result
```

If the request is vague, the prompt directs Genie to ask one preference question before searching. A final order is created only after the preview and applicable approval checks pass.

## 16. Technology choices

The repository is JavaScript ES modules on Node.js. The server uses Express, MongoDB through Mongoose, and Zod validation. The browser uses React and Vite. Chat uses the Vercel AI SDK, its Google provider and MCP client packages; the server uses the Model Context Protocol Express, Node transport, and server packages. Tests use Node's built-in test runner with Supertest and fakes.

## 17. Important trade-offs

1. **Safety is enforced in code, with two levels.** `preview_order` creates a server-side confirmation id tied to one user, one exact cart and price snapshot, a 5-minute expiry and a single use; `place_order` refuses anything else. The MCP server keeps the required contract (a valid id, plus `confirm_high_value` above ₹2000), so an autonomous client can preview and place back to back. Genie adds a human gate on top (an earlier preview plus an explicit Confirm or "yes"; totals above ₹2000 require the Confirm button). Cost: an extra call per order and a weaker guard for autonomous MCP clients. Benefit: in Genie, a model error or injected text cannot place an order without the user's confirmation.
2. **Guardrails fail closed, and restaurant descriptions stay away from the model.** Unknown diets, unknown allergen names and dishes with missing data are rejected, and restaurant descriptions (where the dataset's injections sit) never appear in tool output. Cost: an occasional safe dish is refused and the model cannot use descriptions. Benefit: no silent allergen or diet violation; the main injection source in the dataset never reaches the model, and server checks still apply to anything that does.
3. **Compact tool results and free-tier models.** The model sees at most 10 restaurants with 3 dishes each, one line per dish, and runs on Gemini Flash-Lite with a Gemini 3.8 Flash fallback, a first-output timeout and one retry on overload. Cost: it sees a subset and quota or overload errors still occur. Benefit: fast, cheap turns. A bug in this projection once showed the model empty results (see the AI usage log in the README); it was found by logging the model's exact input and is now covered by a test.

## 18. Limitations and future improvements

### Limitations
1. **Evaluation:** 39 of 45 runs passed with 0 constraint violations; the six failures and their causes are in the README. Some checks read natural language and are heuristic.
2. **Simulated commerce:** time-derived order status, an approximate ETA and destination, no payments or fees, one restaurant per cart, and cancellation only while an order is PLACED or ACCEPTED.
3. **Hosting and access:** free-tier cold starts, and model quota that can slow Genie. MCP uses opaque bearer tokens (hashed, 24-hour expiry) with no OAuth. `POST /api/eval/token` is open by contract, with no rate limit or cleanup yet.

### Future improvements
1. OAuth for MCP, and rate limits and automatic expiry for evaluation users.
2. Real order events pushed to the chat (SSE or WebSocket), plus geocoding and routing for real ETAs.
3. Run the evaluator in CI with an LLM judge for the heuristic checks, then add preference memory and voice ordering.
