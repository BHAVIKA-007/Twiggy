Project: Twiggy Genie. Node.js, JavaScript (ES modules), Express, MongoDB/Mongoose, Zod. No TypeScript.

Rules for every task:
1. First show a plan (files, functions, inputs, outputs, who calls them). Wait for my "go".
2. Do only the current task. Keep code simple.
3. Never invent data fields, APIs, file contents or command results. Read the files. If unclear, ask.
4. Write tests, run them, and never weaken or skip a test to make it pass.
5. After each task, append to WORKLOG.md (git-ignored): date and time taken from a system command, task, each file changed and why, commands run, result.
6. End with:
   STATUS: SUCCESS / PARTIAL / FAILED
   EVIDENCE: commands run and their actual output
   NOT VERIFIED: anything not run or checked
   SUCCESS is allowed only if every acceptance check ran and passed.
7. Do not commit or push. I will.

Fixed contract. Never rename, remove or change these:
- POST /api/eval/token accepts {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [], "city": "", "budget": 500}, creates a fresh user, returns {"token": "..."}
- MCP endpoint /mcp, Streamable HTTP, bearer token per user
- Tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order
- preview_order returns a confirmation id; place_order never succeeds without a valid, unexpired one
- Order states: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED