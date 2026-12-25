# Practise these in your own words, with the app open
**Missed balls:** the client remembers the last seq and reconnects with since=. The server queues live balls, replays stored ones, then sends the queue, skipping duplicates. (server/app.ts, `wss.on`)

**Invented stats:** the AI only chooses a lookup; code counts from stored balls and writes the answer. "Show me the balls" proves it. (server/features.ts, `ask`)

**100,000 fans:** one process runs out first. Scale out with Redis; then protect the database from reconnect storms.

**Auth:** bcrypt hashes, signed 7-day tokens, roles checked on the server, lockout after 5 wrong passwords. Limits: the token is in localStorage and cannot be revoked early.

**Demo order:** score and a boundary, turn Wi-Fi off and on, predict, chat abuse blocked, ask, pulse.
