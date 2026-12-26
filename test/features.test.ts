import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { nextBall, summarize, type Ball } from '../server/cricket';
import { ask, describe, grounded, pulse } from '../server/features';

const ball = (overrides: Partial<Ball> & { seq: number }): Ball => ({
  type: 'ball',
  game: 1,
  innings: 1,
  over: 1,
  ball: 1,
  batter: 'Rohit Sharma',
  bowler: 'Mitchell Starc',
  team: 'India',
  runs: 0,
  extra: null,
  wicket: null,
  angle: 45,
  ...overrides,
});

test('summarize counts legal balls, extras, wickets, and run rate accurately', () => {
  const sample: Ball[] = [
    ball({ seq: 1, ball: 1, runs: 4 }),
    ball({ seq: 2, ball: 2, extra: 'wide', runs: 0 }),
    ball({ seq: 3, ball: 2, extra: 'noball', runs: 2 }),
    ball({ seq: 4, ball: 2, wicket: 'bowled', runs: 0 }),
    ball({ seq: 5, ball: 3, runs: 6 }),
  ];
  // Runs: 4 + (0+1) + (2+1) + 0 + 6 = 14; legal balls: 3 (seq 1, 4, 5)
  assert.deepEqual(summarize(sample), {
    runs: 14,
    wickets: 1,
    legalBalls: 3,
    overs: '0.3',
    runRate: 28,
  });
});

test('grounded guardrail accepts known numbers and rejects hallucinated numbers', () => {
  assert.equal(grounded('Over 3 brought 12 runs and 1 wicket.', 'Over 3: 12 runs, 1 wicket'), true);
  assert.equal(grounded('Over 3 brought 15 runs and 1 wicket.', 'Over 3: 12 runs, 1 wicket'), false);
  assert.equal(grounded('A crisp cover drive to the fence!', 'Mitchell Starc to Virat Kohli: FOUR!'), true);
});

test('pulse computes momentum swings accurately per over', () => {
  const sample: Ball[] = [
    ball({ seq: 1, over: 1, ball: 1, runs: 6 }),
    ball({ seq: 2, over: 1, ball: 2, runs: 4 }),
    ball({ seq: 3, over: 2, ball: 1, wicket: 'caught' }),
    ball({ seq: 4, over: 2, ball: 2, runs: 1 }),
  ];
  const result = pulse(sample);
  assert.equal(result.length, 2);
  assert.equal(result[0].momentum, 10 - 0 - 7);
  assert.equal(result[1].momentum, 1 - 6 - 7);
});

test('ask answers grounded intents with exact stats and evidence seqs', async () => {
  const prevKey = process.env.LLM_API_KEY;
  delete process.env.LLM_API_KEY;
  try {
    const sample: Ball[] = [
      ball({ seq: 1, batter: 'Rohit Sharma', bowler: 'Mitchell Starc', runs: 4 }),
      ball({ seq: 2, batter: 'Virat Kohli', bowler: 'Mitchell Starc', runs: 6 }),
      ball({ seq: 3, batter: 'Virat Kohli', bowler: 'Pat Cummins', runs: 4 }),
      ball({ seq: 4, batter: 'Rohit Sharma', bowler: 'Pat Cummins', wicket: 'lbw' }),
    ];
    const top = await ask('Who is the top scorer?', sample);
    assert.match(top.answer, /Virat Kohli.*10 runs/);
    assert.deepEqual(top.evidence, [2, 3]);

    const player = await ask('How many runs has Rohit scored?', sample);
    assert.match(player.answer, /Rohit Sharma has 4 runs from 2 balls/);

    const bowler = await ask('Who is the top bowler?', sample);
    assert.match(bowler.answer, /Pat Cummins has the most wickets: 1/);

    const fours = await ask('How many fours?', sample);
    assert.match(fours.answer, /2 fours/);

    const sixes = await ask('How many sixes?', sample);
    assert.match(sixes.answer, /1 sixes/);

    const score = await ask('What is the score?', sample);
    assert.match(score.answer, /India are 14\/1/);

    const ref = await ask('Will India win tomorrow?', sample);
    assert.match(ref.answer, /can't answer/);
  } finally {
    if (prevKey) process.env.LLM_API_KEY = prevKey;
  }
});

test('nextBall advances innings after 10 wickets and loops to next game', () => {
  const tenWickets: Ball[] = Array.from({ length: 10 }, (_, i) =>
    ball({ seq: i + 1, game: 1, innings: 1, over: 1 + Math.floor(i / 6), ball: (i % 6) + 1, wicket: 'bowled' }));
  const inn2 = nextBall(tenWickets, 11, () => 0.5);
  assert.equal(inn2.game, 1);
  assert.equal(inn2.innings, 2);
  assert.equal(inn2.over, 1);
  assert.equal(inn2.team, 'Australia');

  const inn2Done: Ball[] = [
    ...tenWickets,
    ...Array.from({ length: 10 }, (_, i) =>
      ball({ seq: 11 + i, game: 1, innings: 2, team: 'Australia', over: 1 + Math.floor(i / 6), ball: (i % 6) + 1, wicket: 'caught' })),
  ];
  const nextGame = nextBall(inn2Done, 21, () => 0.5);
  assert.equal(nextGame.game, 2);
  assert.equal(nextGame.innings, 1);
  assert.equal(nextGame.team, 'India');
});

test('describe produces concise factual text for every ball outcome', () => {
  assert.match(describe(ball({ seq: 1, runs: 4 })), /FOUR!$/);
  assert.match(describe(ball({ seq: 2, runs: 6 })), /SIX!$/);
  assert.match(describe(ball({ seq: 3, wicket: 'lbw' })), /OUT, lbw!$/);
  assert.match(describe(ball({ seq: 4, extra: 'wide' })), /wide$/);
  assert.match(describe(ball({ seq: 5, runs: 2 })), /2 run\(s\)$/);
});

test('api edge cases: bad auth, 404 match, lockout, locked predictions, and multi-client fan-out', async () => {
  process.env.DATA_DIR = 'memory://';
  delete process.env.LLM_API_KEY;
  const { start } = await import('../server/app');
  const app = await start(3457, 120);
  const base = 'http://localhost:3457';
  try {
    // Unknown match ID
    assert.equal((await fetch(`${base}/api/matches/nope/balls`)).status, 404);

    // Empty login body returns 400
    assert.equal((await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}),
    })).status, 400);

    // Invalid token returns 401
    assert.equal((await fetch(`${base}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer invalid.token.here' },
      body: JSON.stringify({ text: 'hello' }),
    })).status, 401);

    // Lockout after 5 failed password attempts
    const badLogin = () => fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'lockout@test.co', password: 'wrongpassword' }),
    });
    for (let i = 0; i < 5; i++) assert.equal((await badLogin()).status, 401);
    assert.equal((await badLogin()).status, 429);

    // Forgot & reset password flow (unknown email returns generic 200; wrong & reused codes fail)
    const unknownForgot = await fetch(`${base}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@test.co' }),
    });
    assert.equal(unknownForgot.status, 200);
    assert.equal(((await unknownForgot.json()) as any).demoCode, undefined);

    const resetUserEmail = 'reset@test.co';
    await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, password: 'oldpassword', name: 'Resetter' }),
    });
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    const forgotRes = await (await fetch(`${base}/api/auth/forgot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail }),
    })).json() as any;
    process.env.NODE_ENV = prevEnv;
    assert.ok(forgotRes.demoCode, 'non-production forgot should return demoCode for fan');

    const badReset = await fetch(`${base}/api/auth/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, code: 'WRONGCOD', password: 'newpassword1' }),
    });
    assert.equal(badReset.status, 400);

    const okReset = await fetch(`${base}/api/auth/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, code: forgotRes.demoCode, password: 'newpassword1' }),
    });
    assert.equal(okReset.status, 200);

    // Token is single-use
    const reuseReset = await fetch(`${base}/api/auth/reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, code: forgotRes.demoCode, password: 'anotherpass1' }),
    });
    assert.equal(reuseReset.status, 400);

    // Old password fails, new password succeeds
    assert.equal((await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, password: 'oldpassword' }),
    })).status, 401);
    assert.equal((await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: resetUserEmail, password: 'newpassword1' }),
    })).status, 200);

    // Sign up and reject predicting an already-completed or invalid future over
    const su = await fetch(`${base}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'pred@test.co', password: 'password123', name: 'Predictor' }),
    });
    const { token } = await su.json() as any;
    const locked = await fetch(`${base}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ innings: 1, over: 19, bucket: '6-10' }),
    });
    assert.equal(locked.status, 409);

    // REST replay returns strictly increasing seq values after cursor
    const replay = await (await fetch(`${base}/api/matches/demo/balls?since=1`)).json() as { balls: Ball[] };
    assert.ok(replay.balls.length >= 2);
    replay.balls.forEach((b, idx) => {
      assert.equal(b.type, 'ball');
      assert.ok(b.seq > 1);
      if (idx > 0) assert.ok(b.seq > replay.balls[idx - 1].seq);
    });

    // Multi-client WebSocket fan-out receives identical ordered live seqs
    const sockets = Array.from({ length: 5 }, () => new WebSocket('ws://localhost:3457/ws?matchId=demo&since=999999'));
    const seen = sockets.map(() => [] as number[]);
    sockets.forEach((ws, idx) => ws.on('message', d => {
      const m = JSON.parse(String(d));
      if (m.type === 'ball') seen[idx].push(m.seq);
    }));
    await new Promise(r => setTimeout(r, 550));
    sockets.forEach(ws => ws.close());
    seen.forEach(arr => assert.ok(arr.length >= 2, 'each client should receive live balls'));
    const first = seen[0];
    seen.forEach(arr => assert.deepEqual(arr.slice(0, Math.min(arr.length, first.length)), first.slice(0, Math.min(arr.length, first.length))));
  } finally {
    app.stop();
  }
});
