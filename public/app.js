const $ = s => document.querySelector(s), api = '/api/matches/demo';
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls || '' });
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let balls = read('balls', []), session = read('session', null), last = 0, ws, audio, soundOn = false, points = null, opened = 0;
let side = 0, highlightedPlayer = null, drawTimer = null, reconnectTimer = null, toastTimer = null, authMode = 'login';

const SQUAD = [
  ['Rohit Sharma', 'Shubman Gill', 'Virat Kohli', 'Shreyas Iyer', 'KL Rahul', 'Suryakumar Yadav', 'Ravindra Jadeja', 'Mohammed Shami', 'Jasprit Bumrah', 'Kuldeep Yadav', 'Mohammed Siraj'],
  ['Travis Head', 'David Warner', 'Mitchell Marsh', 'Steve Smith', 'Marnus Labuschagne', 'Josh Inglis', 'Glenn Maxwell', 'Mitchell Starc', 'Pat Cummins', 'Adam Zampa', 'Josh Hazlewood'],
];
const TITLE = { 'Steve Smith': 'Steve Smith (cricketer)', 'David Warner': 'David Warner (cricketer)' };
const wiki = new Map();

const initials = name => {
  const parts = String(name || '').trim().split(/\s+/);
  if (!parts.length || !parts[0]) return '?';
  return parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : (parts[0][0] + parts.at(-1)[0]).toUpperCase();
};

const avatarHue = name => [...String(name)].reduce((s, c) => s + c.charCodeAt(0) * 11, 0) % 360;

function toast(message, kind = 'ok') {
  const t = $('#toast');
  if (!t) return;
  t.textContent = message;
  t.dataset.kind = kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

async function call(url, body) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(12_000),
    ...(body ? {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session.token}` }) },
    } : {}),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && session) {
    session = null;
    localStorage.removeItem('session');
    account();
    toast('Session expired — please log in again.', 'err');
  }
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function setNet(state, label) {
  const n = $('#net');
  if (!n) return;
  n.dataset.state = state;
  const txt = n.querySelector('.net-text');
  if (txt) txt.textContent = label;
}

function tone(freq, time = 0.12, type = 'triangle') {
  if (!soundOn || !audio) return;
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.value = 0.14;
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + time);
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + time);
}

const FX_COLORS = ['#fbbf24', '#38bdf8', '#34d399', '#fb7185'];
function burst(chars, n = 28) {
  const fx = $('#fx');
  if (!fx) return;
  for (let i = 0; i < n; i++) {
    const p = el('i', chars[i % chars.length]);
    p.style.cssText = `left:${Math.random() * 100}%;animation-delay:${Math.random() * 0.4}s;color:${FX_COLORS[i % FX_COLORS.length]}`;
    fx.append(p);
    setTimeout(() => p.remove(), 2100);
  }
}

const mark = b => b.wicket ? 'W' : b.extra ? (b.extra === 'wide' ? 'wd' : 'nb') : b.runs;
const badgeClass = b => b.wicket ? 'W' : b.extra ? 'ex' : b.runs === 4 ? 'b4' : b.runs === 6 ? 'b6' : '';

function ballLine(b) {
  const li = el('li', '', 'ball-row');
  const badge = el('span', String(mark(b)).toUpperCase(), `ball-badge ${badgeClass(b)}`.trim());
  const body = el('div', '', 'ball-body');
  body.append(el('span', `${b.over - 1}.${b.ball}`, 'ball-over'), document.createTextNode(b.text || ''));
  li.append(badge, body);
  return li;
}

function photo(title, node, big) {
  if (!wiki.has(title)) {
    wiki.set(title, fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(TITLE[title] ?? title))
      .then(r => (r.ok ? r.json() : {})).catch(() => ({})));
  }
  const currentTarget = node.dataset.name || title;
  wiki.get(title).then(d => {
    const url = (big && d.originalimage?.source) || d.thumbnail?.source;
    if (!url) return;
    if (node.dataset.name && node.dataset.name !== currentTarget) return;
    const img = new Image();
    img.onload = () => {
      if (node.dataset.name && node.dataset.name !== currentTarget) return;
      node.style.backgroundImage = `url("${url}")`;
      node.classList.add('pic');
    };
    img.src = url;
  });
}

function who(name, note) {
  const d = el('div', '', 'who');
  const a = el('span', initials(name), 'av');
  a.dataset.name = name;
  a.style.background = `linear-gradient(135deg, hsl(${avatarHue(name)} 68% 42%), hsl(${(avatarHue(name) + 32) % 360} 65% 28%))`;
  photo(name, a);
  const t = el('div', '', 'who-text');
  t.append(el('div', name, 'who-name'), el('small', note));
  d.append(a, t);
  return d;
}

function batting(list) {
  const m = new Map();
  for (const b of list) {
    const p = m.get(b.batter) ?? { name: b.batter, r: 0, b: 0, f: 0, s: 0, out: 'not out' };
    p.r += b.runs;
    p.b += b.extra === 'wide' ? 0 : 1;
    p.f += b.runs === 4 ? 1 : 0;
    p.s += b.runs === 6 ? 1 : 0;
    if (b.wicket) p.out = `${b.wicket}, b ${b.bowler}`;
    m.set(b.batter, p);
  }
  return [...m.values()];
}

function setResultBadge(b) {
  const r = $('#result');
  const lbl = $('#result-label');
  if (b.wicket) {
    r.textContent = 'OUT';
    r.dataset.kind = 'wicket';
    lbl.textContent = `Wicket · ${b.wicket}`;
  } else if (b.extra) {
    r.textContent = b.extra === 'wide' ? 'WD' : 'NB';
    r.dataset.kind = 'extra';
    lbl.textContent = b.extra === 'wide' ? 'Wide ball' : 'No ball';
  } else if (b.runs === 6) {
    r.textContent = '6';
    r.dataset.kind = 'six';
    lbl.textContent = 'Maximum!';
  } else if (b.runs === 4) {
    r.textContent = '4';
    r.dataset.kind = 'four';
    lbl.textContent = 'Boundary!';
  } else {
    r.textContent = String(b.runs);
    r.dataset.kind = 'dot';
    lbl.textContent = b.runs === 0 ? 'Dot ball' : b.runs === 1 ? '1 run' : `${b.runs} runs`;
  }
}

function stats() {
  const b = balls.at(-1);
  if (!b) return;
  const show = side || b.innings;
  const batted = batting(balls.filter(x => x.innings === show));
  const rest = SQUAD[show - 1]
    .filter(n => !batted.some(p => p.name === n))
    .map(name => ({ name, r: 0, b: 0, f: 0, s: 0, out: 'yet to bat' }));
  const now = batting(balls.filter(x => x.innings === b.innings));
  const activeNames = new Set(now.filter(p => p.out === 'not out').slice(-2).map(p => p.name));

  const rows = [...batted, ...rest].map(p => {
    const isBatting = show === b.innings && activeNames.has(p.name);
    const tr = el('tr', '', isBatting ? 'striker-row' : '');
    if (highlightedPlayer === p.name) tr.classList.add('highlight-row');
    tr.dataset.player = p.name;
    const first = el('td', '');
    first.append(who(isBatting ? `${p.name} *` : p.name, p.out));
    const sr = p.b ? (p.r * 100 / p.b).toFixed(0) : '–';
    tr.append(first, ...[p.r, p.b, p.f, p.s, sr].map(v => el('td', v)));
    return tr;
  });

  $('#card').replaceChildren(...rows);
  $('#t1').classList.toggle('on', show === 1);
  $('#t2').classList.toggle('on', show === 2);
  $('#t1').setAttribute('aria-selected', String(show === 1));
  $('#t2').setAttribute('aria-selected', String(show === 2));
  $('#innings-tag').textContent = b.innings === 1 ? 'IND batting' : 'AUS batting';

  const creaseList = now.filter(p => p.out === 'not out').slice(-2);
  $('#crease').replaceChildren(...(creaseList.length
    ? creaseList.map(p => who(p.name, `${p.r} (${p.b})`))
    : [el('p', 'Innings break', 'muted')]));

  const spell = balls.filter(x => x.innings === b.innings && x.bowler === b.bowler);
  const wkts = spell.filter(x => x.wicket).length;
  const conceded = spell.reduce((s, x) => s + x.runs + (x.extra ? 1 : 0), 0);
  $('#bowler').replaceChildren(who(b.bowler, `${wkts}-${conceded}`));
}

function draw(animate) {
  const b = balls.at(-1);
  if (!b) return;
  const inn = balls.filter(x => x.innings === b.innings);
  const legal = inn.filter(x => !x.extra).length;
  const runs = inn.reduce((s, x) => s + x.runs + (x.extra ? 1 : 0), 0);
  const wkts = inn.filter(x => x.wicket).length;
  const overBalls = inn.filter(x => x.over === b.over);

  $('#team').textContent = `${b.team} · Innings ${b.innings}`;
  if (window.Motion) window.Motion.rollScore(runs, wkts, animate);
  else $('#score').textContent = `${runs}/${wkts}`;
  $('#rate').textContent = `${Math.floor(legal / 6)}.${legal % 6} overs · RR ${legal ? (runs * 6 / legal).toFixed(2) : '0.00'}`;
  $('#over').replaceChildren(...overBalls.map(x => el('i', mark(x), badgeClass(x))));
  window.Motion?.popOverBall(`${b.game}-${b.innings}-${b.over}`, overBalls.length, animate);
  $('#say').textContent = b.text;
  $('#balls').replaceChildren(...balls.slice(-30).reverse().map(ballLine));
  stats();

  const batterChanged = $('#striker').dataset.name && $('#striker').dataset.name !== b.batter;
  const applyFaces = () => {
    for (const [id, capId, role, name] of [
      ['#striker', '#striker-cap', 'Bat', b.batter],
      ['#attack', '#attack-cap', 'Bowl', b.bowler],
    ]) {
      const n = $(id);
      if (n.dataset.name !== name) {
        n.dataset.name = name;
        n.classList.remove('pic');
        n.style.backgroundImage = '';
        n.textContent = initials(name);
        photo(name, n);
      }
      const shortName = name.split(' ').slice(-1)[0];
      $(capId).textContent = `${role} · ${shortName}`;
    }
  };

  setResultBadge(b);
  $('#dots').replaceChildren(...Array.from(
    { length: Math.max(0, 6 - inn.filter(x => x.over === b.over && !x.extra).length) },
    () => el('i', ''),
  ));

  if (!animate) {
    applyFaces();
    return;
  }

  if (window.Motion) {
    window.Motion.playBall(b, { batterChanged, applyFaces });
  } else {
    applyFaces();
  }

  if (b.wicket) tone(110, 0.4, 'sawtooth');
  else if (b.runs === 6) [392, 523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.28), i * 90));
  else if (b.runs === 4) { tone(660); setTimeout(() => tone(880), 100); }
  else tone(300, 0.05);
}

function scheduleDraw(animate) {
  if (animate) {
    if (drawTimer) { cancelAnimationFrame(drawTimer); drawTimer = null; }
    draw(true);
    return;
  }
  if (drawTimer) return;
  drawTimer = requestAnimationFrame(() => {
    drawTimer = null;
    draw(false);
  });
}

function switchTab(tabId) {
  let shown = null;
  document.querySelectorAll('nav button').forEach(x => {
    const active = x.dataset.tab === tabId;
    x.ariaCurrent = active ? 'true' : 'false';
    const sec = $('#' + x.dataset.tab);
    sec.hidden = !active;
    if (active) shown = sec;
  });
  window.Motion?.enterPanel(shown);
}

$('#t1').onclick = () => { side = 1; if (balls.length) stats(); };
$('#t2').onclick = () => { side = 2; if (balls.length) stats(); };

async function history() {
  const { matches } = await call(api + '/history');
  if (!matches.length) {
    $('#games').replaceChildren(el('li', 'No completed matches yet.', 'muted'));
    return;
  }
  $('#games').replaceChildren(...matches.map(g => {
    const li = el('li', '');
    const summaryText = `Match ${g.game}${g.live ? ' (live)' : ''}: ${g.innings.map(i => `${i.team} ${i.runs}/${i.wickets} (${i.overs})`).join(' · ')}`;
    const open = el('button', summaryText, 'game-toggle');
    open.type = 'button';
    open.setAttribute('aria-expanded', 'false');
    const details = el('div', '', 'game-details');
    details.hidden = true;
    for (const inn of g.innings) {
      details.append(el('h3', inn.team));
      for (const p of inn.batters) {
        details.append(el('p', `${p.name}: ${p.runs} (${p.balls})`));
      }
    }
    open.onclick = () => {
      details.hidden = !details.hidden;
      open.setAttribute('aria-expanded', String(!details.hidden));
    };
    li.append(open, details);
    return li;
  }));
}

function focusPlayerInScoreboard(name) {
  const teamIdx = SQUAD.findIndex(team => team.includes(name));
  if (teamIdx >= 0) side = teamIdx + 1;
  highlightedPlayer = name;
  switchTab('sheet');
  if (balls.length) stats();
  const row = $(`#card tr[data-player="${CSS.escape(name)}"]`);
  row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  setTimeout(() => {
    if (highlightedPlayer === name) {
      highlightedPlayer = null;
      if (balls.length) stats();
    }
  }, 3500);
}

function search(q) {
  const word = q.trim().toLowerCase();
  const all = batting(balls);
  const found = word
    ? SQUAD.flat().filter(n => n.toLowerCase().includes(word)).slice(0, 6)
      .map(name => all.find(p => p.name === name) ?? { name, r: 0, b: 0, f: 0, s: 0 })
    : [];
  if (!word) { $('#results').replaceChildren(); return; }
  if (!found.length) {
    $('#results').replaceChildren(el('li', 'No player found matching that name.', 'result-empty'));
    return;
  }
  $('#results').replaceChildren(...found.map(p => {
    const li = el('li', '');
    li.setAttribute('role', 'option');
    const btn = el('button', '', 'result-btn');
    btn.type = 'button';
    btn.append(who(p.name, `${p.r} runs (${p.b} balls) · ${p.f} fours · ${p.s} sixes`));
    btn.onclick = () => {
      $('#find').value = '';
      search('');
      focusPlayerInScoreboard(p.name);
    };
    li.append(btn);
    return li;
  }));
}

$('#find').oninput = e => search(e.target.value);
$('#find').onfocus = e => { if (e.target.value.trim()) search(e.target.value); };
$('#find').onkeydown = e => { if (e.key === 'Escape') { e.target.value = ''; search(''); e.target.blur(); } };
document.addEventListener('click', e => {
  if (!e.target.closest('.search')) $('#results').replaceChildren();
});
document.addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || $('#login').open) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
  e.preventDefault();
  $('#find').focus();
});

async function board() {
  const prev = window.Motion?.captureLeaders();
  const { leaderboard } = await call(api + '/leaderboard');
  if (!leaderboard.length) {
    $('#leaders').replaceChildren(el('li', 'No predictions yet. Be the first!', 'muted'));
    points = 0;
    return;
  }
  $('#leaders').replaceChildren(...leaderboard.map((u, idx) => {
    const li = el('li', '');
    li.dataset.uid = String(u.id);
    li.dataset.pts = String(u.points);
    const rank = el('span', String(idx + 1), `rank-badge ${idx < 3 ? 'r' + (idx + 1) : ''}`.trim());
    const name = el('span', u.name, 'leader-name');
    const pts = el('span', `${u.points} pts`, 'leader-pts');
    li.append(rank, name, pts);
    return li;
  }));
  window.Motion?.animateLeaders(prev);
  const mine = leaderboard.find(u => u.id === session?.user.id)?.points;
  if (mine > points && points !== null) {
    window.Motion?.fireConfetti('coin');
    tone(990, 0.3);
  }
  points = mine ?? 0;
}

async function openOver() {
  const o = await call(api + '/predictions/open');
  const key = `${o.game}-${o.innings}-${o.over}`;
  if ($('#open').dataset.key === key) return;
  Object.assign($('#open').dataset, { key, innings: o.innings, over: o.over });
  $('#open').textContent = `Predict over ${o.over}, innings ${o.innings}`;
  document.querySelectorAll('[data-b]').forEach(x => x.classList.remove('picked'));
  $('#pmsg').textContent = '10 points if right, 3 if one bucket away.';
}

const chat = (m, animate = false) => {
  const list = $('#messages');
  const first = list.firstElementChild;
  if (first && first.classList.contains('muted')) first.remove();
  const li = el('li', '');
  li.append(el('span', `${m.name}:`, 'chat-name'), document.createTextNode(` ${m.text}`));
  list.append(li);
  while (list.children.length > 50) list.firstChild.remove();
  list.scrollTop = list.scrollHeight;
  if (animate) window.Motion?.popIn(li);
};

function summary(m) {
  if (!m.summary) return;
  $('#summary').hidden = false;
  $('#summary').replaceChildren(
    el('strong', 'Innings summary'),
    el('p', m.summary),
    ...m.highlights.map(h => el('p', '★ ' + h)),
  );
}

async function connect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    ws.onclose = null;
    ws.close();
  }
  const reconnect = last > 0;
  if (reconnect) {
    try {
      const { balls: gone } = await call(`${api}/balls?since=${last}`);
      if (gone.length) {
        $('#missed').hidden = false;
        $('#missed').textContent = `What you missed: ${gone.length} balls, ${gone.reduce((s, b) => s + b.runs + (b.extra ? 1 : 0), 0)} runs, ${gone.filter(b => b.wicket).length} wickets.`;
        setTimeout(() => $('#missed').hidden = true, 8000);
      }
    } catch {}
  }
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=demo${reconnect ? '&since=' + last : ''}`);
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    opened = Date.now();
    setNet('live', 'Live');
    if (!reconnect) balls = [];
  };
  sock.onerror = () => {
    if (ws !== sock) return;
    setNet('offline', 'Reconnecting…');
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    setNet('offline', 'Offline · saved score');
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 2000);
  };
  sock.onmessage = e => {
    if (ws !== sock) return;
    const m = JSON.parse(e.data);
    if (m.type === 'ball') {
      if (m.seq <= last) return;
      last = m.seq;
      if (m.game !== balls.at(-1)?.game) balls = [];
      balls.push(m);
      const isLive = Date.now() - opened > 1500;
      scheduleDraw(isLive);
      try { localStorage.setItem('balls', JSON.stringify(balls)); } catch {}
      if (!m.extra && isLive) openOver().catch(() => {});
    } else if (m.type === 'commentary') {
      const b = balls.find(x => x.seq === m.seq);
      if (b) { b.text = m.text; scheduleDraw(false); }
    } else if (m.type === 'chat') chat(m, true);
    else if (m.type === 'leaderboard') board().catch(() => {});
    else if (m.type === 'summary') summary(m);
  };
}

window.addEventListener('online', () => connect());
window.addEventListener('offline', () => setNet('offline', 'Offline · saved score'));

async function pulse() {
  const { overs } = await call(api + '/pulse');
  if (!overs.length) {
    $('#bars').replaceChildren(el('p', 'No overs yet.', 'muted'));
    return;
  }
  $('#bars').replaceChildren(...overs.map(o => {
    const bar = el('button', '', o.momentum < 0 ? 'low' : '');
    bar.type = 'button';
    bar.style.height = Math.min(62, 14 + Math.abs(o.momentum) * 4.5) + 'px';
    bar.title = `Inn ${o.innings} · Over ${o.over}: ${o.runs}r, ${o.wickets}w`;
    bar.ariaLabel = `Innings ${o.innings} over ${o.over}: ${o.runs} runs, ${o.wickets} wickets`;
    bar.setAttribute('aria-pressed', 'false');
    bar.onclick = async () => {
      document.querySelectorAll('#bars button').forEach(b => {
        b.classList.toggle('selected', b === bar);
        b.setAttribute('aria-pressed', String(b === bar));
      });
      $('#why').textContent = 'Reading the over…';
      try {
        $('#why').textContent = (await call(`${api}/pulse/${o.innings}/${o.over}`)).text;
      } catch (err) {
        $('#why').textContent = err.message;
      }
      $('#whyballs').replaceChildren(...balls.filter(b => o.seqs.includes(b.seq)).map(ballLine));
    };
    return bar;
  }));
  window.Motion?.animatePulseBars();
}

function setAuthMode(mode) {
  authMode = mode;
  const isLogin = mode === 'login';
  const isSignup = mode === 'signup';
  const isForgot = mode === 'forgot';
  const isReset = mode === 'reset';
  const authTabs = document.querySelector('.auth-tabs');
  if (authTabs) authTabs.hidden = isForgot || isReset;
  $('#tab-login').classList.toggle('on', isLogin);
  $('#tab-signup').classList.toggle('on', isSignup);
  $('#tab-login').setAttribute('aria-selected', String(isLogin));
  $('#tab-signup').setAttribute('aria-selected', String(isSignup));
  $('#name-field').hidden = !isSignup;
  $('#name-input').required = isSignup;
  $('#code-field').hidden = !isReset;
  $('#code-input').required = isReset;
  $('#pass-field').hidden = isForgot;
  $('#pass-input').required = !isForgot;
  $('#pass-label').textContent = isReset ? 'New password' : 'Password';
  $('#pass-input').autocomplete = isReset || isSignup ? 'new-password' : 'current-password';
  $('#forgot-link').hidden = !isLogin;
  $('#back-login').hidden = !(isForgot || isReset);
  if (!isReset) { $('#reset-note').hidden = true; $('#reset-note').textContent = ''; }
  if (isLogin) {
    $('#login-title').textContent = 'Join the match';
    $('#auth-sub').textContent = 'Log in to predict overs, chat, and ask the Match bot.';
    $('#lsubmit').textContent = 'Log in';
  } else if (isSignup) {
    $('#login-title').textContent = 'Join the match';
    $('#auth-sub').textContent = 'Create a free fan account to appear on the leaderboard and join chat.';
    $('#lsubmit').textContent = 'Create account';
  } else if (isForgot) {
    $('#login-title').textContent = 'Forgot password';
    $('#auth-sub').textContent = 'Enter your registered email to generate a 15-minute reset code.';
    $('#lsubmit').textContent = 'Send reset code';
  } else {
    $('#login-title').textContent = 'Set a new password';
    $('#auth-sub').textContent = 'Enter your reset code and choose a new 6+ character password.';
    $('#lsubmit').textContent = 'Update password';
  }
  $('#lerr').textContent = '';
}

function account() {
  const btn = $('#account');
  const chip = $('#user-chip');
  if (session?.user) {
    chip.hidden = false;
    $('#user-init').textContent = initials(session.user.name);
    $('#user-name').textContent = session.user.name;
    const roleEl = $('#user-role');
    if (session.user.role === 'admin') {
      roleEl.textContent = 'Admin';
      roleEl.hidden = false;
    } else {
      roleEl.hidden = true;
    }
    btn.textContent = 'Log out';
    btn.classList.add('logout-btn');
  } else {
    chip.hidden = true;
    btn.textContent = 'Log in';
    btn.classList.remove('logout-btn');
  }
}

const need = () => {
  if (session) return true;
  setAuthMode('login');
  $('#login').showModal();
  return false;
};

document.querySelectorAll('nav button').forEach(n => n.onclick = () => {
  switchTab(n.dataset.tab);
  tone(500, 0.05);
  if (n.dataset.tab === 'history') history().catch(e => $('#games').replaceChildren(el('li', e.message, 'chat-err')));
  if (n.dataset.tab === 'pulse') pulse().catch(e => $('#why').textContent = e.message);
  if (n.dataset.tab === 'predict') { openOver().catch(() => {}); board().catch(() => {}); }
});

$('#sound').onclick = e => {
  soundOn = !soundOn;
  audio ??= new AudioContext();
  if (soundOn && audio.state === 'suspended') audio.resume().catch(() => {});
  e.target.textContent = soundOn ? 'Sound on' : 'Sound off';
  e.target.ariaPressed = String(soundOn);
  tone(700);
};

$('#account').onclick = () => {
  if (session) {
    const prevName = session.user?.name || 'fan';
    session = null;
    localStorage.removeItem('session');
    account();
    board().catch(() => {});
    toast(`Logged out ${prevName}.`);
  } else need();
};

$('#tab-login').onclick = () => setAuthMode('login');
$('#tab-signup').onclick = () => setAuthMode('signup');
$('#forgot-link').onclick = () => setAuthMode('forgot');
$('#back-login').onclick = () => setAuthMode('login');
$('#close').onclick = () => { $('#lerr').textContent = ''; $('#login').close(); };
$('#login').addEventListener('close', () => { $('#lerr').textContent = ''; });
$('#login').addEventListener('click', e => { if (e.target === $('#login')) $('#login').close(); });

$('#lform').onsubmit = async e => {
  e.preventDefault();
  $('#lerr').textContent = '';
  const submitBtn = $('#lsubmit');
  const prevLabel = submitBtn.textContent;
  const mode = authMode;
  submitBtn.disabled = true;
  submitBtn.textContent = mode === 'signup' ? 'Creating account…'
    : mode === 'forgot' ? 'Sending code…'
    : mode === 'reset' ? 'Updating…'
    : 'Logging in…';
  try {
    const payload = Object.fromEntries(new FormData(e.target));
    if (mode === 'forgot') {
      const r = await call('/api/auth/forgot', { email: payload.email });
      setAuthMode('reset');
      $('#email-input').value = payload.email;
      $('#reset-note').hidden = false;
      $('#reset-note').textContent = r.demoCode
        ? `Demo reset code: ${r.demoCode} (expires in 15 min)`
        : r.message;
      if (r.demoCode) $('#code-input').value = r.demoCode;
      $('#code-input').focus();
      return;
    }
    if (mode === 'reset') {
      await call('/api/auth/reset', { email: payload.email, code: payload.code, password: payload.password });
      const savedEmail = payload.email;
      e.target.reset();
      setAuthMode('login');
      $('#email-input').value = savedEmail;
      $('#pass-input').focus();
      toast('Password updated! Log in with your new password.');
      return;
    }
    if (mode === 'login') { delete payload.name; delete payload.code; }
    if (mode === 'signup') delete payload.code;
    session = await call('/api/auth/' + mode, payload);
    localStorage.setItem('session', JSON.stringify(session));
    e.target.reset();
    $('#login').close();
    account();
    board().catch(() => {});
    toast(mode === 'signup' ? `Welcome, ${session.user.name}!` : `Signed in as ${session.user.name}.`);
  } catch (err) {
    $('#lerr').textContent = err.message;
  } finally {
    submitBtn.disabled = false;
    if (authMode === mode) submitBtn.textContent = prevLabel;
  }
};

document.querySelectorAll('[data-b]').forEach(btn => btn.onclick = async () => {
  if (!need()) return;
  const { innings, over } = $('#open').dataset;
  if (!innings || !over) { $('#pmsg').textContent = 'Still loading next over…'; return; }
  const allBtns = document.querySelectorAll('[data-b]');
  allBtns.forEach(x => { x.disabled = true; });
  $('#pmsg').textContent = 'Locking in your prediction…';
  try {
    await call(api + '/predictions', { innings: +innings, over: +over, bucket: btn.dataset.b });
    allBtns.forEach(x => x.classList.remove('picked'));
    btn.classList.add('picked');
    $('#pmsg').textContent = `Locked in: ${btn.dataset.b} runs for over ${over}.`;
    tone(800);
  } catch (e) {
    $('#pmsg').textContent = e.message;
  } finally {
    allBtns.forEach(x => { x.disabled = false; });
  }
});

async function send(text) {
  if (!need()) return false;
  try {
    await call(api + '/chat', { text });
    return true;
  } catch (e) {
    $('#messages').append(el('li', e.message, 'chat-err'));
    return false;
  }
}

$('#cform').onsubmit = async e => {
  e.preventDefault();
  const i = e.target.querySelector('input');
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = 'Sending…';
  try {
    if (await send(i.value)) i.value = '';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send';
  }
};
document.querySelectorAll('.emoji').forEach(x => x.onclick = () => { burst([x.textContent], 8); send(x.textContent); });

function bubble(text, mine) {
  const li = el('li', text, mine ? 'me' : 'bot');
  $('#talk').append(li);
  li.scrollIntoView({ block: 'nearest' });
  return li;
}

let spoken = false;
$('#qform').onsubmit = async e => {
  e.preventDefault();
  if (!need()) return;
  const input = $('#qform input');
  const sendBtn = $('#qform button[type="submit"]');
  const question = input.value;
  input.value = '';
  sendBtn.disabled = true;
  sendBtn.textContent = 'Thinking…';
  bubble(question, true);
  const reply = bubble('', false);
  const dots = el('span', '', 'typing-dots');
  dots.setAttribute('aria-label', 'Checking the scorebook');
  dots.append(el('i'), el('i'), el('i'));
  reply.append(dots);
  try {
    const r = await call(api + '/ask', { question });
    reply.replaceChildren(el('div', r.answer));
    if (spoken && 'speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(r.answer));
    const used = balls.filter(b => r.evidence.includes(b.seq));
    if (used.length) {
      const show = el('button', `Show me the balls (${used.length})`, 'evidence-btn');
      show.type = 'button';
      show.onclick = () => show.replaceWith(...used.map(b => el('p', `${b.over - 1}.${b.ball} · ${b.text}`, 'evidence-line')));
      reply.append(show);
    }
  } catch (err) {
    reply.textContent = err.message;
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send';
    spoken = false;
  }
};

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen(done, onErr) {
  const r = new Speech();
  r.lang = 'en-IN';
  r.onresult = e => done(e.results[0][0].transcript);
  r.onerror = () => (onErr ? onErr() : toast('Could not hear you. Please type instead.', 'err'));
  r.start();
}

$('#mic').hidden = $('#vfind').hidden = !Speech;
$('#mic').onclick = () => listen(
  t => { spoken = true; $('#qform input').value = t; $('#qform').requestSubmit(); },
  () => bubble('I could not hear you. Please type instead.'),
);
$('#vfind').onclick = () => listen(
  t => { $('#find').value = t.replace(/\.$/, ''); search($('#find').value); },
  () => toast('Could not hear you — try typing a player name.', 'err'),
);

function urlBase64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

$('#alerts').onclick = async e => {
  if (!need()) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const { key } = await call('/api/push/key');
    if (!key) throw new Error('Alerts are not set up yet');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
    await call('/api/push/subscribe', sub.toJSON());
    btn.textContent = 'Alerts on';
    toast('Wicket alerts enabled!');
  } catch (err) {
    btn.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
};

navigator.serviceWorker?.register('/sw.js').catch(() => {});
account();
draw(false);
connect();
call(api + '/summary').then(summary).catch(() => {});
openOver().catch(() => {});
board().catch(() => {});
call(api + '/chat').then(r => r.messages.forEach(m => chat(m, false))).catch(() => {});
photo('Narendra Modi Stadium', $('#stage'), true);
