import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';
import { WebSocketServer, WebSocket } from 'ws';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Redis } from 'ioredis';
import { query, migrate } from './db';
import { ask, commentate, describe, grounded, highlights, isAbusive, llm, pulse } from './features';
import { Ball, TEAMS, nextBall, summarize, total } from './cricket';

const MATCH = 'demo';
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('Set JWT_SECRET');
const SECRET = process.env.JWT_SECRET || randomBytes(32).toString('hex');

export async function start(port: number, interval = 2500) {
  await migrate();
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    await query(`INSERT INTO users(email,name,hash,role) VALUES($1,'Admin',$2,'admin')
      ON CONFLICT(email) DO UPDATE SET hash=$2, role='admin'`,
      [ADMIN_EMAIL.toLowerCase(), await bcrypt.hash(ADMIN_PASSWORD, 10)]);
  }
  const since = async (seq: number) => (await query<{ data: Ball }>(
    'SELECT data, commentary FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', [MATCH, seq]))
    .map((r: any) => (r.commentary ? { ...r.data, text: r.commentary } : r.data) as Ball);
  const loadGame = () => query<{ data: Ball }>(
    `SELECT data FROM balls WHERE match_id=$1 AND game=(SELECT MAX(game) FROM balls WHERE match_id=$1)
     ORDER BY seq`, [MATCH]);
  let game = (await loadGame()).map(r => r.data);
  let seq = game.at(-1)?.seq ?? 0;
  const resync = async () => {
    const rows = (await loadGame()).map(r => r.data);
    if (rows.length) {
      game = rows;
      seq = rows.at(-1)!.seq;
    }
  };

  // While a client is catching up, live balls wait in its queue.
  const clients = new Map<WebSocket, Ball[] | null>();

  const url = process.env.REDIS_URL;
  const pub = url ? new Redis(url) : null, sub = url ? new Redis(url) : null;
  const me = randomBytes(8).toString('hex');
  const apply = (b: Ball) => {
    if (b.seq <= seq) return;
    seq = b.seq; game = b.game === game.at(-1)?.game ? [...game, b] : [b];
  };
  const deliver = (raw: string) => {
    const m = JSON.parse(raw);
    if (m.type === 'ball') apply(m);
    for (const [ws, queue] of clients) {
      if (ws.readyState !== WebSocket.OPEN) { clients.delete(ws); continue; }
      if (queue && m.type === 'ball') queue.push(m);
      else try { ws.send(raw); } catch { clients.delete(ws); }
    }
  };
  if (sub) { await sub.subscribe(MATCH); sub.on('message', (_c, raw) => deliver(raw)); }
  const publish = async (m: object) => { const raw = JSON.stringify(m); pub ? await pub.publish(MATCH, raw) : deliver(raw); };

  async function settle(ball: Ball, all: Ball[]) {
    const over = all.filter(b => b.innings === ball.innings && b.over === ball.over);
    const next = nextBall(all, 0, () => 0.5);
    const ended = next.innings !== ball.innings || next.game !== ball.game;
    if (over.filter(b => !b.extra).length < 6 && !ended) return;
    const runs = over.reduce((s, b) => s + total(b), 0);
    const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
    await query(`UPDATE predictions SET points = CASE ABS(bucket-$1::int) WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END
      WHERE game=$2 AND innings=$3 AND "over"=$4`, [actual, ball.game, ball.innings, ball.over]);
    await publish({ type: 'leaderboard' });
    if (ended) highlights(all.filter(b => b.innings === ball.innings))
      .then(h => publish({ type: 'summary', innings: ball.innings, ...h })).catch(console.error);
  }

  const why = new Map<string, string>();
  let alert: (b: Ball) => Promise<void> = async () => {};
  async function produce() {
    const ball: Ball & { text?: string } = nextBall(game, seq + 1);
    ball.text = describe(ball);
    try {
      await query('INSERT INTO balls(match_id,seq,game,data) VALUES($1,$2,$3,$4)',
        [MATCH, ball.seq, ball.game, JSON.stringify(ball)]);
    } catch (err: any) {
      if (err?.code === '23505') {
        await resync();
        throw err;
      }
      throw err;
    }
    const all = ball.game === game.at(-1)?.game ? [...game, ball] : [ball];
    apply(ball);
    await publish(ball);
    if (ball.wicket) alert(ball).catch(console.error);
    await settle(ball, all);
    return ball;
  }
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>) => { const p = chain.then(fn); chain = p.catch(console.error); return p; };
  const step = () => serial(produce);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_q, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss: https://en.wikipedia.org; img-src 'self' https://upload.wikimedia.org" });
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  const fails = new Map<string, { n: number; until: number }>();
  app.get('/api/health', (_q, res) => { res.json({ status: 'ok' }); });

  const session = (u: any) => ({
    token: jwt.sign({ id: u.id, role: u.role }, SECRET, { expiresIn: '7d' }),
    user: { id: u.id, email: u.email, name: u.name, role: u.role },
  });
  app.post('/api/auth/signup', async (req, res) => {
    const { email, password, name } = req.body ?? {};
    if (![email, password, name].every(v => typeof v === 'string') || !/^\S+@\S+\.\S+$/.test(email)
      || password.length < 6 || password.length > 72 || !name.trim())
      return void res.status(400).json({ error: 'Valid email, name and 6+ character password required' });
    const [u] = await query(`INSERT INTO users(email,name,hash) VALUES($1,$2,$3)
      ON CONFLICT(email) DO NOTHING RETURNING *`,
      [email.toLowerCase(), name.trim().slice(0, 40), await bcrypt.hash(password, 10)]);
    if (!u) return void res.status(409).json({ error: 'Email already registered' });
    res.status(201).json(session(u));
  });
  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password)
      return void res.status(400).json({ error: 'Email and password are required' });
    const key = `${req.ip}|${email.toLowerCase()}`, f = fails.get(key);
    if (f && f.n >= 5 && f.until > Date.now()) return void res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    const [u] = await query('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
    if (!u || !(await bcrypt.compare(password, u.hash)))
{
      if (fails.size > 10_000) fails.clear();
      fails.set(key, { n: f && f.until > Date.now() ? f.n + 1 : 1, until: Date.now() + 900_000 });
      return void res.status(401).json({ error: 'Wrong email or password' });
    }
    fails.delete(key);
    res.json(session(u));
  });

  const hashToken = (code: string) => createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
  const sendResetEmail = async (to: string, code: string) => {
    const apiKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL || process.env.ADMIN_EMAIL;
    if (!apiKey || !senderEmail) {
      console.warn('[auth] Brevo not configured:', { hasKey: Boolean(apiKey), hasSender: Boolean(senderEmail) });
      return false;
    }
    try {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: {
          'api-key': apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Krikbuzz Live', email: senderEmail },
          to: [{ email: to }],
          subject: 'Your Krikbuzz Live password reset code',
          textContent: `Your Krikbuzz Live password reset code is: ${code}\n\nThis code expires in 15 minutes. If you did not request a password reset, you can safely ignore this email.`,
          htmlContent: `<div style="font-family:Segoe UI,system-ui,sans-serif;background:#060d18;color:#f1f5f9;padding:24px;border-radius:16px;max-width:440px">
            <h2 style="margin:0 0 8px;color:#38bdf8">Krikbuzz Live</h2>
            <p style="margin:0 0 14px;color:#cbd5e1">Use this one-time code to reset your password (expires in 15 minutes):</p>
            <div style="font-size:28px;font-weight:800;letter-spacing:4px;color:#fde047;background:#0c1a2e;border:1px solid #38bdf844;border-radius:12px;padding:12px 18px;text-align:center">${code}</div>
            <p style="margin:14px 0 0;font-size:12px;color:#94a3b8">If you did not request this, you can safely ignore this email.</p>
          </div>`,
        }),
      });
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        console.error('[auth] Brevo email failed:', r.status, body.slice(0, 300));
        return false;
      }
      console.log('[auth] Brevo reset email accepted:', r.status);
      return true;
    } catch (err: any) {
      console.error('[auth] Brevo email error:', err?.message ?? err);
      return false;
    }
  };
  const forgotHits = new Map<string, { n: number; until: number }>();
  app.post('/api/auth/forgot', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^\S+@\S+\.\S+$/.test(email)) return void res.status(400).json({ error: 'Valid email is required' });
    const fkey = `${req.ip}|forgot|${email}`, f = forgotHits.get(fkey);
    if (f && f.n >= 5 && f.until > Date.now())
      return void res.status(429).json({ error: 'Too many reset requests. Try again in 15 minutes.' });
    if (forgotHits.size > 10_000) forgotHits.clear();
    forgotHits.set(fkey, { n: f && f.until > Date.now() ? f.n + 1 : 1, until: Date.now() + 900_000 });

    // Always return the same generic message to prevent email enumeration.
    const generic = { ok: true, message: 'If an account exists for that email, a reset code has been sent.' };
    const [u] = await query('SELECT id, email, role FROM users WHERE email=$1', [email]);
    if (!u) return void res.json(generic);

    const code = randomBytes(4).toString('hex').toUpperCase();
    const tokenHash = hashToken(code);
    await query('DELETE FROM reset_tokens WHERE user_id=$1 AND used=FALSE', [u.id]);
    await query('INSERT INTO reset_tokens(token_hash,user_id,expires_at) VALUES($1,$2,$3)',
      [tokenHash, u.id, Date.now() + 900_000]);

    const emailed = await sendResetEmail(u.email, code);
    if (emailed) return void res.json(generic);

    const allowDevCode = u.role !== 'admin'
      && (process.env.NODE_ENV !== 'production' || process.env.DEMO_RESET_CODE === 'true');
    if (allowDevCode) {
      return void res.json({ ...generic, demoCode: code });
    }
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[auth] Password reset code for ${u.email}: ${code}`);
    }
    res.json(generic);
  });

  app.post('/api/auth/reset', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!/^\S+@\S+\.\S+$/.test(email) || code.length < 6 || password.length < 6 || password.length > 72)
      return void res.status(400).json({ error: 'Valid email, reset code, and 6+ character password required' });

    const [u] = await query('SELECT id, email FROM users WHERE email=$1', [email]);
    if (!u) return void res.status(400).json({ error: 'Invalid or expired reset code' });

    const tokenHash = hashToken(code);
    const [tok] = await query(
      'SELECT token_hash FROM reset_tokens WHERE token_hash=$1 AND user_id=$2 AND used=FALSE AND expires_at>$3',
      [tokenHash, u.id, Date.now()],
    );
    if (!tok) return void res.status(400).json({ error: 'Invalid or expired reset code' });

    await query('UPDATE users SET hash=$1 WHERE id=$2', [await bcrypt.hash(password, 10), u.id]);
    await query('UPDATE reset_tokens SET used=TRUE WHERE token_hash=$1', [tokenHash]);
    // Clear any prior login lockout for this user after a successful reset.
    for (const k of [...fails.keys()]) {
      if (k.endsWith(`|${u.email}`)) fails.delete(k);
    }
    res.json({ ok: true, message: 'Password updated. You can log in now.' });
  });

  const auth = (role?: string) => (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = jwt.verify(req.headers.authorization?.replace('Bearer ', '') ?? '', SECRET, { algorithms: ['HS256'] }) as any;
      if (role && user.role !== role) return void res.status(403).json({ error: 'Forbidden' });
      res.locals.user = user;
      next();
    } catch { res.status(401).json({ error: 'Login required' }); }
  };

  app.get('/api/matches', (_q, res) => {
    const innings = game.at(-1)?.innings ?? 1;
    res.json({ matches: [{ id: MATCH, status: 'live', teams: TEAMS.map(t => t.name), innings, seq,
      score: summarize(game.filter(b => b.innings === innings)) }] });
  });
  app.param('id', (_req, res, next, id) => id === MATCH ? next() : void res.status(404).json({ error: 'No such match' }));
  app.get('/api/matches/:id/balls', async (req, res) => {
    res.json({ balls: await since(Math.max(0, Math.floor(Number(req.query.since)) || 0)) });
  });
  app.post('/api/matches/:id/simulate', auth('admin'), async (_q, res) => { res.json({ ball: await step() }); });

  // The first over that has no ball yet is the only one open for predictions.
  const openOver = () => {
    let { game: g, innings, over } = nextBall(game, 0, () => 0.5);
    if (game.some(b => b.game === g && b.innings === innings && b.over === over)) over++;
    if (over > 20) { over = 1; if (innings === 1) innings = 2; else { innings = 1; g++; } }
    return { game: g, innings, over };
  };
  const BUCKETS = ['0-5', '6-10', '11+'];
  app.get('/api/matches/:id/predictions/open', (_q, res) => { res.json(openOver()); });
  app.post('/api/matches/:id/predictions', auth(), async (req, res) => {
    const { innings, over, bucket } = req.body ?? {};
    const i = BUCKETS.indexOf(bucket);
    if (i < 0 || !Number.isInteger(innings) || !Number.isInteger(over))
      return void res.status(400).json({ error: 'Need innings, over and bucket' });
    await serial(async () => {
      const open = openOver();
      if (innings !== open.innings || over !== open.over)
        return void res.status(409).json({ error: 'That over is locked or not open', open });
      const rows = await query(`INSERT INTO predictions(user_id,game,innings,"over",bucket) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT DO NOTHING RETURNING user_id`, [res.locals.user.id, open.game, innings, over, i]);
      if (!rows.length) return void res.status(409).json({ error: 'Already predicted' });
      res.status(201).json({ innings, over, bucket });
    });
  });
  app.get('/api/matches/:id/leaderboard', async (_q, res) => {
    res.json({ leaderboard: await query(`SELECT u.id, u.name, COALESCE(SUM(p.points),0)::int AS points
      FROM predictions p JOIN users u ON u.id=p.user_id GROUP BY u.id, u.name ORDER BY points DESC, u.id LIMIT 20`) });
  });

  const hits = new Map<number, number[]>();
  async function limited(id: number) {
    if (pub) {
      const k = `rate:${id}`, n = await pub.incr(k);
      if (n === 1) await pub.expire(k, 10);
      return n > 5;
    }
    const recent = (hits.get(id) ?? []).filter(t => t > Date.now() - 10_000);
    hits.set(id, [...recent, Date.now()].slice(-6));
    return recent.length >= 5;
  }
  app.get('/api/matches/:id/chat', async (_q, res) => {
    res.json({ messages: (await query('SELECT id,name,text FROM chat ORDER BY id DESC LIMIT 50')).reverse() });
  });
  app.post('/api/matches/:id/chat', auth(), async (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text || text.length > 300) return void res.status(400).json({ error: 'Write 1 to 300 characters' });
    if (await limited(res.locals.user.id)) return void res.status(429).json({ error: 'Slow down: 5 messages per 10 seconds' });
    if (await isAbusive(text)) return void res.status(422).json({ error: 'Message blocked. Keep it friendly.' });
    const [m] = await query(`INSERT INTO chat(name,text) SELECT name,$2 FROM users WHERE id=$1 RETURNING id,name,text`,
      [res.locals.user.id, text]);
    await publish({ type: 'chat', ...m });
    res.status(201).json({ message: m });
  });

  app.post('/api/matches/:id/ask', auth(), async (req, res) => {
    const q = String(req.body?.question ?? '').trim().slice(0, 200);
    if (!q) return void res.status(400).json({ error: 'Ask a question' });
    if (await limited(-res.locals.user.id)) return void res.status(429).json({ error: 'Too many questions' });
    res.json(await ask(q, game));
  });
  app.get('/api/matches/:id/history', async (_q, res) => {
    const all = (await query<{ data: Ball }>(`SELECT data FROM balls WHERE match_id=$1
      AND game > (SELECT COALESCE(MAX(game),0) - 10 FROM balls WHERE match_id=$1) ORDER BY seq`, [MATCH])).map(r => r.data);
    const current = all.at(-1)?.game;
    res.json({ matches: [...new Set(all.map(b => b.game))].reverse().map(g => ({ game: g, live: g === current,
      innings: [1, 2].map(n => all.filter(b => b.game === g && b.innings === n)).filter(l => l.length).map(l => ({
        team: l[0].team, ...summarize(l), batters: [...new Set(l.map(b => b.batter))].map(name => {
          const mine = l.filter(b => b.batter === name);
          return { name, runs: mine.reduce((s, b) => s + b.runs, 0), balls: mine.filter(b => b.extra !== 'wide').length };
        }) })) })) });
  });
  app.get('/api/matches/:id/pulse', (_q, res) => { res.json({ overs: pulse(game) }); });
  app.get('/api/matches/:id/summary', async (_q, res) => {
    const done = game.at(-1)?.innings === 2 ? game.filter(b => b.innings === 1) : [];
    res.json(done.length ? await highlights(done) : { highlights: [], summary: null });
  });

  app.get('/api/matches/:id/pulse/:innings/:over', async (req, res) => {
    const o = pulse(game).find(x => x.innings === Number(req.params.innings) && x.over === Number(req.params.over));
    if (!o) return void res.status(404).json({ error: 'No such over' });
    const facts = `Over ${o.over} brought ${o.runs} runs and ${o.wickets} wickets.`;
    let text = why.get(facts);
    if (!text) {
      const ai = await llm('In one short sentence say what this over meant for the batting side. Use only these facts.', facts);
      text = ai && grounded(ai, facts) ? ai : facts;
      why.set(facts, text);
    }
    res.json({ text });
  });

  // Wicket alerts. Set VAPID keys to enable.
  const { VAPID_PUBLIC_KEY: pk, VAPID_PRIVATE_KEY: sk } = process.env;
  if (pk && sk) webpush.setVapidDetails(`mailto:${process.env.ADMIN_EMAIL || 'admin@example.com'}`, pk, sk);
  app.get('/api/push/key', (_q, res) => { res.json({ key: pk && sk ? pk : null }); });
  app.post('/api/push/subscribe', auth(), async (req, res) => {
    const sub = req.body;
    if (!/^https:\/\/(fcm\.googleapis\.com|[\w.-]+\.(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\//.test(sub?.endpoint ?? ''))
      return void res.status(400).json({ error: 'Unsupported push service' });
    await query('INSERT INTO pushes(endpoint,data) VALUES($1,$2) ON CONFLICT DO NOTHING', [sub.endpoint, JSON.stringify(sub)]);
    res.status(201).json({ ok: true });
  });
  alert = async (b: Ball) => {
    if (!pk || !sk) return;
    for (const r of await query('SELECT endpoint,data FROM pushes'))
      webpush.sendNotification(r.data, `Wicket! ${b.batter} is out (${b.wicket}).`)
        .catch(() => query('DELETE FROM pushes WHERE endpoint=$1', [r.endpoint]));
  };

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', async (ws, req) => {
    const params = new URL(req.url!, 'http://x').searchParams;
    if (params.get('matchId') !== MATCH) return ws.close(1008, 'No such match');
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
    const queue: Ball[] = [];
    clients.set(ws, queue);
    try {
      // No "since" means a new viewer: send the current game only.
      const from = params.has('since') ? Math.max(0, Math.floor(Number(params.get('since'))) || 0)
        : (game[0]?.seq ?? 1) - 1;
      let last = from;
      for (const b of await since(from)) {
        if (ws.readyState !== WebSocket.OPEN) break;
        ws.send(JSON.stringify(b));
        last = b.seq;
      }
      for (const b of queue) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (b.seq > last) ws.send(JSON.stringify(b));
      }
      if (clients.has(ws)) clients.set(ws, null);
    } catch { ws.close(1011); }
  });

  await new Promise<void>(r => server.listen(port, r));
  const timer = setInterval(async () => {
    // With Redis, only the instance holding the lock runs the simulator.
    if (pub) {
      await pub.set('leader', me, 'PX', interval * 3, 'NX');
      if (await pub.get('leader') !== me) return;
      await pub.pexpire('leader', interval * 3);
    }
    step().catch(async (err: any) => {
      if (err?.code === '23505') console.warn(`Resynced simulator to seq ${seq} after duplicate key`);
      else {
        console.error('Simulator tick failed:', err?.message ?? err);
        await resync().catch(() => {});
      }
    });
  }, interval);
  // Commentary runs apart from the feed, in batches, and only while someone watches.
  let commenting = false;
  const talker = setInterval(async () => {
    if (!clients.size || commenting) return;
    commenting = true;
    try {
      const fresh = (await query<{ data: Ball }>(`SELECT data FROM balls WHERE match_id=$1 AND commentary IS NULL
        AND seq>$2 ORDER BY seq LIMIT 10`, [MATCH, seq - 20])).map(r => r.data);
      if (!fresh.length) return;
      for (const [n, text] of await commentate(fresh)) {
        await query('UPDATE balls SET commentary=$1 WHERE match_id=$2 AND seq=$3', [text, MATCH, n]);
        await publish({ type: 'commentary', seq: n, text });
      }
    } catch (e) { console.error(e); }
    finally { commenting = false; }
  }, 12_000);
  return { server, stop: () => { clearInterval(timer); clearInterval(talker); pub?.disconnect(); sub?.disconnect(); wss.clients.forEach(c => c.terminate()); server.close(); } };
}
