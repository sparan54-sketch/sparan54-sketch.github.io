'use strict';
(() => {
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const API = LOCAL ? '' : 'https://klnsgxptxqurprrbaelg.supabase.co';
const KEY = 'sb_publishable_Y0ki_5T6Fn3Fq9eZ1n1Npg_lB9Xx1Qm';
const $ = id => document.getElementById(id);
const CALM = matchMedia('(prefers-reduced-motion:reduce)');
const store = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch {} } };
const ROOMS = {
  kitchen: { name: 'Kitchen', game: 'Fallen magnets', alt: 'fridge' },
  living: { name: 'Living room', game: 'Eight records' },
  bathroom: { name: 'Bathroom', game: 'Soap code' },
  workshop: { name: 'Workshop', game: 'Sanded signs' },
  bedroom: { name: 'Bedroom', game: '' } };
const PLAY = ['kitchen', 'living', 'bathroom', 'workshop'];
const LINES = {
  door: 'Who is it? Say the key and wipe your feet.',
  wrongkey: 'That isn’t it. My grandmother was a barn, and even she locked up.',
  intro: 'Four rooms, each with a game in it. Beat three and I have to give something up. I hate that.',
  fun: 'I’ve paid up once already. This one’s for bragging.',
  one: 'One room down. I wasn’t using it anyway.',
  two: 'That’s two. One more and I owe you.',
  slip: 'That room stays mine. You can’t afford to lose another.',
  kitchen: 'The magnets fell off the fridge. Put the words back.',
  living: 'Eight records. Take one from either end, and so will I. Bigger pile wins, and a tie is yours.',
  bathroom: 'Four soaps are hiding behind my mirror, all in a row. Seven tries to get the order right. Do wash your hands first.',
  workshop: 'I sanded the vowels off my signs, and the spaces slipped. Read them to me.',
  won: 'Three rooms. Fine. Fine! I always give in the end. It’s in the name.',
  doors: 'Pick a door. What’s behind it stays my secret until it’s on your porch.',
  claimed: 'It’s in my book, with the time on it. Act surprised later.',
  lost: 'The House keeps it. Come back in, I’ve already moved the furniture.',
  beat: 'You beat a room. I’ll be telling the garage about this.',
  kept: 'This room stays mine. The carpet and I are very happy.',
  right1: 'Correct. Annoying.', right2: 'Yes. Who told you?', right3: 'Right. I felt that in my pipes.',
  wrong1: 'No. And there goes a bulb.', wrong2: 'Wrong. The lamp took it personally.',
  desk: 'You again. Back door’s open.', setup: 'New locks. Choose two keys and don’t write them on me.' };
const FAILS = { signed_out: 'You’re signed out. Use your key again.', setup_used: 'That setup link has already been used, or it isn’t complete.', key_short: 'That key is too short. The guest key needs 5 letters or numbers, yours needs 8.', key_same: 'The two keys have to be different.', locked: 'Too many wrong keys. The lock opens again in 15 minutes.', wrong_key: 'That key doesn’t fit. Capitals and spaces don’t matter, so check the spelling.', not_ready: 'The House isn’t open yet.', last_bulb: 'That’s your last bulb, so no more hints.', blank: 'Type an answer first.', door_shut: 'Nothing is behind that door right now. Pick another.', bad_url: 'That address doesn’t look right. It should start with https:// and have no spaces.', bad_key: 'That webhook key looks too short or has a space in it.', bad_token: 'That doesn’t look like a GitHub token. It starts with github_pat_.', bad_topic: 'A topic is 6 to 64 letters, numbers, dashes or underscores.', bad_ceiling: 'Pick a limit from $5 to $1,000.', slow_down: 'One was just sent. Give it 15 seconds.' };

let V = null, screen = 'home', busy = false, token = store.get('house.t'), role = null, D = null;
const code = new URLSearchParams(location.hash.slice(1)).get('setup'), link = new URLSearchParams(location.hash.slice(1)).get('k');

/* small helpers */
const el = (tag, props = {}, ...kids) => { const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k in n && k !== 'list' && typeof v !== 'string') n[k] = v; else n.setAttribute(k, v) }
  n.append(...kids.flat(3).filter(x => x != null && x !== false)); return n };
const svg = s => { const t = document.createElement('template'); t.innerHTML = s; return t.content.firstChild };
const btn = (label, fn, cls = '', extra = {}) => el('button', { type: 'button', class: 'btn ' + cls, onclick: fn, ...extra }, label);
const bulb = on => svg(`<svg viewBox="0 0 24 28" aria-hidden="true"><path class="${on ? 'lit' : 'out'}" d="M12 2a8 8 0 0 0-5 14.2c1 1 1.5 2 1.5 3.8h7c0-1.8.5-2.8 1.5-3.8A8 8 0 0 0 12 2z"/><path class="cap" d="M8.5 20h7v4l-2 2h-3l-2-2z"/></svg>`);
const bulbs = (n, max, what = 'bulb') => el('div', { class: 'bulbs', role: 'img', 'aria-label': `${n} of ${max} ${what}s left` }, Array.from({ length: max }, (_, i) => bulb(i < n)));
const say$ = n => Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(new Date(t).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
const top = () => { const go = () => scrollTo(0, 0); go(); requestAnimationFrame(() => { go(); requestAnimationFrame(go) }); setTimeout(go, 120) };
history.scrollRestoration = 'manual';

/* the House's face and voice */
let talkT, blinkT, face = null, audio = null, soundOn = store.get('house.v') === '1', VOICE = null;
function picture(room) {
  const s = $('stage'); if (s.dataset.room === room) return; s.dataset.room = room; s.dataset.face = '';
  const im = (f, tag) => { const i = el('img', { src: `art/${f}.webp`, alt: '', decoding: 'async' }); if (tag) i.dataset.f = tag; return i };
  s.replaceChildren(im(room), ...(room === 'house' ? [im('house-open', 'open'), im('house-shut', 'shut'), im('house-joy', 'joy')] : [])); }
function hush() { clearInterval(talkT); clearTimeout(blinkT); if (audio) { audio.pause(); audio = null } $('stage').classList.remove('jaw'); $('stage').dataset.face = face || ''; blink() }
function blink() { clearTimeout(blinkT); if (CALM.matches || face) return; blinkT = setTimeout(() => { const s = $('stage'); if (s.dataset.face === '' && s.dataset.room === 'house') { s.dataset.face = 'shut'; setTimeout(() => { if (s.dataset.face === 'shut') s.dataset.face = face || '' }, 170) } blink() }, 2600 + Math.random() * 3600) }
function say(id, text) {
  hush(); const t = text || LINES[id] || id; $('says').textContent = t; const s = $('stage'), house = s.dataset.room === 'house' && !face;
  const flap = on => { if (house) s.dataset.face = on ? 'open' : ''; };
  if (soundOn && VOICE && VOICE[id] && !text) {
    const env = VOICE[id], a = audio = new Audio(`voice/${id}.mp3`); if (!house) s.classList.toggle('jaw', !CALM.matches);
    a.onended = () => { if (audio === a) hush() }; a.play().catch(() => { if (audio === a) hush() });
    if (!CALM.matches) talkT = setInterval(() => flap(env[Math.floor(a.currentTime * 12)] === '1'), 60);
  } else if (!CALM.matches) { let n = 0; const end = Math.min(18, Math.ceil(t.length / 5)); if (!house) s.classList.add('jaw'); talkT = setInterval(() => { flap(n % 2 === 0); if (++n > end) hush() }, 125) }
}

/* talking to the server */
async function rpc(fn, args) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
  try {
    const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', signal: c.signal, headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify(args) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(FAILS[j.message] || 'The House dropped the tray. Try that again.'), { code: j.message });
    return j;
  } catch (e) { if (e.code) throw e; throw Object.assign(new Error('The line to the House dropped. Nothing was lost. Check your signal and try again.'), { code: 'offline' }) }
  finally { clearTimeout(t) } }
function oops(e) {
  if (e.code === 'signed_out') { token = null; V = null; role = null; store.set('house.t', null); return door(e.message) }
  let b = $('floor').querySelector('.err'); if (!b) { b = el('p', { class: 'err', role: 'alert' }); $('floor').prepend(b) } b.textContent = e.message; b.scrollIntoView({ block: 'nearest' }) }
async function act(name, arg = {}) {
  if (busy) return null; busy = true; $('floor').setAttribute('aria-busy', 'true'); $('floor').querySelector('.err')?.remove();
  const slow = setTimeout(() => { if (busy) $('says').textContent = 'Hold on. The hallway’s longer than it looks.' }, 2500);
  try { const v = await rpc('house_act', { token, act: name, n: V.show ? V.show.n : 0, arg }); V = v; return v }
  catch (e) { oops(e); return null } finally { clearTimeout(slow); busy = false; $('floor').removeAttribute('aria-busy') } }

/* moving around */
function go(where, line) { screen = where; const room = ROOMS[where] ? where : 'house'; document.body.dataset.room = room;
  face = null; picture(room); $('back').hidden = where === 'home' || where === 'door' || where === 'setup';
  $('name').hidden = !$('back').hidden; draw(); if (line) say(line); top() }
$('back').onclick = () => home();
const wonN = () => PLAY.filter(k => V.show.rooms[k].st === 'won').length, lostN = () => PLAY.filter(k => V.show.rooms[k].st === 'lost').length;
function home() {
  const s = V.show; let l = 'intro';
  if (testing()) { go('home'); say(null, TESTLINE); return }
  if (s && s.status === 'won') { go('doors'); return }
  if (s && s.status === 'claimed') l = s.mode === 'fun' ? 'won' : 'claimed'; else if (s && s.status === 'lost') l = 'lost';
  else if (s && s.status === 'playing') { const w = wonN(), x = lostN(); l = x ? 'slip' : w === 2 ? 'two' : w === 1 ? 'one' : s.mode === 'fun' ? 'fun' : 'intro' } else if (V.paid && V.role === 'guest') l = 'fun';
  go('home', l) }
function draw() { const f = $('floor'); f.className = ''; f.replaceChildren(...[({ home: vHome, doors: vDoors, desk: vDesk, kitchen: vWord, workshop: vWord, living: vLiving, bathroom: vBath }[screen] || (() => []))()].flat(3).filter(Boolean)) }

/* front door */
function door(msg) { screen = 'door'; document.body.dataset.room = 'house'; face = null; picture('house'); $('back').hidden = true; $('name').hidden = false;
  const inp = el('input', { type: 'text', id: 'key', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '60', enterkeyhint: 'go' });
  const b = el('button', { class: 'btn big', type: 'submit' }, 'Knock');
  const err = el('p', { class: 'err', role: 'alert', hidden: !msg }, msg || '');
  $('floor').className = ''; $('floor').replaceChildren(el('form', { onsubmit: async e => { e.preventDefault(); if (busy) return; if (!inp.value.trim()) { err.hidden = false; err.textContent = 'Type the key first.'; inp.focus(); return }
    busy = b.disabled = true; try { const r = await rpc('house_enter', { key: inp.value }); if (r.error) throw Object.assign(new Error(FAILS[r.error]), { code: r.error });
      token = r.token; store.set('house.t', token); V = await rpc('house_look', { token }); role = V.role; busy = false; home() }
    catch (x) { err.hidden = false; err.textContent = x.message; if (x.code === 'wrong_key') say('wrongkey'); inp.focus(); inp.select() } finally { busy = false; b.disabled = false } } },
    el('label', { for: 'key' }, 'The key'), inp, el('div', { class: 'row' }, b), err)); say('door'); top() }
function setup() { go('setup'); const g = el('input', { type: 'text', id: 'g', autocomplete: 'off', autocapitalize: 'none', maxlength: '60' }), o = el('input', { type: 'text', id: 'o', autocomplete: 'off', autocapitalize: 'none', maxlength: '60' });
  const err = el('p', { class: 'err', role: 'alert', hidden: true }), b = el('button', { class: 'btn big', type: 'submit' }, 'Cut the keys');
  $('floor').replaceChildren(el('form', { onsubmit: async e => { e.preventDefault(); if (busy) return; busy = b.disabled = true;
    try { await rpc('house_setup', { code, guest_key: g.value, owner_key: o.value }); history.replaceState(null, '', location.pathname);
      try { const r = await rpc('house_enter', { key: o.value }); if (!r.token) throw 0; token = r.token; store.set('house.t', token); V = await rpc('house_look', { token }); role = V.role; busy = false; await openDesk(); if (!D?.hook || D.hook !== 'button') setTimeout(() => $('tok')?.scrollIntoView({ block: 'center' }), 200) } // straight in, so nobody has to type the new key twice
      catch { busy = false; door(); $('says').textContent = 'Locks changed. Come in with your own key first.' } }
    catch (x) { err.hidden = false; err.textContent = x.message } finally { busy = false; b.disabled = false } } },
    el('p', {}, 'This page works once. The keys can’t be looked up later, so pick two you’ll remember. Don’t reuse a password from anywhere else.'),
    el('label', { for: 'g' }, 'Guest key, for the player'), g, el('p', { class: 'small' }, 'Five or more letters or numbers. Capitals and spaces don’t matter.'),
    el('label', { for: 'o' }, 'Your key, for the back door'), o, el('p', { class: 'small' }, 'Eight or more, and different from the guest key.'), el('div', { class: 'row' }, b), err)); say('setup') }

/* the owner can open any room by itself, as often as they like */
const TESTLINE = 'Try the rooms. Nothing you do in here counts, and nobody hears about it.';
const testing = () => V?.show?.mode === 'test' && V.show.status === 'playing';
const tryRooms = async () => { const v = await act('test'); if (v) home() };
const openTest = async (k, fresh) => { if (fresh || V.show.rooms[k].st !== 'open') { const v = await act('again', { room: k }); if (!v) return; tray.word = ''; tray.text = ''; wash.id = null } go(k, k) };
function vTest() { return [el('ul', { class: 'rooms' }, PLAY.map(k => { const st = V.show.rooms[k].st; return el('li', {}, el('button', { type: 'button', class: 'door', onclick: () => openTest(k) }, el('img', { src: `art/${k}.webp`, alt: '' }), el('span', {}, el('b', {}, ROOMS[k].name), st === 'open' ? ROOMS[k].game : st === 'won' ? 'You beat it. Tap for a new one' : 'You lost it. Tap for a new one'))) })),
  el('p', { class: 'small', style: 'margin-top:14px' }, 'Only you can see this page. Your guest always plays the full show.'),
  el('div', { class: 'row' }, btn('Play a full practice show', start), btn('Back door', () => openDesk(), 'dark')), swap()] }

/* the House itself */
const start = async () => { const v = await act('start'); if (v) go('home', v.show.mode === 'fun' ? 'fun' : 'intro') };
// back to the front door, so one phone can change from the guest's key to the owner's
const swap = () => el('div', { class: 'row' }, btn('Use a different key', () => { if (busy) return; clearTimeout(pollT); hush(); token = V = role = D = null; store.set('house.t', null); door() }, 'dark'));
function vHome() {
  if (testing()) return vTest();
  const s = V.show, desk = V.role === 'owner' && [btn('Test one room at a time', tryRooms, 'dark big'), btn('Back door', () => openDesk(), 'dark big')], out = [];
  if (link && V.role === 'owner') out.push(el('p', { class: 'note center' }, 'This is the guest’s link. You’re signed in with your own key here, so nothing you play counts as the guest’s.'));
  if (!s || ['lost', 'claimed'].includes(s.status)) {
    if (s && s.status === 'claimed') { face = 'joy'; $('stage').dataset.face = 'joy' }
    out.push(el('div', { class: 'center' },
      s && s.status === 'lost' && el('p', {}, `You took ${wonN()} of the 3 rooms you needed. The next show has new puzzles.`),
      s && s.status === 'claimed' && (s.win ? el('p', {}, `You won ${when(s.win.at)} and picked the ${ROOMS[s.win.room].name.toLowerCase()}. `, s.win.told ? 'Word has gone out. ' : 'Your win is saved. ', 'What’s behind the door stays a surprise.', s.mode === 'practice' ? ' This was a practice win.' : '') : el('p', {}, 'You beat the House again. Nothing behind the door this time, only glory.')),
      !s && el('p', {}, V.paid && V.role === 'guest' ? 'The prize has been won. You can still play every room.' : 'Win three rooms and you pick a door. There’s a real gift behind it. Lose two and the House deals you a new show.')),
      el('div', { class: 'row' }, btn(!s ? 'Start the show' : s.status === 'lost' ? 'Play a new show' : 'Play again for fun', start, 'big')));
    if (s && s.status !== 'playing') { const missed = missedList(s); missed && out.push(missed) }
    if (s && s.status === 'claimed' && s.win && !s.win.told) poll();
    return [out, desk && el('div', { class: 'row' }, desk), swap()] }
  const w = wonN(), x = lostN();
  return [el('p', { class: 'tally' }, el('span', {}, `${w} of 3 rooms won`), el('span', {}, x ? 'One lost, none to spare' : 'You can lose one')),
    el('ul', { class: 'rooms' }, PLAY.map(k => { const r = s.rooms[k], prog = r.st === 'won' ? 'Beaten' : r.st === 'lost' ? 'The House kept it' : k === 'living' ? (r.picks.length ? 'Halfway through' : ROOMS[k].game) : r.i ? `${ROOMS[k].game}, ${r.i} of ${r.total} done` : ROOMS[k].game;
      return el('li', {}, el('button', { type: 'button', class: 'door ' + r.st, disabled: r.st !== 'open', onclick: () => go(k, k) }, el('img', { src: `art/${k}.webp`, alt: '' }), el('span', {}, el('b', {}, ROOMS[k].name), prog))) })),
    V.role === 'owner' && el('p', { class: 'small', style: 'margin-top:14px' }, 'You’re in with your own key, so this is a practice show.'), desk && el('div', { class: 'row' }, desk), swap()] }
function missedList(s) { const m = ['kitchen', 'workshop'].filter(k => s.rooms[k].st === 'lost' && s.rooms[k].got.length); return m.length ? el('p', { class: 'small center' }, 'The one that got away: ' + m.map(k => `“${nice(k, s.rooms[k].got.at(-1))}”`).join(' and ') + '.') : null }
const nice = (k, t) => k === 'kitchen' ? t[0] + t.slice(1).toLowerCase() : t;
let pollN = 0, pollT; function poll() { clearTimeout(pollT); if (pollN > 30) return; pollT = setTimeout(async () => { pollN++; try { const v = await rpc('house_look', { token }); if (screen === 'home' && !busy) { V = v; if (v.show?.win?.told) draw(); else poll() } } catch { poll() } }, 5000) }

/* prize doors */
let chosen = null;
function vDoors() { face = 'joy'; $('stage').dataset.face = 'joy'; $('back').hidden = true; $('name').hidden = false; if (!$('says').dataset.d) { say('won'); }
  const open = V.doors || [], b = btn(chosen ? `Open the ${ROOMS[chosen].name.toLowerCase()} door` : 'Pick a door first', async () => { const v = await act('pick', { room: chosen }); if (v) { chosen = null; pollN = 0; go('home', 'claimed') } }, 'big', { disabled: !chosen });
  return [el('p', { class: 'center', style: 'margin:0 auto 14px' }, 'You won. One door opens, and there’s a real gift behind it. The door is your choice. The gift stays a surprise.'),
    open.length ? el('ul', { class: 'rooms doors5' }, open.map(k => el('li', {}, el('button', { type: 'button', class: 'door', 'aria-pressed': String(chosen === k), onclick: () => { chosen = k; const y = scrollY; draw(); scrollTo(0, y); say('doors') } }, el('img', { src: `art/${k}.webp`, alt: '' }), el('span', {}, el('b', {}, ROOMS[k].name)))))) : el('p', { class: 'err' }, 'The doors are being painted. Your win is saved, so come back in a little while.'),
    open.length ? el('div', { class: 'row' }, b) : null] }

/* shared parts of a room */
function after(k) { const r = V.show.rooms[k]; if (r.st === 'open') return null; const s = V.show.status;
  if (testing()) return el('div', { class: 'center' }, el('h2', {}, r.st === 'won' ? `You beat the ${ROOMS[k].name.toLowerCase()}` : 'The House keeps this one'), el('div', { class: 'row' }, btn('Play this room again', () => openTest(k, true), 'big'), btn('Try another room', () => home(), 'dark big')));
  const next = s === 'won' ? ['See the doors', () => go('doors')] : s === 'lost' ? ['Back to the House', () => home()] : ['Next room', () => home()];
  if (s === 'claimed') next[0] = 'See how you did', next[1] = () => home();
  return el('div', { class: 'center' }, el('h2', {}, r.st === 'won' ? `You beat the ${ROOMS[k].name.toLowerCase()}` : 'The House keeps this one'), el('div', { class: 'row' }, btn(next[0], next[1], 'big'))) }
let ri = 0; function react(say_, k) { const st = V.show.rooms[k].st; if (st !== 'open') return say(st === 'won' ? 'beat' : 'kept');
  if (say_ === 'right') say('right' + (1 + ri++ % 3)); else if (say_ === 'wrong') say('wrong' + (1 + ri++ % 2)); else if (say_ === 'letters') say(null, 'Use every magnet, once each. No charge.'); else if (say_ === 'spelling') say(null, 'You’ve got it. Check the spelling and read it again. No charge.'); else if (say_ === 'hint') say(null, 'There. That cost you a bulb, and I enjoyed it.'); else if (say_ === 'undo') say(null, 'Fine, put them back. That was the spare needle.'); else if (say_ === 'stale') say(null, 'This show moved on in another window. Here’s where it stands.') }

/* kitchen and workshop */
const tray = { word: '', order: [], put: [] };
function vWord() { const k = screen, r = V.show.rooms[k], kit = k === 'kitchen', out = [];
  const done = r.got.length ? el('ul', { class: 'done', 'aria-label': 'Finished' }, r.got.map((g, i) => el('li', {}, (r.st === 'lost' && i === r.got.length - 1 ? 'Missed: ' : '') + nice(k, g)))) : null;
  if (r.st !== 'open') return [after(k), done];
  out.push(el('div', { class: 'top' }, el('span', {}, `${kit ? 'Word' : 'Sign'} ${r.i + 1} of ${r.total}`), bulbs(r.bulbs, 3)));
  const hint = btn(r.bulbs > 1 ? 'Hint, costs a bulb' : 'No hints on the last bulb', async () => { const v = await act('hint', { room: k }); if (v) { if (kit) lockHint(); draw(); react(v.say, k) } }, 'dark', { disabled: r.bulbs < 2 || (kit && r.hint.length >= r.tiles.length - 1) });
  if (kit) {
    if (tray.word !== r.tiles + V.show.id) { tray.word = r.tiles + V.show.id; tray.order = [...r.tiles].map((c, i) => ({ c, i })); tray.put = []; lockHint() }
    const full = tray.put.length === r.tiles.length, again = () => { const y = scrollY; draw(); scrollTo(0, y) };
    const back = i => { if (i >= r.hint.length) { tray.put.splice(i, 1); again() } };
    out.push(el('p', { class: 'clue' }, r.clue),
      el('div', { class: 'slots', 'aria-label': 'Your word' }, [...r.tiles].map((_, i) => { const p = tray.put[i]; return el('button', { type: 'button', class: 'slot' + (i < r.hint.length ? ' fixed' : ''), disabled: !p || i < r.hint.length, 'aria-label': p ? `${p.c}, tap to take it off` : `Empty space ${i + 1}`, onclick: () => back(i) }, p ? p.c : '') })),
      el('div', { class: 'mags' }, tray.order.map(m => el('button', { type: 'button', class: 'mag', disabled: tray.put.includes(m), 'aria-label': m.c, onclick: () => { tray.put.push(m); again() } }, m.c))),
      el('div', { class: 'row' }, btn('Stick it up', () => submit(k, tray.put.map(p => p.c).join('')), 'big', { disabled: !full, id: 'go' })),
      el('div', { class: 'row' }, btn('Take one off', () => back(tray.put.length - 1), 'dark', { disabled: tray.put.length <= r.hint.length }), btn('Shuffle', () => { for (let i = tray.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [tray.order[i], tray.order[j]] = [tray.order[j], tray.order[i]] } again() }, 'dark'), hint));
  } else {
    const inp = el('input', { type: 'text', id: 'read', autocomplete: 'off', maxlength: '120', enterkeyhint: 'done', value: tray.word === r.sanded ? tray.text || '' : '', oninput: () => { tray.word = r.sanded; tray.text = inp.value } });
    out.push(el('div', { class: 'sign' }, r.sanded, el('small', {}, `${r.clue}. ${r.n} words.`)), r.hint && el('p', { class: 'note' }, 'It starts with “' + r.hint + '”.'),
      el('form', { onsubmit: e => { e.preventDefault(); if (inp.value.trim()) submit(k, inp.value); else oops(new Error(FAILS.blank)) } }, el('label', { for: 'read' }, 'What did the sign say?'), inp, el('div', { class: 'row' }, el('button', { class: 'btn big', type: 'submit' }, 'Read it out'))), el('div', { class: 'row' }, hint)) }
  return [out, done] }
function lockHint() { const h = V.show.rooms.kitchen.hint; if (!h) return; tray.put = []; for (const c of h) tray.put.push(tray.order.find(m => m.c === c && !tray.put.includes(m))) }
async function submit(k, text) { const v = await act('answer', { room: k, text }); if (!v) return; if (v.say === 'right') tray.text = ''; if (v.say === 'wrong' && k === 'kitchen') { tray.put = []; lockHint() }
  draw(); react(v.say, k); if (v.say === 'right' || v.show.rooms[k].st !== 'open') top(); else $('read')?.focus({ preventScroll: true }) }
addEventListener('keydown', e => { if (screen !== 'kitchen' || busy || $('how').open || e.metaKey || e.ctrlKey || e.altKey) return; const r = V?.show?.rooms.kitchen; if (!r || r.st !== 'open') return;
  if (e.key === 'Backspace' && tray.put.length > r.hint.length) { tray.put.pop(); draw() } else if (e.key === 'Enter' && document.activeElement === document.body && tray.put.length === r.tiles.length) submit('kitchen', tray.put.map(p => p.c).join('')); else { const m = tray.order.find(m => m.c === e.key.toUpperCase() && !tray.put.includes(m)); if (m) { tray.put.push(m); draw() } } });

/* living room */
let half = null;
function vLiving() { const r = half || V.show.rooms.living, owner = {}; r.picks.forEach(([w, i]) => owner[i] = w); const live = r.st === 'open' && !half;
  const take = side => async () => { const before = V.show.rooms.living, v = await act('take', { room: 'living', side }); if (!v) return; const n = v.show.rooms.living;
    if (v.say === 'took' && n.picks.length === before.picks.length + 2 && !CALM.matches) { const [, mine] = n.picks.at(-2); half = { ...before, picks: n.picks.slice(0, -1), her: before.her + before.v[mine], [side]: before[side] + (side === 'l' ? 1 : -1) }; draw(); say(null, `${before.v[mine]} for you. My turn.`); await new Promise(z => setTimeout(z, 850)); half = null }
    if (screen !== 'living') return; draw(); const [w, i] = n.picks.at(-1) || []; if (n.st !== 'open') react('', 'living'); else if (v.say === 'took') say(null, `I’ll have the ${n.v[i]}. Your turn.`); else react(v.say, 'living') };
  const rec = (v, i) => { const end = live && (i === r.l || i === r.r), side = i === r.l ? 'l' : 'r'; return el('button', { type: 'button', class: 'rec' + (owner[i] ? ' gone' : end ? ' end' : ''), disabled: !end, 'aria-label': owner[i] ? `${v}, taken by ${owner[i] === 'you' ? 'you' : 'the House'}` : `Record worth ${v}`, onclick: take(side) }, String(v)) };
  const pile = (w, t, n) => el('div', { class: 'pile' }, t, el('strong', {}, String(n)), el('small', {}, r.picks.filter(p => p[0] === w).map(p => r.v[p[1]]).join(' + ') || 'Nothing yet'));
  const total = r.v.reduce((a, b) => a + b, 0);
  return [r.st !== 'open' && after('living'),
    el('div', { class: 'top' }, el('span', {}, r.st === 'open' ? `${Math.floor(total / 2) + total % 2} is a sure win` : `${r.her} to ${r.him}`), el('span', { style: 'display:flex;align-items:center;gap:6px' }, r.st === 'open' && 'Take-back', r.st === 'open' && bulbs(r.bulbs, 1, 'take-back'))),
    el('div', { class: 'recs' }, r.v.map(rec)),
    r.st === 'open' && el('div', { class: 'row' }, btn(`Take the ${r.v[r.l]} on the left`, take('l'), '', { disabled: !live }), btn(`Take the ${r.v[r.r]} on the right`, take('r'), '', { disabled: !live })),
    el('div', { class: 'piles' }, pile('you', 'Your pile', r.her), pile('house', 'House’s pile', r.him)),
    r.st === 'open' && el('div', { class: 'row' }, btn('Take back my last turn', async () => { const v = await act('undo', { room: 'living' }); if (v) { draw(); react(v.say, 'living') } }, 'dark', { disabled: !r.undo || !live }))] }

/* bathroom: four different soaps out of seven, in order. Every soap has its own shape as well as its own color */
const SOAP = [['Rose', '#e8788f', '<path d="M12 21C4 15 2 11 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 3-2 7-10 13z"/>'], ['Lemon', '#f6cf3f', '<circle cx="12" cy="12" r="9.5"/>'], ['Mint', '#6fc49a', '<path d="M3 3h18v18H3z"/>'], ['Sky', '#7fb6ea', '<path d="M12 1.5c5 6 7.5 9 7.5 13a7.5 7.5 0 0 1-15 0c0-4 2.5-7 7.5-13z"/>'], ['Plum', '#a987d6', '<path d="M12 1l11 11-11 11L1 12z"/>'], ['Orange', '#f0924a', '<path d="M12 2l11 19H1z"/>'], ['Pearl', '#fffaf0', '<path d="M12 1l3.2 7.3 7.8.8-5.9 5.2 1.7 7.7-6.8-4-6.8 4 1.7-7.7L1 9.1l7.8-.8z"/>']];
const soap = i => svg(`<svg viewBox="-1 -1 26 26" aria-hidden="true"><g fill="${SOAP[i][1]}" stroke="#33130f" stroke-width="2" stroke-linejoin="round">${SOAP[i][2]}</g></svg>`);
const wash = { id: null, put: [] };
function vBath() { const r = V.show.rooms.bathroom, id = V.show.id + r.got.length + V.show.started; if (wash.id !== id) { wash.id = id; wash.put = [] }
  const row = (g, kids) => el('div', { class: 'soaps' }, g.map(i => el('span', { class: 'soap', role: 'img', 'aria-label': SOAP[i][0] }, soap(i))), kids);
  const tell = t => t.spot === 4 ? 'All four in the right spot' : !t.spot && !t.near ? 'None of these are in it' : [t.spot && `${t.spot} in the right spot`, t.near && `${t.near} in the wrong spot`].filter(Boolean).join(', ');
  const past = r.got.length ? el('ol', { class: 'tries', 'aria-label': 'Your tries' }, r.got.map(t => el('li', {}, row(t.g), el('b', {}, tell(t))))) : null;
  if (r.st !== 'open') return [after('bathroom'), r.st === 'lost' && r.code && el('div', { class: 'note center' }, el('p', {}, 'The soaps were'), row(r.code)), past];
  const again = () => { const y = scrollY; draw(); scrollTo(0, y) }, full = wash.put.length === 4;
  return [el('div', { class: 'top' }, el('span', {}, `${r.bulbs} ${r.bulbs === 1 ? 'try' : 'tries'} left`), bulbs(r.bulbs, 7, 'trie')),
    el('p', { class: 'clue' }, r.got.length ? 'Use what you learned and try again.' : 'Pick four different soaps and guess their order. After each try I’ll say how many are right.'), past,
    el('div', { class: 'soaps now', role: 'group', 'aria-label': 'Your next try' }, [0, 1, 2, 3].map(i => { const s = wash.put[i]; return el('button', { type: 'button', class: 'soap', disabled: s == null, 'aria-label': s == null ? `Empty spot ${i + 1}` : `${SOAP[s][0]}, tap to take it off`, onclick: () => { wash.put.splice(i, 1); again() } }, s != null && soap(s)) })),
    el('div', { class: 'shelf' }, SOAP.map(([n], i) => el('button', { type: 'button', class: 'pick', disabled: wash.put.includes(i) || full, onclick: () => { wash.put.push(i); again() } }, soap(i), n))),
    el('div', { class: 'row' }, btn(full ? 'Try this order' : `Pick ${4 - wash.put.length} more`, async () => { const v = await act('crack', { room: 'bathroom', pick: [...wash.put] }); if (!v) return; const n = v.show.rooms.bathroom; draw(); if (v.say !== 'tried' || n.st !== 'open') { react(v.say, 'bathroom'); top() } else { const l = n.got.at(-1); say(null, tell(l) + '.'); $('floor').querySelector('.tries li:last-child')?.scrollIntoView({ block: 'nearest' }) } }, 'big', { disabled: !full, id: 'try' }))] }

/* the back door */
async function desk(a = 'look', arg = {}) { if (busy) return; busy = true; try { D = await rpc('house_desk', { token, act: a, arg }); const y = scrollY; if (screen === 'desk') { draw(); scrollTo(0, y) } return D } catch (e) { oops(e) } finally { busy = false } }
async function openDesk() { if (await desk()) go('desk', 'desk') }
const MSG = { hook_saved: 'Bot connected. Send a practice win to test it.', button_saved: 'Alert button connected. Send a practice win to test it.', hook_gone: 'Disconnected.', buzz_saved: 'Phone alert saved.', buzz_gone: 'Phone alert removed.', prize_set: 'Saved.', ceiling_set: 'Limit saved.', practice_sent: 'Practice win sent. Tap Check again in a few seconds.', resent: 'Sent again.', new_round: 'New round. The next win counts.', key_set: 'Guest key changed. The old one stopped working.' };
const DEL = w => w.delivery === 'accepted' ? (D.hook === 'button' ? 'The alert button was tapped' : 'Your bot took it') : w.delivery === 'sent' ? 'On its way' : w.delivery === 'waiting' ? 'Saved, nothing connected yet' : `The alert didn’t go through${w.http_status ? ` (error ${w.http_status})` : ''}, tried ${w.attempts} ${w.attempts === 1 ? 'time' : 'times'}`;
function vDesk() { $('floor').className = 'desk'; const real = D.wins.find(w => !w.practice && w.occasion === D.occasion); let pr = 'kitchen';
  const field = (id, label, type, ph) => [el('label', { for: id }, label), el('input', { id, type, placeholder: ph, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' })];
  const form = (go_, label, ...kids) => el('form', { onsubmit: e => { e.preventDefault(); go_(e.target) } }, kids, el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, label)));
  const shut = (t, ...k) => el('section', {}, el('h2', {}, t), k); const rooms = [...new Set(D.prizes.map(p => p.room))];
  const sel = el('div', { class: 'row', role: 'group', 'aria-label': 'Room' }, rooms.map(k => btn(ROOMS[k].name, () => desk('practice', { room: k }), '')));
  return [D.msg && el('p', { class: 'note', role: 'status' }, MSG[D.msg]),
    el('div', { class: 'lights' }, el('p', {}, el('b', {}, 'The prize: '), real ? `won ${when(real.at)}, ${ROOMS[real.room].name.toLowerCase()}` : 'not won yet'),
      el('p', {}, el('b', {}, 'Your guest: '), D.guest.shows ? `${D.guest.shows} ${D.guest.shows === 1 ? 'show' : 'shows'} started, last ${when(D.guest.last)}` : 'hasn’t played yet'),
      el('p', {}, el('b', {}, 'The alert: '), D.hook === 'button' ? 'taps your alert button' : D.hook ? `goes straight to ${D.hook}` : 'not connected')),
    el('div', { class: 'row' }, btn('Check again', () => desk())),
    shut('Connect your alerts', el('p', {}, 'When someone wins, the House taps the House win button in your alerts repo. That buzzes your phone and wakes your bot. It needs a GitHub token to press it.'),
      el('ol', {}, el('li', {}, el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener noreferrer' }, 'Make a token on GitHub')), el('li', {}, 'Pick only your alerts repo, then give it Actions: Read and write.'), el('li', {}, 'Paste it here. It’s locked away on the server and never shown again.')),
      form(f => desk('button', { token: f.tok.value }), D.hook === 'button' ? 'Replace the token' : 'Connect the button', field('tok', 'GitHub token', 'password', 'github_pat_')), D.hook && btn('Disconnect', () => desk('unhook'), 'dark')),
    shut('Practice win', el('p', {}, 'Sends a test win for one room. It’s marked as a test and doesn’t use up the real one.'), sel),
    shut('Wins', D.wins.length ? el('ul', {}, D.wins.map(w => el('li', {}, el('span', {}, el('b', {}, `${w.practice ? 'Practice' : 'Real win'}, ${ROOMS[w.room].name.toLowerCase()}`), el('br'), `${when(w.at)}. ${DEL(w)}.`), w.delivery !== 'accepted' && D.hook && btn('Send again', () => desk('resend', { id: w.id }), 'switch')))) : el('p', {}, 'Wins show up here, with whether the alert went out.')),
    shut('Prize shelf', el('p', {}, `Your bot picks from these for the room that’s chosen. Prices are what the list showed on ${new Date(D.prizes[0].seen + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}. Switch off anything already bought.`),
      form(f => desk('ceiling', { usd: f.usd.value }), 'Save the limit', field('usd', `Spending limit, now ${say$(D.ceiling)}`, 'number', String(+D.ceiling))),
      rooms.map(k => [el('h3', {}, ROOMS[k].name), el('ul', {}, D.prizes.filter(p => p.room === k).map(p => el('li', {}, el('span', {}, el('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, p.name), ' ', el('b', {}, say$(p.price)), p.price > D.ceiling && ' (over your limit)'), btn(p.on ? 'On' : 'Off', () => desk('prize', { id: p.id, on: !p.on }), 'switch', { 'aria-pressed': String(p.on), 'aria-label': `${p.name}: ${p.on ? 'on' : 'off'}` }))))])),
    shut('Without the button', el('p', {}, 'Optional. The House can call a bot’s webhook itself, or buzz your phone itself. You don’t need these if the button is connected.'),
      form(f => desk('hook', { url: f.hurl.value, key: f.hkey.value }), 'Connect a bot directly', field('hurl', 'Webhook address', 'url', 'https://'), field('hkey', 'Webhook key', 'password')),
      form(f => desk('buzz', { topic: f.topic.value }), 'Save the topic', field('topic', 'ntfy topic', 'password')), D.buzz && btn('Turn the phone buzz off', () => desk('unbuzz'), 'dark')),
    shut('Locks', form(f => desk('guestkey', { key: f.gk.value }), 'Change the guest key', field('gk', 'New guest key', 'text')),
      el('p', { style: 'margin-top:18px' }, 'For another birthday or holiday, start a new round and the next win counts again.'), el('div', { class: 'row' }, btn('Start a new round', e => { const b = e.currentTarget; if (b.dataset.sure) desk('again'); else { b.dataset.sure = 1; b.textContent = 'Tap again to start it' } }, 'dark')))] }

/* how to use */
const how = $('how');
$('howbtn').onclick = () => { hush(); const own = V?.role === 'owner', L = (...a) => el('li', {}, ...a), B = t => el('b', {}, t);
  $('howbody').replaceChildren(...[el('h2', { id: 'howtitle' }, 'How to use'), el('p', {}, 'A game show run by a house. Beat three of its four rooms and you pick a door with a gift behind it.'),
    el('ol', {}, L('If the House asks for a key, type it and tap ', B('Knock'), '. To switch later, tap ', B('Use a different key'), '.'), L('Tap ', B('Start the show'), ', then any room. Play them in any order.'), L('You can lose one room. Lose two and you start over with new puzzles.')),
    el('h3', {}, 'The rooms'), el('ul', {}, L(B('Kitchen: '), 'tap the magnets to spell three words, then ', B('Stick it up'), '.'), L(B('Living room: '), 'you and the House take turns taking a record from either end. The bigger pile wins. You get one take-back.'), L(B('Bathroom: '), 'find the four hidden soaps and their order in seven tries. “In the wrong spot” means that soap is in the row, but somewhere else.'), L(B('Workshop: '), 'signs with the vowels gone and the spaces moved. Type what each one said, then ', B('Read it out'), '.')),
    el('h3', {}, 'Light bulbs'), el('p', {}, 'Each wrong answer or hint costs a bulb. When the last one goes out, the House keeps the room. Spelling slips are free.'),
    el('h3', {}, 'Good to know'), el('p', {}, 'Your place is saved as you go, on any phone with the same key. Only the first win earns the gift. ', VOICE && ['Tap ', B('Voice'), ' to hear the House talk.']),
    own && [el('h3', {}, 'Your back door'), el('p', {}, 'Your key only plays practice shows. Tap ', B('Back door'), ' to connect your alerts, send a practice win and set the prizes. Tap ', B('Test one room at a time'), ' to try any room as often as you like.')]].flat().filter(Boolean));
  how.showModal(); how.querySelector('.sheet').scrollTop = 0; document.documentElement.style.overflow = 'hidden' };
$('howshut').onclick = () => how.close(); how.onclick = e => { if (e.target === how) how.close() }; how.onclose = () => { document.documentElement.style.overflow = ''; blink() };
$('sound').onclick = () => { soundOn = !soundOn; store.set('house.v', soundOn ? '1' : '0'); $('sound').setAttribute('aria-pressed', soundOn); if (soundOn) { const id = Object.keys(LINES).find(k => LINES[k] === $('says').textContent); if (id) say(id) } else hush() };
fetch('voice/voice.json?v=6').then(r => r.ok ? r.json() : null).then(j => { if (j) { VOICE = j; $('sound').hidden = false; $('sound').setAttribute('aria-pressed', soundOn) } }).catch(() => {});

(async () => { picture('house'); blink();
  if (code) return setup(); if (!token && !link) return door();
  $('says').textContent = 'One moment. I’m finding my slippers.';
  const enter = async () => { const r = await rpc('house_enter', { key: link }); if (r.error) { const m = r.error === 'wrong_key' ? 'This link doesn’t open the House any more. Ask for a new one, or type a key.' : FAILS[r.error]; throw Object.assign(new Error(m), { code: 'link' }) } token = r.token; store.set('house.t', token) };
  const load = async () => { try { if (!token) await enter(); try { V = await rpc('house_look', { token }) } catch (e) { if (e.code !== 'signed_out' || !link) throw e; await enter(); V = await rpc('house_look', { token }) } role = V.role; home() } catch (e) { if (e.code === 'link') return door(e.message); if (e.code === 'offline') { $('says').textContent = 'I can’t hear you.'; $('floor').replaceChildren(el('p', { class: 'err', role: 'alert' }, e.message), el('div', { class: 'row' }, btn('Try again', load, 'big'))) } else oops(e) } }; load() })();
if (LOCAL) window.__house = { get V() { return V }, LINES };
})();
