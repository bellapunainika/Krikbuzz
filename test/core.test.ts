import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { nextBall, summarize, type Ball } from '../server/cricket';

test('wides do not count as legal balls', () => {
  const wide = nextBall([], 1, () => 0.01);
  assert.equal(summarize([wide]).overs, '0.0');
  assert.equal(summarize([wide]).runs, 1);
});

test('contract: auth, roles, replay order', async () => {
  process.env.DATA_DIR = 'memory://';
  const { start } = await import('../server/app');
  const app = await start(3456, 50);
  const base = 'http://localhost:3456';
  try {
    assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { status: 'ok' });
    const res = await fetch(`${base}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.co', password: 'secret1', name: 'A' }) });
    const { token } = await res.json() as any;
    const post = (path: string, body: object) => fetch(`${base}/api/matches/demo/${path}`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const open = await (await fetch(`${base}/api/matches/demo/predictions/open`)).json() as any;
    const guess = { innings: open.innings, over: open.over, bucket: '6-10' };
    assert.equal((await post('predictions', guess)).status, 201);
    assert.equal((await post('predictions', guess)).status, 409);
    assert.equal((await post('chat', { text: 'you idiot' })).status, 422);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await post('chat', { text: 'great shot' })).status);
    assert.deepEqual(codes, [201, 201, 201, 201, 429]);
    const a = await (await post('ask', { question: 'who will win tomorrow?' })).json() as any;
    assert.match(a.answer, /can't answer/);
    const sim = await fetch(`${base}/api/matches/demo/simulate`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    assert.equal(sim.status, 403);
    await new Promise(r => setTimeout(r, 400));
    const seqs: number[] = [];
    const ws = new WebSocket('ws://localhost:3456/ws?matchId=demo&since=2');
    ws.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'ball') seqs.push((m as Ball).seq); });
    await new Promise(r => setTimeout(r, 400));
    ws.close();
    assert.ok(seqs.length > 5);
    seqs.forEach((s, i) => assert.equal(s, i + 3));
  } finally { app.stop(); }
});
