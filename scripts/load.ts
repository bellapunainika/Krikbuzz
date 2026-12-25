import { WebSocket } from 'ws';
const base = (process.argv[2] ?? 'http://localhost:3000').replace(/^http/, 'ws');
const seen = new Map<number, number[]>();
const all = Array.from({ length: 50 }, () => new WebSocket(`${base}/ws?matchId=demo&since=999999999`));
// since= is huge so only live balls arrive.
all.forEach(ws => ws.on('message', d => {
  const m = JSON.parse(String(d));
  if (m.type === 'ball') seen.set(m.seq, [...(seen.get(m.seq) ?? []), Date.now()]);
}));
setTimeout(() => {
  for (const [seq, t] of seen) console.log(`seq ${seq}: ${t.length}/50 clients, spread ${Math.max(...t) - Math.min(...t)} ms`);
  all.forEach(w => w.close());
}, 15000);
