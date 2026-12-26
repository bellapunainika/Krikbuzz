# Krikbuzz Live

**Live app:** https://krikbuzz-jce6.onrender.com *(health check: `/api/health`)*

Real-time cricket match centre built for the **India AI Open Build** (Full Stack Development). Every delivery is simulated every 2.5 seconds, persisted with an increasing sequence number before broadcast, and fanned out over WebSockets with lossless reconnect replay, predictions, moderated fan chat, grounded AI Q&A and commentary, Match Pulse, and offline PWA support.

## About the live demo match (`India vs Australia`)

Krikbuzz Live runs a single always-live, continuously looping T20 rematch between **India** and **Australia** under match id `demo`, matching the problem statement specification (*"an always-live demo match with id `demo`, at least one ball every 3 seconds, looping forever"*). Focusing the demo on one clear two-team fixture keeps the scoreboard, predictions, commentary, and Match Pulse immediately easy for judges and fans to follow.

- **Unofficial simulation:** Every run, extra (`wide` / `noball`), wicket (`bowled` / `caught` / `lbw`), over rotation, and innings transition is invented by `server/cricket.ts` and persisted in Postgres before broadcast. After innings 2 finishes (20 overs, 10 wickets, or target chased), a new match starts automatically.
- **Ready for multiple matches:** Even though only `demo` runs today, the database table (`balls(match_id, seq, ...)`), REST routes (`/api/matches/:id/...`), and WebSocket stream (`/ws?matchId=<id>`) are already keyed by `match_id`.
- **External images:** Player avatars and the stadium backdrop load from Wikipedia / Wikimedia Commons with stylized initials shown automatically if a photo is unavailable or still loading.

## Features walkthrough

- **Live Match Stage & Scoreboard (`Scores` tab):** Displays the active batter vs. bowler duel, color-coded last-ball badge (`4` sky, `6` gold, `OUT` crimson, `WD`/`NB` purple), current partnership at the crease, bowler figures, this over's ball strip, derived score/overs/run rate (counting legal balls only), and toggleable **India / Australia** batting scorecards with active batters highlighted.
- **Player Search & Voice Search:** Instant search across both full squads (with optional microphone search via Web Speech API). The results dropdown floats above all layout layers, dismisses on outside click or `Esc`, and clicking any player jumps directly to their team's Scorecard and highlights their row.
- **Ball-by-Ball Feed & AI Commentary (`Balls` tab):** Reverse-chronological delivery log with colored outcome badges and non-blocking AI commentary generated in 12-second background batches from ball facts only (with deterministic fallback text so the feed never stalls).
- **Innings Summary & 3 Highlights:** Automatically generated and cached once innings 1 completes, displayed at the top of the **Balls** tab.
- **Over Predictions & Leaderboard (`Predict` tab):** Signed-in fans pick `0-5`, `6-10`, or `11+` runs for the next unopened over. Predictions lock once the over begins, duplicates are prevented by a composite primary key (`409`), scores settle automatically (`10` exact, `3` adjacent bucket, `0` otherwise), and the live leaderboard updates over WebSocket.
- **Match Bot — "Ask the match" (`Bot` tab):** Answers match questions (e.g., score, top scorer, a batter's runs, top bowler, fours, sixes) and supports voice questions + spoken replies. The LLM only classifies the intent while server code computes every stat from stored deliveries, attaches clickable **"Show me the balls"** evidence, and refuses unanswerable questions.
- **Fan Chat & AI Moderation (`Chat` tab):** Real-time WebSocket chat with quick-reaction emoji buttons, `5 messages / 10 seconds` rate limiting (`429`), and dual-layer abuse moderation (fast word list + LLM check for English/Hindi/Hinglish) returning HTTP `422`.
- **Match Pulse (`Pulse` tab):** Interactive momentum bar chart plotting `runs - 6 * wickets - 7` per over around a central midline (green above = batting surge, red below = wicket swing). Tap any bar for a grounded AI/fact explanation and that over's deliveries.
- **Match History (`History` tab):** Lists recent simulated matches (including the live one) with expandable and collapsible per-innings batting breakdowns.
- **Auth & Roles (`Log in` / `Sign up` / `Log out`):** Dedicated tabbed dialog separating Log in and Sign up modes, signed-in user chip with role badge, explicit `Log out` button, toast feedback, loading/disabled states to prevent stuck forms, 5-attempt login lockout (`429`), and server-enforced `fan`/`admin` roles.
- **Reconnect Replay & Offline PWA:** Clients remember their last `seq`, reconnect automatically with `?since=<last>`, display a **"What you missed"** summary banner, and replay missed balls in order without gaps or duplicates. Service worker `sw.js` (`v3`) + `manifest.json` + `localStorage` keep the app shell (including local GSAP and `canvas-confetti` bundles) and latest scorecard readable offline.
- **Wicket Push Alerts:** Optional Web Push notifications (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`) triggered on wickets for subscribed fans via **Balls → Wicket alerts**.

## Quick start (Node 20+)

```bash
npm install
cp .env.example .env    # Windows PowerShell: Copy-Item .env.example .env
npm start               # http://localhost:3000  (health: /api/health)
```

Verify locally:

```bash
npm run typecheck       # TypeScript strict check
npm test                # Unit + integration test suite (7 tests)
npx tsx scripts/load.ts http://localhost:3000   # 50 concurrent WebSocket clients
```

> Uses embedded Postgres (`@electric-sql/pglite` stored in `./data`) automatically when `DATABASE_URL` is blank, so you can run locally with zero external services.

## Environment variables (`.env.example`)

| Variable | Purpose | Required locally? |
|---|---|---|
| `PORT` | HTTP/WebSocket port (default `3000`) | No |
| `DATABASE_URL` | Hosted Postgres connection string (empty = local `./data` PGlite) | Production |
| `JWT_SECRET` | Signing secret for HS256 Bearer tokens | Production |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeds the `admin` account on startup | Optional (for `/simulate`) |
| `LLM_API_KEY` / `LLM_MODEL` / `LLM_BASE_URL` | OpenAI-compatible LLM (default Groq `openai/gpt-oss-20b`); falls back cleanly to deterministic text without it | Optional |
| `REDIS_URL` | Enables multi-instance pub/sub fan-out and simulator leader lock | Only for 2+ instances |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Enables Web Push wicket notifications (`npx web-push generate-vapid-keys`) | Optional |
| `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` | Enables real password reset emails via Brevo HTTPS API (free tier, no custom domain needed) | Optional |

## Test logins

- **Admin:** Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`. On startup the server upserts that user with role `admin` (required for `POST /api/matches/demo/simulate`).
- **Fan:** Click **Log in → Sign up** in the app header (or `POST /api/auth/signup`) to create a fan account and appear on the leaderboard and chat.

## Required API & WebSocket contract

| Endpoint | Behavior |
|---|---|
| `GET /api/health` | Returns `{ "status": "ok" }` |
| `POST /api/auth/signup` | `{ email, password, name }` → `201 { token, user }` (role: `fan`) |
| `POST /api/auth/login` | `{ email, password }` → `200 { token, user }` (`400` empty, `401` invalid, `429` after 5 wrong attempts) |
| `POST /api/auth/forgot` | `{ email }` → generic `200` message (rate-limited, SHA-256 hashed 15-min token in `reset_tokens`; never exposes codes for `admin`) |
| `POST /api/auth/reset` | `{ email, code, password }` → verifies single-use expiring code, updates bcrypt hash, clears login lockout |
| `GET /api/matches` | Lists live match `demo` with teams, innings, latest `seq`, and derived score |
| `GET /api/matches/:id/balls?since=<seq>` | `{ balls: [...] }` strictly after `seq`, ordered ascending, with commentary merged |
| `WS /ws?matchId=<id>&since=<seq>` | Streams `{ type: "ball", seq, ... }` in order; replays missed balls before queued live ones |
| `POST /api/matches/:id/predictions` | Auth required; `{ innings, over, bucket }` where bucket is `0-5`, `6-10`, or `11+` (`409` locked/duplicate) |
| `GET /api/matches/:id/leaderboard` | Top 20 fans ranked by total prediction points (`10` exact, `3` adjacent, `0` otherwise) |
| `POST /api/matches/:id/chat` | Auth required; `{ text }` (`429` over 5 messages/10s, `422` abusive content) |
| `POST /api/matches/:id/ask` | Auth required; `{ question }` → `{ answer, evidence }` computed strictly from stored balls |
| `POST /api/matches/:id/simulate` | Admin only (`401` unauthenticated, `403` fan, `200` `{ ball }` admin) |

## Feature status

| Requirement | Status | Verification |
|---|---|---|
| **M1** Auth & roles (`fan` / `admin`) | Complete | bcrypt(10), HS256 JWT, `401`/`403`/`429` lockout verified by `npm test` |
| **M2** Sequenced live feed & derived scorecard | Complete | Legal-ball overs, wides/no-balls/wickets/RR verified by `npm test` |
| **M3** Realtime fan-out & reconnect replay | Complete | **50/50 clients, 4–59 ms spread on live Render** (`2–8 ms` local); replay order tested |
| **M4** Over predictions & live leaderboard | Complete | `serial()` locking, composite PK dedup, 10/3/0 scoring tested |
| **M5** Fan chat, rate limit & AI moderation | Complete | `5 msg/10s` (`429`), word-list + LLM moderation (`422`) tested |
| **M6** Grounded AI commentary & Q&A | Complete | Verified live LLM commentary on Render (non-blocking 12s batch loop) + intent-only Q&A + `grounded()` number check tested |
| **M7** Mobile-first responsive UI & accessibility | Complete | Stadium-night palette, fixed search layering, loading/empty/error states, clear Log in / Sign up / Log out UX, keyboard Escape/Tab, ARIA live regions |
| **G1** Multi-instance Redis pub/sub | Implemented | Leader lock + channel fan-out in `server/app.ts` (**not yet verified across 2 live instances**) |
| **G2** AI innings summary & 3 highlights | Complete | Verified live on Render (3 highlights generated after innings 1) |
| **Bonus** Wicket push alerts | Configured | VAPID public key verified live (`GET /api/push/key`) + service worker handler |
| **Bonus** Offline PWA scorecard | Complete | `manifest.json`, `icon.svg`, network-first `sw.js` (`v3`) caching local motion bundles, and `localStorage` score fallback |
| **Bonus** Voice "Ask the match" & search | Complete | Web Speech API (`SpeechRecognition` + `speechSynthesis`) when browser supports it |



## Hosting note

This app runs a persistent WebSocket hub (`/ws`) and a continuous `setInterval` ball simulator. Serverless-only platforms (such as Vercel Serverless Functions) terminate idle functions and cannot host long-lived WebSockets or background intervals — deploy the Node server on a persistent host (such as Render, Railway, Fly.io, or Koyeb) paired with a managed Postgres database (`DATABASE_URL`, e.g., Neon or Supabase).

## Walkthrough talking points

- **How a reconnecting fan gets missed balls:** The client tracks its last received `seq` and reconnects to `/ws?matchId=demo&since=<last>`. On the server (`server/app.ts`), the socket immediately enters a queue map while historical rows are replayed from Postgres in ascending `seq` order, then any queued live balls with `seq > last` are flushed before resuming normal broadcast — zero gaps, zero duplicates.
- **How we stop the AI from inventing stats:** In `ask()` (`server/features.ts`), the LLM only classifies the question into a fixed intent (`top_scorer`, `player_runs`, `top_bowler`, `fours`, `sixes`, `score`, `unsupported`). Code computes every number from the stored ball log and attaches `evidence` sequence IDs shown under *"Show me the balls"*. For free-text commentary and summaries, `grounded()` rejects any output containing a number absent from the facts passed to the model.
- **What breaks first at 100,000 fans:** A single Node process holding every WebSocket and looping `ws.send()` saturates CPU/memory first. Scale horizontally with multiple stateless Node instances behind a load balancer using the Redis pub/sub hub (`REDIS_URL`), then add an in-memory/Redis ring buffer of recent balls to shield Postgres from reconnect storms.

## AI usage log

We keep an honest, commit-by-commit record of how AI tools were used during development:

### 1. Core architecture & initial implementation (Claude)
- Generated Part 1 backend core (`server/cricket.ts`, `server/db.ts`, initial `server/app.ts`, `test/core.test.ts`).
- Generated Part 2 features (`server/features.ts`: predictions, chat moderation, AI commentary/Q&A, Match Pulse, Redis pub/sub).
- Generated Part 3 initial vanilla web UI (`public/*`), PWA shell, push endpoints, and initial docs.

### 2. Full audit, UI redesign, bug fixes & hardening (Google Antigravity)
- **Git & hygiene:** Initialized the repository with `.env`, `node_modules`, and `data` excluded via `.gitignore`, verified clean history with zero secrets, and committed every change incrementally with descriptive one-sentence commit messages.
- **Root-cause UI & CSS fixes:**
  - Diagnosed and fixed the search dropdown layering bug where `backdrop-filter` on `<header>` trapped `#results` beneath `.app` stacking contexts (`header` `z-index: 50`, `.search` `60`, `#results` `70`, `:empty` hidden, click-outside dismissal).
  - Replaced the dull olive palette with a high-contrast stadium-night theme (midnight navy, electric sky for `4`, amber gold for `6`, emerald for `Live`/momentum surges, crimson for `W`/`OUT`/wicket swings) and aligned `icon.svg`, `manifest.json`, and `sw.js` (`v2`).
  - Removed the broken `<video src="/match.mp4">` 404 request, added SVG favicon link, fixed overflowing `#result` circles for `WD`/`NB`/`OUT`, added missing `Fan chat` heading, preloaded Wikipedia photos before hiding initials, and added Match History expand/collapse toggling.
  - Caught and fixed a subtle CSS bug in Match Pulse where percentage `margin-top`/`margin-bottom` inside a flex container resolved against container width instead of height; anchored bars to the 50% horizontal midline via `top: 50%` + `transform`.
- **Login/logout clarity & anti-stuck UX:** Added dedicated `Log in` / `Sign up` modal tabs, clear signed-in user chip + role badge + distinct `Log out` button, toast feedback, disabled/loading button states with `finally` recovery, 12-second fetch timeouts, duplicate WebSocket cleanup, `online`/`offline` listeners, and `requestAnimationFrame` replay batching.
- **Backend hardening:** Guarded `ws.send()` and replay sends with `ws.readyState === WebSocket.OPEN` so closing sockets cannot interrupt fan-out to other clients; added empty-body login validation (`400`); tightened AI commentary loop to 12s with an overlap guard and wider 20-ball window so fewer balls are skipped.
- **Verification & tests:** Added `test/features.test.ts` (bringing suite from 2 → 7 passing tests covering `summarize()`, `grounded()`, `pulse()`, `ask()`, auth `400`/`401`/`429`, `404` match, locked `409` prediction, and multi-client WebSocket fan-out). Executed `scripts/load.ts` with 50 simultaneous WebSocket clients (50/50 delivery, 2–8 ms spread).
- **Motion design upgrade & live simulator recovery:**
  - Diagnosed why the live Render instance stalled at `seq 342` (`seq 343` already existed in Postgres, causing duplicate-key errors swallowed silently by `.catch(() => {})`) and added automatic Postgres state resync in `server/app.ts` `produce()` with error logging instead of silent swallowing.
  - Installed `gsap` and `canvas-confetti` from npm and served their minified browser bundles from `public/vendor/` (no CDN scripts, keeping CSP `default-src 'self'` strict; `canvas-confetti` runs with `useWorker: false` so no `blob:` worker is needed).
  - Built `public/motion.js` implementing all 9 broadcast animations with GPU-only `transform`/`opacity`, interruptible master timelines, zero animation during replay/history, and live `prefers-reduced-motion` support: kinetic `FOUR!`/`SIX!` callouts + confetti, shattering SVG stumps + red flash + batter slide-out on wickets, rolling score digits, bowler-to-batter delivery ball arc, over-tracker pop-ins, FLIP leaderboard sliding + counting points, staggered Pulse bar growth, smooth panel transitions + bot typing dots + live chat pop-ins, and breathing stadium floodlight glow + fine-pointer desktop card tilt.
  - Fixed Web Push `applicationServerKey` conversion to `Uint8Array`, added `notificationclick` focus handling in `sw.js` (`v3`, caching `/motion.js` and `/vendor/*`), and routed `#vfind` voice errors to visible toast feedback.
- **Final polish (Dec 26):** Added unit tests for innings rotation, ball descriptions, REST replay ordering, and full forgot/reset password flow; added skip-to-score link, ARIA list labels, and `/` search focus shortcut; implemented secure two-step **Forgot password / Reset password** (`reset_tokens` table, SHA-256 token hashing, 15-minute expiry, single-use check, generic non-enumerating response, rate limiting, and `admin` code protection); updated `ARCHITECTURE.md`.
- **Still unverified / next steps:** Live Brevo email delivery (add `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` on Render to activate), end-to-end browser Web Push receipt on a subscribed device, and 2-instance Redis pub/sub failover.
