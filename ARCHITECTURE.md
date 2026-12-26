# Architecture
```mermaid
flowchart LR
  Web -->|REST| API
  Web <-->|WebSocket| API
  Sim[Simulator] --> DB[(Postgres)]
  Sim --> Bus{Redis, optional} --> API
  API --> DB
  API --> LLM
```
## Data model
- `users(id, email, name, hash, role)`
- `reset_tokens(token_hash, user_id, expires_at, used)` — SHA-256 hashed, single-use, 15-minute expiry
- `balls(match_id, seq, game, data, commentary)`, primary key `(match_id, seq)`
- `predictions(user_id, game, innings, over, bucket, points)`, primary key `(user_id, game, innings, over)`
- `chat(id, name, text)`, `pushes(endpoint, data)`

## Key choices
- A ball is saved before it is sent. A new socket queues live balls while it replays stored ones.
- On sequence conflict (`23505`), the simulator resyncs `game` and `seq` from Postgres so overlapping deploys or transient failures never stall live delivery.
- The score is derived from balls, so there is no second copy to drift.
- AI commentary runs in non-blocking 12-second background batches with an overlap guard; `ask()` lets the model only pick an intent while code computes every number. Any AI output containing unknown numbers is rejected by `grounded()`.
- Forgot-password tokens store only SHA-256 hashes, expire in 15 minutes, are single-use, return a generic response to avoid email enumeration, and never expose reset codes for `admin` accounts.
- With Redis, one instance holds a leader lock and simulates; all instances fan out.
- Motion design (`public/motion.js`) loads local `gsap` and `canvas-confetti` bundles from `public/vendor/` (no CDNs, `useWorker: false` for strict CSP `default-src 'self'`), caches them in `sw.js` (`v3`), animates GPU-only `transform`/`opacity`, cancels previous ball timelines on arrival, skips animation on replay/history, and honors `prefers-reduced-motion`.

## Trade-offs and limits at 100,000 fans
- The first limit is one Node process holding every socket and sending in a loop. Add instances behind Redis and a load balancer.
- Then reconnect storms hitting Postgres for replay: cache recent balls in memory.
- Login/reset lockouts and AI caches are per instance. Chat moderation waits on the AI and falls back to a word list.
- Vanilla JavaScript front end: no build step, fast load, but less component structure than React.
