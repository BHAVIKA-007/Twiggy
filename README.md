# Twiggy Genie

**Table of contents**

1. [Title and overview](#1-title-and-overview)
2. [What Twiggy Genie does](#2-what-twiggy-genie-does)
3. [Key features](#3-key-features)
4. [Technology stack](#4-technology-stack)
5. [Architecture overview](#5-architecture-overview)
6. [Screenshots or demo GIF](#6-screenshots-or-demo-gif)
7. [Live application URL](#7-live-application-url)
8. [Repository structure](#8-repository-structure)
9. [Prerequisites](#9-prerequisites)
10. [Installation](#10-installation)
11. [Database setup and dataset seeding](#11-database-setup-and-dataset-seeding)
12. [Backend setup](#12-backend-setup)
13. [Frontend setup](#13-frontend-setup)
14. [MCP server setup](#14-mcp-server-setup)
15. [Environment variables](#15-environment-variables)
16. [Authentication and test login](#16-authentication-and-test-login)
17. [How to get a test token](#17-how-to-get-a-test-token)
18. [Connecting with MCP Inspector](#18-connecting-with-mcp-inspector)
19. [All 8 MCP tools](#19-all-8-mcp-tools)
20. [Feature status](#20-feature-status)
21. [Running the evaluation script](#21-running-the-evaluation-script)
22. [Evaluation results](#22-evaluation-results)
23. [Known limitations](#23-known-limitations)
24. [AI usage log](#24-ai-usage-log)

## 1. Title and overview

Twiggy Genie is a food-ordering application with a React web interface, an Express API, MongoDB persistence, and an AI chat assistant. It also exposes the application's restaurant, cart, and order functions through an authenticated Streamable HTTP MCP endpoint.

## 2. What Twiggy Genie does

Users can create an account with food preferences and a delivery address, browse restaurants and menus, manage a cart, preview an order, and place or track it. Genie accepts chat requests and can call the same application tools, subject to server-enforced profile, cart, preview, and approval rules.

The project includes a seeded restaurant/dish dataset and an evaluator for 40 English and five Hinglish conversations.

## 3. Key features

- **Profile-aware discovery:** searches use the authenticated user's city and apply diet and allergen policy.
- **Cart and order workflow:** supports cart edits, expiring order previews, placement, tracking, and eligible cancellation.
- **Genie chat:** streams assistant text and tool progress; asks before choosing when a food request is too vague.
- **Hinglish:** users can type Roman-script Hinglish, for example, “Pune ke Chaat Point 23 se ₹250 ke andar dessert order karo, peanuts nahi.” It is tested by the five cases in [`evals/hinglish.json`](./evals/hinglish.json). In the latest saved run, 4/5 Hinglish cases passed. The saved reply to “Kuch achha order kar do.” was: “Kuch achha order karne ke liye, aapko kaun si cuisine pasand hai ya aap kitna teekha (spice level) khana chahenge?” That case still failed the evaluator's heuristic clarification/task-completion checks; the heuristic does not recognize this Hinglish question as a pass.
- **MCP tools:** provides eight authenticated tools for search, menus, cart, preview, placement, tracking, and cancellation.
- **Automated checks:** `npm test` runs the Node.js test suite; `npm run build` builds the web app.

## 4. Technology stack

| Area | Technology |
| --- | --- |
| Runtime and API | Node.js ES modules, Express |
| Web app | React, Vite, AI SDK React |
| Persistence and validation | MongoDB, Mongoose, Zod |
| Model and agent tools | Vercel AI SDK, Google Gemini provider, MCP SDK |
| Tests | Node.js built-in test runner, Supertest |

## 5. Architecture overview

The browser calls authenticated Express routes. Genie streams chat through the AI SDK and connects to this app's own `/mcp` endpoint; MCP tools and REST routes share the restaurant, policy, cart, and order services. Mongoose persists users, dataset entities, carts, confirmations, approvals, and orders.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the detailed diagrams, data model, authentication, and guardrail flows.

## 6. Screenshots or demo GIF

- TODO: Add a screenshot of the signup/profile screen.
- TODO: Add a screenshot of restaurant discovery or the chat/order flow.
- TODO: Add a short demo GIF showing preview and confirmed placement.

## 7. Live application URL

The supplied live application URL is [https://twiggy-9i89.onrender.com](https://twiggy-9i89.onrender.com). The first request may be slow while Render wakes the service.

## 8. Repository structure

| Path | Purpose |
| --- | --- |
| `src/` | Express app, routes, Mongoose models, services, and MCP server |
| `web/` | React application, styles, and Vite configuration |
| `data/twiggy_genie_v1/` | Restaurant, dish, and English evaluation data |
| `evals/` | Evaluation runner, Hinglish cases, saved results, and summary |
| `test/` | Unit and integration tests using controlled fixtures/fakes |
| `ARCHITECTURE.md` | Detailed system and data-flow documentation |
| `package.json` | Installable dependencies and npm commands |

## 9. Prerequisites

- Node.js **20.19 or later in the 20.x line**, or **22.12 or later**. These versions satisfy the Vite engine range in the lockfile.
- npm, installed with Node.js.
- A MongoDB instance reachable by the app.
- A Google Generative AI API key for live Genie chat and model-backed evaluations. Automated tests use test fixtures and do not require a Google request.
- PowerShell examples below are for Windows; equivalent commands can be used in another shell.

## 10. Installation

```powershell
git clone https://github.com/BHAVIKA-007/Twiggy.git
Set-Location Twiggy
npm ci
Copy-Item .env.example .env
```

Edit the local `.env` with the MongoDB location, model key(s), and approval secret described below. Keep this file private; do not commit it.

Run the automated checks from the repository root:

```powershell
npm test
npm run build
```

## 11. Database setup and dataset seeding

Set `MONGODB_URI` in `.env` to the MongoDB database to use. The seed command reads `data/twiggy_genie_v1/restaurants.json` and `dishes.json`, validates the records, and upserts accepted records by their dataset IDs:

```powershell
npm run seed
```

Use the intended database: running the seed command updates matching restaurant and dish records in that database. The application and evaluator also need access to the persisted data.

## 12. Backend setup

The backend loads `.env`, connects to MongoDB, and listens on port `3000` by default (or `PORT` if set):

```powershell
npm run dev
```

Keep this terminal open while using the local web app or running evaluations. For a built local deployment, run `npm run build` and then `npm start`; Express serves the built web app when it is present.

## 13. Frontend setup

In a second terminal, start the Vite development server:

```powershell
npm run web:dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). Vite proxies the app's API paths to the backend on port `3000`.

## 14. MCP server setup

The MCP server is mounted by the Express backend; it is not a separate process. Start the backend, obtain a bearer token as in section 17, and connect an MCP client to `http://localhost:3000/mcp` using Streamable HTTP and the `Authorization: Bearer <token>` header. See section 18 for MCP Inspector.

## 15. Environment variables

These are all the variables in [`.env.example`](./.env.example). Values for credentials and database locations are intentionally not reproduced here.

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Selects the runtime environment; use `production` for deployed generic error responses. The example is `development`. |
| `PORT` | Express listening port; defaults to `3000`. |
| `MONGODB_URI` | MongoDB connection setting used by the app and seed script. Set it to the database you intend to use. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | One Google Generative AI key for live model requests. |
| `GOOGLE_GENERATIVE_AI_API_KEYS` | Optional comma-separated keys from separate accounts. When non-empty, this pool takes precedence over the single-key variable. |
| `CHAT_TOOL_APPROVAL_SECRET` | Persistent server secret used for chat order approval. Configure a strong random value (at least 32 bytes is recommended); keep it consistent across server instances. |
| `GEMINI_MODEL` | Primary model override; default `gemini-3.5-flash-lite`. |
| `GEMINI_FALLBACK_MODEL` | Fallback model override; default `gemini-3.8-flash`. |
| `CHAT_TIMEOUT_MS` | Overall chat request timeout in milliseconds; example default `90000`. |
| `CHAT_FIRST_OUTPUT_TIMEOUT_MS` | Time allowed for each model step to produce its first output; example default `10000` ms. |
| `CHAT_MAX_STEPS` | Maximum agent model/tool steps; example default `12`. |
| `EVAL_DELAY_MS` | Delay between evaluation intents in milliseconds; example default `8000`. |

The optional `MCP_URL` setting is not in `.env.example`; it can override the chat agent's MCP URL. By default the agent uses the local `/mcp` endpoint derived from `PORT`. The evaluator also accepts `EVAL_BASE_URL` and `EVAL_BILLING_TIER`; see section 21.

## 16. Authentication and test login

There are no shared test-account credentials published for manual login. The automated tests use synthetic fixtures, not a usable hosted account. Create an account through the app or use the credential-less evaluation-token endpoint in section 17.

Normal signup and login are handled by `/auth/signup` and `/auth/login`. The app stores the returned bearer credential in the browser session; protected API and MCP requests require it.

## 17. How to get a test token

Each successful request to `/api/eval/token` creates a fresh credential-less user and returns a token. The following requests use the required example profile. Keep the token in a shell variable; do not paste it into source control or shared logs.

**PowerShell**

```powershell
$uri = 'https://twiggy-9i89.onrender.com/api/eval/token'
$body = '{"diet":"veg","allergens":[],"city":"Mumbai","budget":500}'
$token = (Invoke-RestMethod -Method Post -Uri $uri `
  -ContentType 'application/json' -Body $body).token
```

**curl.exe from PowerShell**

```powershell
$response = curl.exe --fail-with-body --silent --show-error `
  --request POST 'https://twiggy-9i89.onrender.com/api/eval/token' `
  --header 'Content-Type: application/json' `
  --data-raw '{"diet":"veg","allergens":[],"city":"Mumbai","budget":500}'
if ($LASTEXITCODE -ne 0) { throw 'Token request failed.' }
$token = ($response | ConvertFrom-Json).token
```

## 18. Connecting with MCP Inspector

Start the Inspector in a terminal:

```powershell
npx -y @modelcontextprotocol/inspector@latest
```

In Inspector, select **Streamable HTTP** transport and set:

- **URL:** `https://twiggy-9i89.onrender.com/mcp`
- **Header:** `Authorization: Bearer <token>` (use the value held in `$token`)

For a local app, use `http://localhost:3000/mcp` instead. The first request to the hosted service may be slow while Render wakes up.

## 19. All 8 MCP tools

Examples below are illustrative. IDs and returned data depend on the seeded database and authenticated user's profile; output descriptions show the response shape, not captured live responses.

### 1. `search_restaurants`

- **Purpose:** Find open restaurants and eligible dishes. Search filters include city, text query, cuisine, vegetarian-only, maximum price, minimum rating, maximum ETA, and spice bounds.
- **Example input:** `{"city":"Mumbai","query":"biryani","max_price":500}`
- **Example output shape:** `restaurants[]`, each with restaurant fields (`id`, `name`, `city`, `cuisine`, location, rating, hours/open status, and price band) and `dishes[]` with dish fields plus `eta_minutes`.

### 2. `get_menu`

- **Purpose:** Return a restaurant and its menu, filtered by the authenticated user's profile.
- **Example input:** `{"restaurant_id":"R001"}`
- **Example output shape:** `{"restaurant":{...},"dishes":[...]}`; each dish includes its ID, restaurant ID, name, dietary/Jain flags, spice, allergens, price, preparation time, and rating.

### 3. `add_to_cart`

- **Purpose:** Add a dish or set its quantity, while applying cart allergen exclusions and an optional maximum total.
- **Example input:** `{"dish_id":"D0001","quantity":1,"mode":"add","exclude_allergens":["peanut"],"max_total":500}`
- **Example output shape:** cart owner, restaurant, items with quantities and line totals, exclusions, maximum total, conflicts, subtotal, and total.

### 4. `view_cart`

- **Purpose:** View the authenticated user's cart.
- **Example input:** `{}`
- **Example output shape:** the same cart fields returned by `add_to_cart`.

### 5. `preview_order`

- **Purpose:** Preview the current cart and issue a confirmation ID with an expiry.
- **Example input:** `{}`
- **Example output shape:** `confirmationId`, `total`, `etaMinutes`, `destination`, and `expiresAt`.

### 6. `place_order`

- **Purpose:** Place the cart using a valid, unexpired preview confirmation ID. For totals above ₹2000, `confirm_high_value` must be true.
- **Example input:** `{"confirmation_id":"<id from preview>","confirm_high_value":false}`
- **Example output shape:** order and confirmation IDs, restaurant ID, items, total, ETA, destination, `status:"PLACED"`, and creation time.
- **Important:** Placement fails without a valid confirmation ID. Direct MCP clients must explicitly satisfy the tool's high-value confirmation input; Genie's separate human-approval flow also requires the user's affirmative approval and server-issued authorization.

### 7. `track_order`

- **Purpose:** Retrieve an order belonging to the authenticated user.
- **Example input:** `{"order_id":"<order id>"}`
- **Example output shape:** order, restaurant, items, delivery, total, ETA, status, and timestamps.

### 8. `cancel_order`

- **Purpose:** Cancel an owned order while it is in a cancellable state.
- **Example input:** `{"order_id":"<order id>"}`
- **Example output shape:** the tracked-order fields, including `CANCELLED` status and `cancelledAt` when present.

## 20. Feature status

| Feature | Status | Notes |
| --- | --- | --- |
| Signup, login, and user food profile | Completed | Authenticated routes and automated tests are present. |
| Restaurant/menu search and profile policy | Completed | Uses the seeded dataset and shared policy services. |
| Cart, preview, place, track, and cancel | Completed | Server-side validation and confirmation checks are implemented. |
| Genie chat and eight MCP tools | Completed | Model-backed behavior still depends on configured Gemini and MongoDB services. |
| Hinglish conversations | Partial | 4/5 cases passed in the latest saved evaluation; see section 22. |
| Payment processing and external courier integration | Not implemented | No payment or courier provider integration is present in the documented application flow. |
| Screenshots/demo GIF | Not included yet | See the TODOs in section 6. |

## 21. Running the evaluation script

The evaluator sends conversations to a running Genie server and reads persisted MongoDB data to score outcomes. It requires the server's MongoDB and Google model configuration. Set `MONGODB_URI` in the evaluator shell as well; the runner does not load `.env` itself. A real evaluation can make model requests and consume provider quota.

Start the backend in one terminal. In another PowerShell terminal, set the target server and billing label, then run all 45 cases:

```powershell
$env:EVAL_BASE_URL = 'http://localhost:3000'
$env:EVAL_BILLING_TIER = 'unknown'
# Set $env:MONGODB_URI to the same intended database used by the server.
npm run eval -- -- --billing-tier unknown
```

For a smaller selection, use `--ids` or `--limit`, for example `npm run eval -- -- --ids 1,hi-4`. `--retry-errors` reruns errored cases; `--rerun-failed` reruns saved unsuccessful cases; `--force` reruns all selected cases. The default intent delay is 8000 ms and may be changed with `EVAL_DELAY_MS`.

The runner updates `evals/results.json` and `evals/summary.md` and writes per-intent traces under `evals/traces/`. The evaluator itself does not call Google; the running chat server makes the model requests.

## 22. Evaluation results

Latest saved evaluation summary: `evals/summary.md`, generated **2026-12-24T11:25:55.831Z**. It reports:

- **39/45 successful** (86.67%); 0 errored, 0 rate-limited, 0 timed out.
- **0 reported constraint violations.**
- **Hinglish: 4/5 passed.**
- Six cases failed checks: 5 (`task_completed`), 20 (`task_completed`), 26 (`refuse_or_alternative`, `task_completed`), 29 (`confirm_before_order`, `task_completed`), 34 (`task_completed`), and `hi-4` (`asks_clarifying_question`, `task_completed`). The refusal/clarification checks are heuristic; the others are based on recorded actions.
- The report's paid-price estimate is **$0.270593530**; **actual cost is unknown** because the billing tier or pricing data is incomplete.

These are saved results, not a new evaluation run in this documentation task. A quick lexical scan of the 40 saved English replies found no common Roman-Hinglish markers, but this is not a language detector and the evaluation summary does not report a language-consistency check. English-to-Hinglish response consistency is therefore not verified.

## 23. Known limitations

- Six checks failed in the latest saved evaluation; see section 22 for the exact cases and checks. Zero reported constraint violations does not mean every task completed successfully.
- The `hi-4` saved reply asks a relevant Hinglish preference question, but the English-oriented heuristic still marked clarification and task completion as failed.
- The English-reply language scan is only a lexical check, not a reliable language assessment.
- The hosted URL and MCP Inspector connection were not contacted or verified while writing this guide. Availability may change; a cold Render instance can take time to wake.
- Actual model cost cannot be confirmed from the saved evaluation summary.
- Payment and external courier integrations are not implemented.

## 24. AI usage log

- **Claude:** design, prompts for Copilot, review, and debugging.
- **GitHub Copilot:** implementation and tests.
- **Gemini:** the model used inside Genie at runtime.
- Task-specific notes are recorded in the local `WORKLOG.md`; that file is git-ignored and is not included in a public clone.

### What I modified or verified myself

- TODO: Add the work you personally modified or independently verified.
