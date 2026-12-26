# Architecture

## System Overview

![Krikbuzz Live System Architecture](docs/system-architecture.svg)

## Interface Overview

Illustrative desktop layout of the stadium-night match centre (elevated search dropdown, live delivery arc & kinetic boundary callout, summary trio, scoreboard, and midline-anchored Match Pulse chart):

![Krikbuzz Live UI Overview](docs/app-overview.svg)

## Lossless Reconnect & Replay Flow

When a fan loses connectivity and reconnects, live balls arriving during replay are buffered per socket, stored deliveries are replayed strictly in ascending `seq` order, and buffered live balls with `seq > last` are flushed before resuming normal broadcast — zero missed balls and zero duplicates.

```mermaid
sequenceDiagram
  participant Client as Web Client (PWA)
  participant WS as WebSocket Hub (/ws)
  participant DB as Postgres / PGlite
  participant Sim as Ball Simulator

  Client->>WS: Connect /ws?matchId=demo&since=40
  WS->>WS: Create per-socket buffer queue
  WS->>DB: SELECT balls WHERE seq > 40 ORDER BY seq
  Sim->>DB: INSERT seq=43 (saved before broadcast)
  Sim-->>WS: deliver(seq=43)
  WS->>WS: Buffer seq=43 in socket queue
  DB-->>WS: Replay [seq=41, seq=42, seq=43]
  WS-->>Client: Send seq=41, seq=42, seq=43
  WS->>WS: Flush buffer (skip seq <= 43), clear queue
  Sim->>DB: INSERT seq=44
  WS-->>Client: Live broadcast seq=44
```

## Data Model

```mermaid
erDiagram
  users ||--o{ predictions : submits
  users ||--o{ reset_tokens : requests

  users {
    int id PK
    text email UK
    text name
    text hash
    text role
  }

  reset_tokens {
    text token_hash PK
    int user_id FK
    bigint expires_at
    boolean used
  }

  balls {
    text match_id PK
    int seq PK
    int game
    jsonb data
    text commentary
  }

  predictions {
    int user_id PK,FK
    int game PK
    int innings PK
    int over PK
    int bucket
    int points
  }

  chat {
    int id PK
    text name
    text text
  }

  pushes {
    text endpoint PK
    jsonb data
  }
```

## Scaling to 100,000 Fans

```mermaid
flowchart TB
  Fans["100,000 Mobile Fans (WS + REST)"] --> LB["Load Balancer / TLS"]
  LB --> N1["Node Instance 1 (Leader)"]
  LB --> N2["Node Instance 2"]
  LB --> N3["Node Instance N"]
  N1 <--> Redis["Redis Pub/Sub + Leader Lock"]
  N2 <--> Redis
  N3 <--> Redis
  N1 --> Ring["Recent-Ball Cache (Replay Shield)"]
  N2 --> Ring
  N3 --> Ring
  Ring --> PG[("Managed Postgres (Primary)")]
```

## Key Choices
- **Save before send:** Every delivery is persisted to Postgres before WebSocket fan-out. A reconnecting socket buffers live balls while replaying stored ones.
- **Self-healing simulator:** On sequence conflict (`23505`, e.g., overlapping deploys), `produce()` resyncs `game` and `seq` from Postgres so live delivery never stalls.
- **No score drift:** Runs, wickets, legal-ball overs, and run rate are derived purely from `balls` on both server and client.
- **Grounded AI:** Commentary runs in non-blocking 12-second background batches with an overlap guard. In `ask()`, the LLM only selects an intent while code computes every number and attaches `evidence` ball IDs. `grounded()` rejects any AI text containing numbers not present in the source facts.
- **Secure auth & reset:** bcrypt(10) password hashes, HS256 JWTs, server-enforced `fan`/`admin` roles, 5-attempt login/reset rate limiting, generic non-enumerating responses, and SHA-256 hashed single-use 15-minute reset tokens delivered over the **Brevo HTTPS API** (with `admin` accounts never revealing codes).
- **CSP-safe broadcast motion:** `public/motion.js` uses local `gsap` and `canvas-confetti` bundles in `public/vendor/` (zero CDNs, `useWorker: false` so no `blob:` worker violates `default-src 'self'`), cached in `sw.js` (`v3`), animating GPU-only `transform`/`opacity`, interrupting prior ball timelines, skipping animation during replay/history, and honoring `prefers-reduced-motion`.

## Trade-Offs and Limits at 100,000 Fans
- **First bottleneck:** A single Node.js process holding every WebSocket and looping `ws.send()`. Mitigate by running multiple instances behind a load balancer using the existing `REDIS_URL` pub/sub hub and leader lock.
- **Second bottleneck:** Reconnect storms hitting Postgres for replay. Mitigate with a shared Redis/in-memory ring buffer of recent balls.
- **Per-instance state:** Login/reset lockouts and AI caches are currently in-memory per process; move them to Redis when scaling horizontally.
- **Chat moderation latency:** Moderation waits on the LLM and falls back cleanly to a fast regex word list if the LLM is unavailable or unconfigured.
- **Vanilla front end:** Zero build step and tiny payload, trading off component ergonomics of a framework like React.
