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
- users(email, name, hash, role)
- balls(match_id, seq, game, data, commentary), primary key (match_id, seq)
- predictions, primary key (user, game, innings, over)
- chat(name, text), pushes(endpoint, data)

## Key choices
- A ball is saved before it is sent. A new socket queues live balls while it replays stored ones.
- The score is derived from balls, so there is no second copy to drift.
- Ask: the model only picks a lookup; code computes every number. Commentary with unknown numbers is rejected.
- With Redis, one instance holds a lock and simulates; all instances fan out.

## Trade-offs and limits at 100,000 fans
- The first limit is one Node process holding every socket and sending in a loop. Add instances behind Redis and a load balancer.
- Then reconnect storms hitting Postgres for replay: cache recent balls in memory.
- Login lockout and AI caches are per instance. Chat moderation waits on the AI and falls back to a word list.
- Vanilla JavaScript front end: no build step, but less structure than React.
