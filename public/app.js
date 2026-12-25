const $ = s => document.querySelector(s), api = '/api/matches/demo';
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text, className: cls || '' });
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
let balls = read('balls', []), session = read('session', null), last = 0, ws, audio, soundOn = false, points = null, opened = 0;

async function call(url, body) {
  const r = await fetch(url, body ? { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session.token}` }) } } : {});
  const data = await r.json();
  if (r.status === 401 && session) { session = null; localStorage.removeItem('session'); account(); }
  if (!r.ok) throw new Error(data.error);
  return data;
}
function tone(freq, time = .12, type = 'triangle') {
  if (!soundOn) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.value = freq; g.gain.value = .15;
  g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + time);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + time);
}
function burst(chars, n = 30) {
  for (let i = 0; i < n; i++) {
    const p = el('i', chars[i % chars.length]);
    p.style.cssText = `left:${Math.random() * 100}%;animation-delay:${Math.random() * .4}s;color:${i % 2 ? '#e8a917' : '#35b87c'}`;
    $('#fx').append(p); setTimeout(() => p.remove(), 2200);
  }
}
const mark = b => b.wicket ? 'W' : b.extra ? (b.extra === 'wide' ? 'wd' : 'nb') : b.runs;
const line = b => el('li', `${b.over - 1}.${b.ball}  ${b.text}`);
function draw(animate) {
  const b = balls.at(-1); if (!b) return;
  const inn = balls.filter(x => x.innings === b.innings), legal = inn.filter(x => !x.extra).length;
  const runs = inn.reduce((s, x) => s + x.runs + (x.extra ? 1 : 0), 0);
  $('#team').textContent = `${b.team} batting, innings ${b.innings}`;
  $('#score').textContent = `${runs}/${inn.filter(x => x.wicket).length}`;
  $('#rate').textContent = `${Math.floor(legal / 6)}.${legal % 6} overs, run rate ${legal ? (runs * 6 / legal).toFixed(2) : 0}`;
  $('#over').replaceChildren(...inn.filter(x => x.over === b.over).map(x => el('i', mark(x), x.wicket ? 'W' : 'b' + x.runs)));
  $('#say').textContent = b.text;
  $('#balls').replaceChildren(...balls.slice(-30).reverse().map(line));
  stats();
  for (const [id, name] of [['#striker', b.batter], ['#attack', b.bowler]]) {
    const n = $(id); if (n.dataset.name !== name) { n.dataset.name = name; n.style.backgroundImage = ''; n.textContent = name; photo(name, n); }
  }
  $('#result').textContent = b.wicket ? 'OUT' : b.extra ? b.extra.toUpperCase() : b.runs;
  $('#dots').replaceChildren(...Array.from({ length: Math.max(0, 6 - inn.filter(x => x.over === b.over && !x.extra).length) }, () => el('i', '')));
  if (!animate) return;
  for (const k of ['#score', '#result']) { const e = $(k); e.classList.remove('roll'); e.getBoundingClientRect(); e.classList.add('roll'); }
  if (b.wicket) { burst(['│', '╲'], 12); tone(110, .4, 'sawtooth'); }
  else if (b.runs === 6) { burst(['🎉', '●', '▮'], 60); [392, 523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, .3), i * 90)); }
  else if (b.runs === 4) { burst(['▮', '●']); tone(660); setTimeout(() => tone(880), 100); }
  else tone(300, .05);
}
let side = 0;
const SQUAD = [['Rohit Sharma','Shubman Gill','Virat Kohli','Shreyas Iyer','KL Rahul','Suryakumar Yadav','Ravindra Jadeja','Mohammed Shami','Jasprit Bumrah','Kuldeep Yadav','Mohammed Siraj'],['Travis Head','David Warner','Mitchell Marsh','Steve Smith','Marnus Labuschagne','Josh Inglis','Glenn Maxwell','Mitchell Starc','Pat Cummins','Adam Zampa','Josh Hazlewood']];
function who(name, note) {
  const d = el('div', '', 'who'), a = el('span', name.slice(0, 2).toUpperCase(), 'av'), t = el('div', name);
  photo(name, a);
  a.style.background = `hsl(${[...name].reduce((s, c) => s + c.charCodeAt(0) * 7, 0) % 360} 45% 38%)`;
  t.append(el('small', note)); d.append(a, t); return d;
}
function batting(list) {
  const m = new Map();
  for (const b of list) {
    const p = m.get(b.batter) ?? { name: b.batter, r: 0, b: 0, f: 0, s: 0, out: 'not out' };
    p.r += b.runs; p.b += b.extra === 'wide' ? 0 : 1; p.f += b.runs === 4; p.s += b.runs === 6;
    if (b.wicket) p.out = `${b.wicket}, b ${b.bowler}`;
    m.set(b.batter, p);
  }
  return [...m.values()];
}
function stats() {
  const b = balls.at(-1), show = side || b.innings;
  const batted = batting(balls.filter(x => x.innings === show));
  const rest = SQUAD[show - 1].filter(n => !batted.some(p => p.name === n)).map(name => ({ name, r: 0, b: 0, f: 0, s: 0, out: 'yet to bat' }));
  const rows = [...batted, ...rest].map(p => {
    const tr = el('tr', ''), first = el('td', '');
    first.append(who(p.name, p.out));
    tr.append(first, ...[p.r, p.b, p.f, p.s, p.b ? (p.r * 100 / p.b).toFixed(0) : 0].map(v => el('td', v)));
    return tr;
  });
  $('#card').replaceChildren(...rows);
  $('#t1').classList.toggle('on', show === 1); $('#t2').classList.toggle('on', show === 2);
  const now = batting(balls.filter(x => x.innings === b.innings));
  $('#crease').replaceChildren(...now.filter(p => p.out === 'not out').slice(-2).map(p => who(p.name, `${p.r} (${p.b})`)));
  const spell = balls.filter(x => x.innings === b.innings && x.bowler === b.bowler);
  $('#bowler').replaceChildren(who(b.bowler, `${spell.filter(x => x.wicket).length} for ${spell.reduce((s, x) => s + x.runs + (x.extra ? 1 : 0), 0)}`));
}
$('#t1').onclick = () => { side = 1; if (balls.length) stats(); };
$('#t2').onclick = () => { side = 2; if (balls.length) stats(); };
async function history() {
  const { matches } = await call(api + '/history');
  $('#games').replaceChildren(...matches.map(g => {
    const li = el('li', ''), open = el('button', `Match ${g.game}${g.live ? ' (live)' : ''}: ${g.innings.map(i => `${i.team} ${i.runs}/${i.wickets} (${i.overs})`).join(' · ')}`);
    open.onclick = () => li.replaceChildren(open, ...g.innings.flatMap(i => [el('h2', i.team), ...i.batters.map(p => el('p', `${p.name}: ${p.runs} (${p.balls})`))]));
    li.append(open); return li;
  }));
}
$('#clip').onloadeddata = e => e.target.hidden = false;
const wiki = new Map(), TITLE = { 'Steve Smith': 'Steve Smith (cricketer)', 'David Warner': 'David Warner (cricketer)' };
function photo(title, node, big) {
  if (!wiki.has(title)) wiki.set(title, fetch('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(TITLE[title] ?? title))
    .then(r => r.json()).catch(() => ({})));
  wiki.get(title).then(d => {
    const url = (big && d.originalimage?.source) || d.thumbnail?.source;
    if (url) { node.style.backgroundImage = `url("${url}")`; node.classList.add('pic'); }
  });
}
function search(q) {
  const word = q.trim().toLowerCase();
  const all = batting(balls);
  const found = word ? SQUAD.flat().filter(n => n.toLowerCase().includes(word)).slice(0, 5)
    .map(name => all.find(p => p.name === name) ?? { name, r: 0, b: 0, f: 0, s: 0 }) : [];
  $('#results').replaceChildren(...found.map(p => { const li = el('li', ''); li.append(who(p.name, `${p.r} runs from ${p.b} balls, ${p.f} fours, ${p.s} sixes`)); return li; }));
  if (word && !found.length) $('#results').replaceChildren(el('li', 'No player by that name.'));
}
$('#find').oninput = e => search(e.target.value);
$('#find').onkeydown = e => { if (e.key === 'Escape') { e.target.value = ''; search(''); } };
async function board() {
  const { leaderboard } = await call(api + '/leaderboard');
  $('#leaders').replaceChildren(...(leaderboard.length ? leaderboard.map(u => el('li', `${u.name}: ${u.points}`)) : [el('li', 'No predictions yet. Be the first.')]));
  const mine = leaderboard.find(u => u.id === session?.user.id)?.points;
  if (mine > points && points !== null) { burst(['🪙'], 15); tone(990, .3); }
  points = mine ?? 0;
}
async function openOver() {
  const o = await call(api + '/predictions/open'), key = `${o.game}-${o.innings}-${o.over}`;
  if ($('#open').dataset.key === key) return;
  Object.assign($('#open').dataset, { key, innings: o.innings, over: o.over });
  $('#open').textContent = `Predict over ${o.over}, innings ${o.innings}`;
  document.querySelectorAll('[data-b]').forEach(x => x.classList.remove('picked'));
  $('#pmsg').textContent = '10 points if right, 3 if one bucket away.';
}
const chat = m => { $('#messages').append(el('li', `${m.name}: ${m.text}`)); while ($('#messages').children.length > 50) $('#messages').firstChild.remove(); };

function summary(m) {
  if (!m.summary) return;
  $('#summary').hidden = false;
  $('#summary').replaceChildren(el('strong', 'Innings summary'), el('p', m.summary), ...m.highlights.map(h => el('p', '★ ' + h)));
}
async function connect() {
  const reconnect = last > 0;
  if (reconnect) try {
    const { balls: gone } = await call(`${api}/balls?since=${last}`);
    if (gone.length) {
      $('#missed').hidden = false;
      $('#missed').textContent = `What you missed: ${gone.length} balls, ${gone.reduce((s, b) => s + b.runs + (b.extra ? 1 : 0), 0)} runs, ${gone.filter(b => b.wicket).length} wickets.`;
      setTimeout(() => $('#missed').hidden = true, 8000);
    }
  } catch {}
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=demo${reconnect ? '&since=' + last : ''}`);
  ws.onopen = () => { opened = Date.now(); $('#net').textContent = 'Live'; if (!reconnect) balls = []; };
  ws.onclose = () => { $('#net').textContent = 'Offline, showing saved score'; setTimeout(connect, 2000); };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'ball') {
      if (m.seq <= last) return;
      last = m.seq;
      if (m.game !== balls.at(-1)?.game) balls = [];
      balls.push(m); draw(Date.now() - opened > 1500);
      try { localStorage.setItem('balls', JSON.stringify(balls)); } catch {}
      if (!m.extra) openOver().catch(() => {});
    } else if (m.type === 'commentary') { const b = balls.find(x => x.seq === m.seq); if (b) { b.text = m.text; draw(); } }
    else if (m.type === 'chat') chat(m);
    else if (m.type === 'leaderboard') board().catch(() => {});
    else if (m.type === 'summary') summary(m);
  };
}
async function pulse() {
  const { overs } = await call(api + '/pulse');
  $('#bars').replaceChildren(...overs.map(o => {
    const bar = el('button', '', o.momentum < 0 ? 'low' : '');
    bar.style.height = Math.min(120, 10 + Math.abs(o.momentum) * 7) + 'px';
    bar.ariaLabel = `Innings ${o.innings} over ${o.over}: ${o.runs} runs, ${o.wickets} wickets`;
    bar.onclick = async () => {
      $('#why').textContent = 'Reading the over…';
      $('#why').textContent = (await call(`${api}/pulse/${o.innings}/${o.over}`)).text;
      $('#whyballs').replaceChildren(...balls.filter(b => o.seqs.includes(b.seq)).map(line));
    };
    return bar;
  }));
}
function account() { $('#account').textContent = session ? 'Log out' : 'Log in'; }
const need = () => session || ($('#login').showModal(), false);

document.querySelectorAll('nav button').forEach(n => n.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => { x.ariaCurrent = x === n; $('#' + x.dataset.tab).hidden = x !== n; });
  tone(500, .05); if (n.dataset.tab === 'history') history().catch(e => $('#games').textContent = e.message); if (n.dataset.tab === 'pulse') pulse().catch(e => $('#why').textContent = e.message);
});
$('#sound').onclick = e => { soundOn = !soundOn; audio ??= new AudioContext(); e.target.textContent = soundOn ? 'Sound on' : 'Sound off'; e.target.ariaPressed = soundOn; tone(700); };
$('#account').onclick = () => { if (session) { session = null; localStorage.removeItem('session'); account(); } else need(); };
$('#close').onclick = () => $('#login').close();
$('#lform').onsubmit = async e => {
  e.preventDefault();
  try {
    session = await call('/api/auth/' + e.submitter.value, Object.fromEntries(new FormData(e.target)));
    localStorage.setItem('session', JSON.stringify(session)); e.target.reset(); $('#login').close(); account();
  } catch (err) { $('#lerr').textContent = err.message; }
};
document.querySelectorAll('[data-b]').forEach(btn => btn.onclick = async () => {
  if (!need()) return;
  try {
    const { innings, over } = $('#open').dataset;
    await call(api + '/predictions', { innings: +innings, over: +over, bucket: btn.dataset.b });
    btn.classList.add('picked'); $('#pmsg').textContent = `Locked in: ${btn.dataset.b} runs.`; tone(800);
  } catch (e) { $('#pmsg').textContent = e.message; }
});
async function send(text) {
  if (!need()) return false;
  try { await call(api + '/chat', { text }); return true; } catch (e) { $('#messages').append(el('li', e.message)); }
}
$('#cform').onsubmit = async e => { e.preventDefault(); const i = e.target.querySelector('input'); if (await send(i.value)) i.value = ''; };
document.querySelectorAll('.emoji').forEach(x => x.onclick = () => { burst([x.textContent], 8); send(x.textContent); });
function bubble(text, mine) {
  const li = el('li', text, mine ? 'me' : 'bot'); $('#talk').append(li); li.scrollIntoView({ block: 'nearest' }); return li;
}
let spoken = false;
$('#qform').onsubmit = async e => {
  e.preventDefault(); if (!need()) return;
  const input = $('#qform input'), question = input.value; input.value = '';
  bubble(question, true); const reply = bubble('Checking the scorebook…');
  try {
    const r = await call(api + '/ask', { question });
    reply.textContent = r.answer;
    if (spoken) speechSynthesis.speak(new SpeechSynthesisUtterance(r.answer));
    const used = balls.filter(b => r.evidence.includes(b.seq));
    if (used.length) { const show = el('button', `Show me the balls (${used.length})`); show.onclick = () => show.replaceWith(...used.map(b => el('p', `${b.over - 1}.${b.ball} ${b.text}`))); reply.append(show); }
  } catch (err) { reply.textContent = err.message; }
  spoken = false;
};
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen(done) {
  const r = new Speech(); r.lang = 'en-IN';
  r.onresult = e => done(e.results[0][0].transcript);
  r.onerror = () => bubble('I could not hear you. Please type instead.');
  r.start();
}
$('#mic').hidden = $('#vfind').hidden = !Speech;
$('#mic').onclick = () => listen(t => { spoken = true; $('#qform input').value = t; $('#qform').requestSubmit(); });
$('#vfind').onclick = () => listen(t => { $('#find').value = t.replace(/\.$/, ''); search($('#find').value); });
$('#alerts').onclick = async e => {
  if (!need()) return;
  try {
    const { key } = await call('/api/push/key');
    if (!key) throw new Error('Alerts are not set up yet');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await call('/api/push/subscribe', sub.toJSON()); e.target.textContent = 'Wicket alerts on';
  } catch (err) { e.target.textContent = err.message; }
};
navigator.serviceWorker?.register('/sw.js');
account(); draw(); connect(); call(api + '/summary').then(summary).catch(() => {}); openOver().catch(() => {}); board().catch(() => {});
call(api + '/chat').then(r => r.messages.forEach(chat)).catch(() => {});
photo('Narendra Modi Stadium', $('#stage'), true);
