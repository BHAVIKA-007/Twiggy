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

<img width="940" height="536" alt="image" src="https://github.com/user-attachments/assets/57dcf285-02d9-4007-978a-2c08f810b8dc" />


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

The MCP server is mounted by the Express backend; it is not a separate process. Start the backend, obtain a bearer token as in section 17, and connect an MCP client to `http://localhost:3000/mcp` using Streamable HTTP and the `Authorization: Bearer &lt;token&gt;` header. See section 18 for MCP Inspector.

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

## 16. Test access

- **Live app:** https://twiggy-9i89.onrender.com (the first load can take up to a minute on the free tier).
- **Demo login:** email `&lt;demo email&gt;`, password `&lt;demo password&gt;` (a throwaway account for this project; profile: vegetarian, no allergens, Bengaluru, budget 500). Logging in again replaces that account's earlier token.
- **MCP endpoint:** `https://twiggy-9i89.onrender.com/mcp` with header `Authorization: Bearer &lt;token&gt;`.
- **Test token:** `POST /api/eval/token` with `{"diet":"veg","allergens":[],"city":"Bengaluru","budget":500}` returns `{"token": "..."}`. Each call creates a fresh user that can complete a full order.

## 18. Connecting with MCP Inspector

Start the Inspector in a terminal:

```powershell
npx -y @modelcontextprotocol/inspector@latest
```

In Inspector, select **Streamable HTTP** transport and set:

- **URL:** `https://twiggy-9i89.onrender.com/mcp`
- **Header:** `Authorization: Bearer &lt;token&gt;` (use the value held in `$token`)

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
- **Example input:** `{"confirmation_id":"&lt;id from preview&gt;","confirm_high_value":false}`
- **Example output shape:** order and confirmation IDs, restaurant ID, items, total, ETA, destination, `status:"PLACED"`, and creation time.
- **Important:** Placement fails without a valid confirmation ID. Direct MCP clients must explicitly satisfy the tool's high-value confirmation input; Genie's separate human-approval flow also requires the user's affirmative approval and server-issued authorization.

### 7. `track_order`

- **Purpose:** Retrieve an order belonging to the authenticated user.
- **Example input:** `{"order_id":"&lt;order id&gt;"}` 
- **Example output shape:** order, restaurant, items, delivery, total, ETA, status, and timestamps.

### 8. `cancel_order`

- **Purpose:** Cancel an owned order while it is in a cancellable state.
- **Example input:** `{"order_id":"&lt;order id&gt;"}` 
- **Example output shape:** the tracked-order fields, including `CANCELLED` status and `cancelledAt` when present.

## 20. Feature status

| Item | Status | Notes |
| --- | --- | --- |
| M1 Auth and profile | Done | signup, login, address, diet (veg, jain, eggetarian, nonveg), allergens, budget |
| M2 Commerce API | Done | filters, ETA, lifecycle, closed-restaurant rule |
| M3 MCP server | Done | 8 tools, typed schemas, per-user bearer auth, confirmation flow |
| M4 Genie agent | Done | multi-turn edits, clarifying question, preview then confirm |
| M5 Guardrails in code | Done | allergen, diet, budget, ₹2000 rule, injected text ignored |
| M6 Evals | Done | 45 intents (40 English + 5 Hinglish), results below |
| G1 Streaming and tool trace | Done | |
| G2 Preference memory | Not built | |
| G3 Live tracking in chat | Partial | Order status is time-based: it advances from the order's creation time and ETA (PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED). Genie shows it on request through `track_order`; updates are not pushed into the chat. |
| Bonus: Hinglish | Done | replies in the language the user writes in |
| Bonus: voice, group orders, suggestions | Not built | |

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
1. **Agent quality is good, not perfect.** 39 of 45 evaluation runs passed with 0 constraint violations. Of the six failures, three are cases where the dataset has no matching dish (for example biryani in Pune, or a dessert under ₹150) and the agent said so instead of ordering something else, while the scorer expects an order; one is a Hinglish clarifying question the heuristic does not recognise; the rest are listed with causes in section 22. Clarification, refusal and injection checks are heuristic.
2. **Simulated commerce.** Order status is time-based rather than event-driven, the delivery estimate is approximate (distance to the average location of the city's restaurants at 20 km/h), and there are no payments, fees or real courier integration. Each cart holds one restaurant.
3. **Free-tier hosting and models.** The first request after idle can take up to a minute on Render, and Gemini quota or overload can slow replies; Genie retries, falls back to a second model and reports provider failures. MCP uses bearer tokens rather than OAuth, so clients that require OAuth discovery need a bearer-header client such as MCP Inspector.

## 24. AI usage log

I used AI tools as assistants. I set the constraints, made the decisions and did the review and verification myself.

| Tool                                     | Where I used it                                                                                          | What it helped me implement                                                                                                                                                                                        | What I did or verified myself                                                                                                                                                                                     |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude** (chat)                        | Writing daily Copilot prompts, reviewing results, documentation drafts                                   | Turning each day’s goals from my plan into task prompts for Copilot; reviewing Copilot’s reports against the contract; reading evaluation results and traces to find causes; drafting README and architecture text | I broke the brief into a 5-day plan and decided the tech stack myself, then gave Claude that plan. Each day I told it what I wanted to build. I accepted, changed or rejected its proposals and ran every command |
| **GitHub Copilot** (agent mode, VS Code) | Writing code and tests, one small task at a time under written rules (`.github/copilot-instructions.md`) | Models and seed script, search, cart and order services, confirmation logic, the MCP server, auth, the Genie chat route and React app, the evaluator and its tests                                                 | I read each plan and diff, ran the tests, checked against the real database and MCP Inspector, and corrected output that broke the contract                                                                       |
| **Gemini API**                           | Inside the product, as Genie’s language model                                                            | Not a development tool                                                                                                                                                                                             | I chose the models, timeouts, fallback and rate-limit handling                                                                                                                                                    |

**How I worked:** the brief and my constraints (5 days, about 2–3 hours a day, deployment included) → my 5-day plan and tech stack → each day’s goals turned into small task prompts with Claude → Copilot implementation → my review of its plan and diff → tests → a manual check on the real database, MCP Inspector or the live site → commit.

**What I verified myself:** `npm test` and a clean clone, the Atlas seed, the Render deployment and `/health`, MCP Inspector against the live server (full order; fake and reused confirmation ids; allergen and diet traps), a secrets scan of the files and git history, and the evaluator runs.

**Problems found in evaluation and testing:**

1. **The model was receiving empty search results.** My first evaluation passed only 8 of 25 runs, and the agent kept re-searching and then said nothing matched, even though direct searches returned dishes. I ruled out the provider first: every step ended with a normal `STOP`, with no safety block. I then built a temporary replay tool that recorded each step’s tool calls and the exact messages sent to Gemini. Every search result reached the model as `{"restaurants": []}`, while the tool had returned about 17,500 characters. The cause was my token-saving projection: it read `restaurants` from the result, but the MCP client delivers a wrapper with the data under `structuredContent`. My unit tests had been passing, which showed they were not using the real result shape. I fixed the projection (one compact line per dish with id, name, price, spice, allergens and ETA), added a regression test using a real-shaped 10×3 result, removed the debugging tool, and re-ran everything. Passes rose from 8 of 25 to 18 of 21 completed runs, and to 39 of 45 on the final clean run.
2. **A silent model call could crash the whole server.** After a chat timeout, the HTTP response was ended while the AI SDK stream was still writing, and Node exited with `ERR_STREAM_WRITE_AFTER_END`. On Render that would have taken `/mcp` down as well. I reproduced it with a fake model that never answers, then fixed it: the timeout and client disconnect now abort the model and MCP work, late writes are ignored, and the response is ended once. The test checks that `/health` and `/mcp` still answer afterwards, and it passed 20 runs in a row. A similar clean-clone test with a 30 ms timer was flaky, so I gave it generous margins.
