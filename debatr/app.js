/* DEBATR page. Plain script, no build step.
   Every rule (clocks, votes, rank, filters) is enforced in the database functions;
   this file only draws what they return and sends what you tap. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- helpers
  var main = document.getElementById('main');
  function el(tag, attrs) {
    var n = document.createElement(tag), k;
    for (k in attrs || {}) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function add(n, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (x) { add(n, x); });
    else n.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
  }
  // Replace everything inside a node. Takes nodes, text, arrays and nulls, like el() does.
  function fill(n) {
    n.textContent = '';
    for (var i = 1; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function x(n) { return (Math.round(n * 100) / 100) + '\u00d7'; }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '\u2212' : '') + Math.abs(n); }
  function span(ms) {
    if (ms <= 0) return 'now';
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 1) return d + 'd ' + (h % 24) + 'h';
    if (h >= 1) return h + 'h ' + (m % 60) + 'm';
    return Math.max(m, 1) + 'm';
  }
  function dur(sec) { return sec >= 3600 ? Math.round(sec / 3600) + ' h' : Math.round(sec / 60) + ' min'; }
  function durWords(sec) { return sec >= 3600 ? Math.round(sec / 3600) + ' hours' : Math.round(sec / 60) + ' minutes'; }
  function left(ms) {
    if (ms >= 3600000) return Math.floor(ms / 3600000) + 'h ' + ('0' + Math.floor(ms % 3600000 / 60000)).slice(-2) + 'm';
    return mmss(ms);
  }
  function mmss(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  var toastTimer;
  function toast(msg, bad) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 6000 : 3500);
  }
  // Run an action from a button: one tap at a time, errors shown in plain words.
  function run(btn, fn) {
    return function (ev) {
      if (ev) ev.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      Promise.resolve().then(fn).catch(function (e) { toast(e.message || String(e), true); })
        .then(function () { btn.disabled = false; });
    };
  }
  function button(label, cls, fn) {
    var b = el('button', { type: 'button', class: cls || 'btn', text: label });
    b.addEventListener('click', run(b, fn));
    return b;
  }
  // A button that asks once more before doing something that costs rank or cannot be undone.
  function sureButton(label, sureLabel, cls, fn) {
    var armed = false, timer;
    var b = el('button', { type: 'button', class: cls || 'linkbtn', text: label });
    b.addEventListener('click', function () {
      if (!armed) {
        armed = true; b.textContent = sureLabel;
        timer = setTimeout(function () { armed = false; b.textContent = label; }, 5000);
        return;
      }
      clearTimeout(timer); armed = false; b.textContent = label;
      run(b, fn)();
    });
    return b;
  }

  // ---------------------------------------------------------------- database
  var cfg = window.DEBATR_CONFIG || {};
  var sb = (cfg.url && cfg.key && window.supabase)
    ? window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'debatr-seat' } })
    : null;

  function rpc(fn, args) {
    return sb.rpc(fn, args || {}).then(function (r) {
      if (r.error) throw new Error(r.error.message || 'The floor did not answer. Try again.');
      return r.data;
    });
  }
  // Voting and sitting down need a device token. It is created the first time you act,
  // with no email and no password, and it lives in this browser.
  function token() {
    return sb.auth.getSession().then(function (r) {
      if (r.data && r.data.session) return;
      return sb.auth.signInAnonymously().then(function (s) {
        if (s.error) throw new Error('This browser could not get a token (' + s.error.message + '). Try again in a minute.');
      });
    });
  }

  var S = { me: null, mine: [], topics: [], settings: null, toVote: 0, offset: 0, after: null };
  function loadState() {
    return rpc('debatr_state').then(function (s) {
      S.me = s.me; S.mine = s.mine || []; S.topics = s.topics; S.settings = s.settings; S.toVote = s.to_vote;
      S.offset = Date.parse(s.now) - Date.now();
      var chip = document.getElementById('seatchip');
      chip.textContent = S.me ? S.me.nick + ' \u00b7 ' + S.me.rank : 'Sit down';
      var badge = document.getElementById('votebadge');
      badge.hidden = !S.toVote; badge.textContent = S.toVote;
    });
  }
  function now() { return Date.now() + S.offset; }
  function needSeat() {
    if (S.me) return true;
    S.after = location.hash;
    location.hash = '#/seat';
    toast('Sit down first. It takes a nickname, nothing else.');
    return false;
  }

  // ---------------------------------------------------------------- pieces
  function tierLine(side) { return side.tier_label + ' \u00b7 ' + x(side.win); }
  function statusWord(b) {
    return { open: 'Open', matched: 'Matched', live: 'Live', voting: 'With the room', closed: 'Card' }[b.status] || b.status;
  }
  function scores(b) {
    var t = (b.l_votes || 0) + (b.r_votes || 0);
    if (b.l_votes == null || !t) return null;
    var l = Math.round(100 * b.l_votes / t);
    return { l: l, r: 100 - l };
  }
  function whoLine(side, open, linked) {
    if (!side.nick) return open ? 'Open podium' : 'Empty';
    // Cards in a list are one big link already, so the name is a link only on the bout page.
    return linked ? el('a', { href: '#/s/' + encodeURIComponent(side.nick), text: side.nick }) : side.nick;
  }
  function pod(b, k, apart) {
    var side = b[k], sc = b.status === 'closed' ? scores(b) : null, won = b.status === 'closed' && b.winner === k;
    var delta = k === 'l' ? b.l_delta : b.r_delta;
    return el('div', { class: 'pod ' + k + (won ? ' won' : '') },
      el('p', { class: 'side', text: (k === 'l' ? 'Left' : 'Right') + (apart ? ' podium' : '') }),
      el('p', { class: 'label', text: side.label }),
      el('p', { class: 'who' },
        
        whoLine(side, b.status === 'open', apart),
        side.nick && side.rank != null && apart ? ' \u00b7 ' + side.rank : null,
        side.mystery ? ' \u00b7 Mystery' : null),
      sc ? el('p', { class: 'score', text: sc[k] }) : null,
      b.status === 'closed' && b.winner ? el('p', { class: 'delta', text: (won ? 'Won' : (b.result === 'forfeit' ? 'Missed the clock' : 'Lost')) + ' \u00b7 rank ' + signed(delta) }) : null,
      b.status === 'closed' && !b.winner ? el('p', { class: 'delta', text: 'Draw \u00b7 rank unchanged' }) : null);
  }
  function headRight(b) {
    if (b.status === 'open') { var o = b.l.nick ? b.r : b.l; return tierLine(o); }
    if (b.status === 'voting') return b.votes_total + ' of ' + b.votes_needed + ' votes';
    if (b.status === 'closed') {
      if (b.result === 'forfeit') return 'Forfeit';
      if (!b.winner && !(b.l_votes + b.r_votes)) return 'Draw';
      var sc = scores(b); return sc ? sc.l + '\u2013' + sc.r : 'Draw';
    }
    if (b.status === 'live') return 'Round ' + Math.min(Math.floor(b.turn_no / 2) + 1, b.rounds) + ' of ' + b.rounds;
    return 'Waiting to start';
  }
  function footLine(b) {
    if (b.status === 'open') return b.turn_no ? 'Weight is locked. Answer the opening to take the other podium.' : 'Waiting on the opening speech.';
    if (b.status === 'live') return (b[b.turn_side].nick || 'Seat') + ' to speak, ' + left(Date.parse(b.turn_deadline) - now()) + ' left.';
    if (b.status === 'voting') return b.can_vote ? 'Read it and vote.' : (b.my_vote ? 'Your vote is in.' : 'The room is voting.');
    if (b.result === 'forfeit') return 'One missed clock ended it.';
    if (b.result === 'draw') return 'The room split even. No rank moved.';
    return 'Final count ' + b.l_votes + '\u2013' + b.r_votes + (b.result === 'timeout' ? ', closed at the 72-hour bell.' : '.');
  }
  function boutCard(b) {
    if (b.hidden) return el('div', { class: 'card' }, el('p', { class: 'muted', text: 'This bout is hidden pending review.' }));
    return el('a', { class: 'card link', href: '#/b/' + b.id },
      el('div', { class: 'cardhead' },
        el('p', { class: 'eyebrow', text: statusWord(b) + ' \u00b7 ' + b.topic_name }),
        el('span', { class: 'price', text: headRight(b) })),
      el('h2', { text: b.claim }),
      b.status === 'open' && b.opening ? el('p', { class: 'opening', text: '\u201c' + (b.opening.length > 180 ? b.opening.slice(0, 177).replace(/\s+\S*$/, '') + '\u2026' : b.opening) + '\u201d' }) : null,
      el('div', { class: 'podiums' }, pod(b, 'l'), pod(b, 'r')),
      el('p', { class: 'cardfoot', text: footLine(b) }));
  }
  function questionCard(q, redraw) {
    function take(k) {
      return function () {
        if (!needSeat()) return;
        return rpc('debatr_take', { p_claim_id: q.claim_id, p_side: k }).then(function (b) { location.hash = '#/b/' + b.id; });
      };
    }
    var w = q.waiting;
    function sideBtn(k) {
      var taken = w && w.open_side !== k;
      var b = button(taken ? q[k].label + ' \u00b7 ' + w.nick : (w ? 'Answer as ' : 'Take ') + q[k].label, 'btn ' + (k === 'l' ? 'left' : 'right'), take(k));
      b.style.whiteSpace = 'normal';
      if (taken) b.disabled = true;
      return b;
    }
    return el('div', { class: 'card' },
      el('div', { class: 'cardhead' },
        el('p', { class: 'eyebrow', text: 'Today \u00b7 ' + q.topic_name }),
        el('span', { class: 'price', text: 'Left ' + tierLine(q.l) })),
      el('h2', { text: q.claim }),
      w ? el('p', { class: 'small muted', text: w.nick + ' has opened and is waiting for an answer.' }) : null,
      el('div', { class: 'votebtns' }, sideBtn('l'), sideBtn('r')),
      el('p', { class: 'cardfoot', text: 'Right is the mirror: ' + tierLine(q.r) + '.' }));
  }
  function manuscript(b, withReport) {
    if (!b.turns || !b.turns.length) return el('p', { class: 'muted', text: 'No speeches yet.' });
    var rounds = [], i;
    for (i = 0; i < b.turns.length; i++) {
      var t = b.turns[i];
      (rounds[t.round - 1] = rounds[t.round - 1] || []).push(t);
    }
    return rounds.map(function (ts, r) {
      return el('div', { class: 'round' },
        el('p', { class: 'rlab', text: 'Round ' + (r + 1) }),
        ts.map(function (t) {
          var side = b[t.side];
          var gone = t.deleted ? 'Removed by the house.' : (t.hidden ? 'Hidden pending review.' : null);
          var rep = null;
          if (withReport && !gone) {
            rep = sureButton('Report', 'Report this speech? Tap again', 'linkbtn', function () {
              return token().then(function () { return rpc('debatr_report', { p_type: 'turn', p_id: t.id }); })
                .then(function () { toast('Reported. Three reports from different devices hide it for review.'); });
            });
          }
          return el('div', { class: 'speech ' + t.side },
            el('p', { class: 'by', text: side.label + ' \u00b7 ' + (side.nick || 'Seat') }),
            gone ? el('p', { class: 'body muted', text: gone }) : el('p', { class: 'body', text: t.body }),
            rep ? el('p', { class: 'meta' }, rep) : null);
        }));
    });
  }
  function voteBox(b, after) {
    // The split stays sealed until you have voted, so the room is not led.
    var parts = [], total = b.votes_total, need = b.votes_needed;
    parts.push(el('p', { class: 'small muted', text: total + ' of ' + need + ' votes in. Closes at ' + need + ', or in ' + span(Date.parse(b.vote_deadline) - now()) + ' with whoever leads.' }));
    if (b.l_votes != null) {
      var t = Math.max(total, 1);
      parts.push(el('div', { class: 'bar', role: 'img', 'aria-label': b.l.label + ' ' + b.l_votes + ', ' + b.r.label + ' ' + b.r_votes },
        el('i', { class: 'l', style: 'width:' + (100 * b.l_votes / t) + '%' }), el('i', { class: 'r', style: 'width:' + (100 * b.r_votes / t) + '%' })));
      parts.push(el('p', { class: 'small', text: b.l.label + ' ' + b.l_votes + ' \u00b7 ' + b.r.label + ' ' + b.r_votes + '. You voted ' + b[b.my_vote].label + '.' }));
    } else {
      parts.push(el('div', { class: 'bar', role: 'img', 'aria-label': total + ' of ' + need + ' votes' }, el('i', { class: 'n', style: 'width:' + Math.min(100, 100 * total / need) + '%' })));
    }
    if (b.can_vote) {
      var cast = function (k) {
        return function () {
          return token().then(function () { return rpc('debatr_vote', { p_id: b.id, p_side: k }); }).then(function (nb) {
            toast(nb.status === 'closed' ? 'Counted. That vote closed the bout.' : 'Counted.');
            return loadState().then(function () { after(nb); });
          });
        };
      };
      parts.push(el('p', { class: 'small', text: 'Who argued it better? One vote from this device.' }));
      parts.push(el('div', { class: 'votebtns' }, button(b.l.label, 'btn left', cast('l')), button(b.r.label, 'btn right', cast('r'))));
    } else if (b.mine) {
      parts.push(el('p', { class: 'small muted', text: 'You sat this bout, so you cannot vote on it.' }));
    }
    return parts;
  }

  function arena() {
    // The room: crimson seats on the left, navy on the right, two podiums on the floor.
    var s = '<svg viewBox="0 0 600 340" role="img" aria-label="Left podium in crimson, right podium in navy, the room in the seats."><defs>' +
      '<linearGradient id="fl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ecd9ad"/><stop offset="1" stop-color="#e2c78f"/></linearGradient></defs>' +
      '<rect width="600" height="340" fill="#efe0bb"/><rect width="300" height="250" fill="#7d241f"/><rect x="300" width="300" height="250" fill="#172a4c"/>' +
      '<path d="M120 0 H480 L420 150 H180 Z" fill="#f0dfb6"/>';
    var i, r, a;
    for (i = 0; i < 28; i++) { a = (i / 28) * Math.PI * 2; s += '<line x1="300" y1="78" x2="' + (300 + Math.cos(a) * 120).toFixed(1) + '" y2="' + (78 + Math.sin(a) * 78).toFixed(1) + '" stroke="#c39a45" stroke-width="1.4" opacity="0.75"/>'; }
    s += '<path d="M300 34 C320 46 338 48 348 48 V86 C348 110 326 124 300 134 C274 124 252 110 252 86 V48 C262 48 280 46 300 34 Z" fill="#c39a45"/>' +
      '<path d="M300 42 C283 51 268 54 259 55 V86 C259 105 277 117 300 126 Z" fill="#8f2b24"/><path d="M300 42 C317 51 332 54 341 55 V86 C341 105 323 117 300 126 Z" fill="#1b3157"/>';
    for (r = 0; r < 4; r++) {
      var y = 150 + r * 26, n = 8 - r, step = 34 + r * 3;
      for (i = 0; i < n; i++) {
        var lx = 14 + i * step + r * 10, rx = 586 - i * step - r * 10, shade = r % 2 ? 0.5 : 0.38;
        s += '<g fill="#000" opacity="' + shade + '"><circle cx="' + lx + '" cy="' + y + '" r="9"/><rect x="' + (lx - 13) + '" y="' + (y + 8) + '" width="26" height="30" rx="9"/>' +
          '<circle cx="' + rx + '" cy="' + y + '" r="9"/><rect x="' + (rx - 13) + '" y="' + (y + 8) + '" width="26" height="30" rx="9"/></g>';
      }
    }
    s += '<ellipse cx="300" cy="300" rx="330" ry="78" fill="url(#fl)"/><ellipse cx="300" cy="302" rx="250" ry="48" fill="none" stroke="#cdb077" stroke-width="2"/>' +
      '<line x1="300" y1="0" x2="300" y2="250" stroke="#c39a45" stroke-width="1" opacity="0.6"/>' +
      '<g><rect x="96" y="196" width="88" height="14" rx="2" fill="#6f1f1a"/><rect x="104" y="210" width="72" height="88" fill="#8f2b24"/><rect x="96" y="296" width="88" height="12" rx="2" fill="#6f1f1a"/>' +
      '<path d="M146 226 L128 258 H141 L134 284 L154 250 H141 Z" fill="#c39a45"/></g>' +
      '<g><rect x="416" y="196" width="88" height="14" rx="2" fill="#13233f"/><rect x="424" y="210" width="72" height="88" fill="#1b3157"/><rect x="416" y="296" width="88" height="12" rx="2" fill="#13233f"/>' +
      '<g fill="#c39a45"><rect x="458.500" y="230" width="3" height="54" rx="1.5"/>';
    for (i = 0; i < 4; i++) { s += '<ellipse cx="451" cy="' + (240 + i * 11) + '" rx="8" ry="4" transform="rotate(-35 451 ' + (240 + i * 11) + ')"/><ellipse cx="469" cy="' + (240 + i * 11) + '" rx="8" ry="4" transform="rotate(35 469 ' + (240 + i * 11) + ')"/>'; }
    s += '</g></g></svg>';
    var f = el('figure', { class: 'arena' });
    f.innerHTML = s;
    f.appendChild(el('figcaption', { text: 'Left podium, right podium, the room in the seats. No comment section.' }));
    return f;
  }
  function topicChips(current) {
    return el('div', { class: 'chips' }, S.topics.map(function (t) {
      return el('a', { href: '#/t/' + t.slug, text: t.name, 'aria-current': current === t.slug ? 'page' : null });
    }));
  }
  function mineNotice() {
    return S.mine.map(function (b) {
      var msg;
      if (b.status === 'open' && !b.turn_no) msg = 'Write your opening to list this bout: ';
      else if (b.status === 'live' && b.turn_side === b.mine) msg = 'Your turn, ' + left(Date.parse(b.turn_deadline) - now()) + ' left: ';
      else return null;
      return el('div', { class: 'notice' }, msg, el('a', { href: '#/b/' + b.id, text: b.claim }));
    });
  }

  // ---------------------------------------------------------------- views
  var views = {};
  var st = function () { return S.settings; };

  views.floor = function () {
    return rpc('debatr_floor').then(function (f) {
      var s = st();
      return el('div', {},
        el('p', { class: 'eyebrow', text: 'The floor' }),
        el('h1', { text: 'The ranked debate game.' }),
        el('p', { class: 'tag', text: 'Not a forum. Not a truth machine.' }),
        mineNotice(),
        arena(),
        el('ul', { class: 'stats' },
          el('li', {}, el('p', { class: 'big', text: 'Your' }), el('p', { class: 'lab', text: 'Own time' })),
          el('li', {}, el('p', { class: 'big', text: dur(s.turn_seconds) }), el('p', { class: 'lab', text: 'A turn' })),
          el('li', {}, el('p', { class: 'big', text: s.rounds }), el('p', { class: 'lab', text: 'Rounds' })),
          el('li', {}, el('p', { class: 'big', text: S.topics.length }), el('p', { class: 'lab', text: 'Topics' }))),
        el('ol', { class: 'steps' },
          [['Post', 'Write the claim. Pick a side. Make your opening speech. The weight locks before the bout is listed.'],
           ['Answer', 'The board shows the opening, the side and the price. Answer it and the other podium is yours.'],
           ['Match', s.rounds + ' rounds. ' + durWords(s.turn_seconds) + ' a turn, so nobody waits on a page. One missed clock forfeits.'],
           ['Card', 'The room votes. 0 to 100 a side. Rank moves on the margin, times the weight.']].map(function (p, i) {
            return el('li', { class: 'card' }, el('p', { class: 'num', text: i + 1 }), el('h2', { text: p[0] }), el('p', { class: 'small', style: 'margin:0', text: p[1] }));
          })),
        el('div', { class: 'row' },
          el('a', { class: 'btn', href: '#/post', text: 'Post a take' }),
          el('a', { class: 'btn ghost', href: '#/mystery', text: 'Mystery debate' }),
          el('a', { class: 'btn ghost', href: '#/rules', text: 'House rules' })),
        el('div', { class: 'card' },
          el('p', { class: 'eyebrow', text: 'Mystery' }),
          el('h2', { style: 'font-size:28px', text: 'A side you did not choose.' }),
          el('p', { text: 'Draw a card. Defend the podium it gives you. Walk away and the rank drops ' + s.mystery_walk_penalty + '.' }),
          el('a', { class: 'btn wide', href: '#/mystery', text: 'Sit down' })),
        topicChips(),
        el('p', { class: 'small muted', text: "Each name opens today's questions. The list is the same for every seat, unless you already finished one. It turns over every 24 hours, at midnight Eastern." }),
        el('div', { class: 'section' },
          el('h2', { text: 'Open board' }),
          el('p', { class: 'small muted', text: 'A seat has made its opening. Answer it and the other podium is yours.' }),
          f.open.length ? f.open.map(boutCard) : el('div', { class: 'card' }, el('p', { style: 'margin:0', text: "No opening is waiting right now. Take a side on one of today's questions below, write your opening, and the board has its next bout." }))),
        f.live.length ? el('div', { class: 'section' }, el('h2', { text: 'In progress' }), f.live.map(boutCard)) : null,
        el('div', { class: 'section' },
          el('h2', { text: "Today's questions" }),
          el('p', { class: 'small muted', text: 'One from each of eight topics. Take a side and write the opening; the first seat to answer is your match.' }),
          f.today.map(function (q) { return questionCard(q); })));
    });
  };
  views.floor.poll = 30000;

  views.topic = function (slug) {
    return rpc('debatr_floor', { p_topic: slug }).then(function (f) {
      var t = S.topics.filter(function (z) { return z.slug === slug; })[0];
      return el('div', {},
        el('p', { class: 'eyebrow', text: t ? t.name : slug }),
        el('h1', { text: "Today's questions" }),
        el('p', { class: 'small muted', text: 'Same list for every seat on ' + f.day + '. Finish one and it leaves your page for your history. If you already sat one, a different question stands in its place. The page turns over every 24 hours, at midnight Eastern. A live match is not cleared.' }),
        topicChips(slug),
        el('div', { style: 'margin-top:16px' }, f.today.length ? f.today.map(function (q) { return questionCard(q); }) : el('p', { class: 'muted', text: 'You have sat every question in this topic. Post a take of your own.' })),
        f.open.length ? el('div', { class: 'section' }, el('h2', { text: 'Open board' }), f.open.map(boutCard)) : null,
        f.live.length ? el('div', { class: 'section' }, el('h2', { text: 'In progress' }), f.live.map(boutCard)) : null);
    });
  };

  views.bout = function (id, ctx) {
    var b, root = el('div', {}), draft = '', clockEl = null, key = '';
    function keyOf(z) {
      return JSON.stringify([z.status, z.turn_no, z.votes_total, z.my_vote, z.l.nick, z.r.nick, z.l.here, z.r.here, z.hidden, z.winner, z.l_votes,
        (z.turns || []).map(function (t) { return t.hidden ? 1 : t.deleted ? 2 : 0; })]);
    }
    function fetchBout() {
      return rpc('debatr_bout', { p_id: Number(id) }).then(function (nb) {
        S.offset = Date.parse(nb.now) - Date.now();
        var k = keyOf(nb), changed = k !== key;
        var ended = b && b.status !== nb.status && (nb.status === 'closed' || nb.status === 'voting');
        b = nb; key = k;
        if (changed) paint();
        if (ended) loadState();
      });
    }
    function act(p) { return p.then(function () { return loadState(); }).then(fetchBout); }
    function speakBox(kids, label) {
      var max = st().turn_max_chars;
      var ta = el('textarea', { id: 'speech', maxlength: max + 200, 'aria-label': 'Your speech', placeholder: 'Make the case. Rebut, explain, or press.' });
      ta.value = draft;
      var cnt = el('p', { class: 'count' });
      var upd = function () { draft = ta.value; cnt.textContent = ta.value.length + ' / ' + max; cnt.className = 'count' + (ta.value.length > max ? ' over' : ''); };
      ta.addEventListener('input', upd); upd();
      kids.push(ta, cnt, button(label, 'btn wide', function () {
        if (!ta.value.trim()) { toast('Say something.', true); return; }
        return rpc('debatr_say', { p_id: b.id, p_body: ta.value }).then(function () { draft = ''; return loadState(); }).then(fetchBout);
      }));
    }
    function panel() {
      var me = b.mine, mine = me ? b[me] : null, kids = [], pen = st().mystery_walk_penalty;
      var walk = function () { return act(rpc('debatr_leave', { p_id: b.id })).then(function () { location.hash = '#/'; }); };
      if (b.status === 'open') {
        var openK = b.l.nick ? 'r' : 'l';
        if (me && !b.turn_no) {
          kids.push(el('h3', { text: 'Make your opening.' }));
          kids.push(el('p', { text: 'You speak first for ' + mine.label + '. The bout is listed once your opening is in, and whoever answers it takes the other podium. Then it is ' + durWords(b.turn_seconds) + ' a turn.' }));
          speakBox(kids, 'Post the opening');
        } else if (me) {
          kids.push(el('h3', { text: 'Your opening is on the board.' }));
          kids.push(el('p', { class: 'small muted', text: 'Waiting for a challenger. Send this page to someone who disagrees. Check back; once they answer, you have ' + durWords(b.turn_seconds) + ' for your next turn.' }));
          kids.push(button('Copy the link', 'btn ghost', function () {
            return navigator.clipboard.writeText(location.href).then(function () { toast('Link copied.'); }, function () { toast(location.href); });
          }));
        } else if (b.turn_no) {
          kids.push(el('p', {}, 'Weight locked at post. Win ' + x(b[openK].win) + ' / loss ' + x(b[openK].loss) + ' on the open podium. ' + b.rounds + ' rounds, ' + durWords(b.turn_seconds) + ' a turn. Taking the podium starts your clock.'));
          kids.push(button('Answer as ' + b[openK].label, 'btn wide ' + (openK === 'l' ? 'left' : 'right'), function () {
            if (!needSeat()) return;
            return act(rpc('debatr_accept', { p_id: b.id }));
          }));
        } else {
          kids.push(el('p', { class: 'muted', style: 'margin:0', text: 'Waiting on the opening speech. It is listed once the opener has spoken.' }));
        }
        if (me) {
          kids.push(el('p', { class: 'small', style: 'margin:14px 0 0' }, mine.mystery
            ? sureButton('Walk away (rank \u2212' + pen + ')', 'Walk away and lose ' + pen + ' rank? Tap again', 'linkbtn', walk)
            : sureButton('Withdraw this bout', 'Withdraw it? Tap again', 'linkbtn', walk)));
        }
      } else if (b.status === 'live') {
        var turn = b[b.turn_side], round = Math.floor(b.turn_no / 2) + 1, myTurn = me === b.turn_side;
        clockEl = el('p', { class: 'clock', 'aria-label': 'Time left on this turn' });
        kids.push(el('p', { class: 'eyebrow', text: 'Round ' + round + ' of ' + b.rounds }));
        kids.push(clockEl);
        kids.push(el('p', { class: 'turnline', text: myTurn ? 'Your turn, ' + turn.label + '.' : turn.nick + ' (' + turn.label + ') to speak.' }));
        if (myTurn) speakBox(kids, 'Speak');
        else if (me) kids.push(el('p', { class: 'small muted', text: 'You can leave this page. Come back to see the answer; your clock starts when they speak.' }));
        if (me) {
          kids.push(el('p', { class: 'small', style: 'margin:14px 0 0' }, sureButton('Walk away (forfeit)', 'Forfeit this match? Tap again', 'linkbtn', function () { return act(rpc('debatr_leave', { p_id: b.id })); })));
        }
      } else if (b.status === 'voting') {
        kids.push(el('h3', { text: 'With the room.' }));
        kids.push(voteBox(b, function (nb) { b = Object.assign({}, b, nb); key = keyOf(b); paint(); }));
      } else if (b.status === 'closed') {
        kids.push(el('h3', { text: b.result === 'forfeit' ? 'Forfeit.' : (b.winner ? b[b.winner].label + ' takes it.' : 'Draw.') }));
        kids.push(el('p', { style: 'margin:0', text: footLine(b) + (b.winner && b.result !== 'forfeit' ? ' Each side scores its share of the vote, 0 to 100.' : '') }));
      } else {
        kids.push(el('p', { class: 'muted', style: 'margin:0', text: b.status === 'withdrawn' ? 'This bout was withdrawn before it started.' : 'This bout left the board before it started.' }));
      }
      return el('div', { class: 'card' + ((b.status === 'live' || (b.status === 'open' && !b.turn_no)) && me === b.turn_side ? ' yourturn' : '') }, kids);
    }
    function paint() {
      clockEl = null;
      if (b.hidden) {
        fill(root, el('p', { class: 'eyebrow', text: b.topic_name }), el('h1', { class: 'claim', text: 'Hidden pending review.' }),
          el('p', { class: 'muted', text: 'Three devices reported this bout. It stays hidden until the house looks at it.' }));
        return;
      }
      var focusWas = document.activeElement && document.activeElement.id === 'speech';
      fill(root,
        el('p', { class: 'eyebrow', text: b.topic_name + ' \u00b7 ' + statusWord(b) }),
        el('h1', { class: 'claim', text: b.claim }),
        el('p', { class: 'small muted', text: 'Left ' + tierLine(b.l) + ' \u00b7 Right ' + tierLine(b.r) + (b.house ? ' \u00b7 House question' : '') }),
        el('div', { class: 'podiums apart', style: 'margin:16px 0' }, pod(b, 'l', true), pod(b, 'r', true)),
        panel(),
        el('div', { class: 'section' }, el('h2', { text: b.status === 'voting' || b.status === 'closed' ? 'Manuscript' : 'Transcript' }), manuscript(b, true)),
        el('p', { class: 'small', style: 'margin-top:20px' }, sureButton('Report this bout', 'Report the claim itself? Tap again', 'linkbtn', function () {
          return token().then(function () { return rpc('debatr_report', { p_type: 'bout', p_id: b.id }); }).then(function () { toast('Reported.'); });
        })));
      if (focusWas) { var ta = document.getElementById('speech'); if (ta) ta.focus(); }
      tick();
    }
    function tick() {
      if (!clockEl || !b.turn_deadline) return;
      var ms = Date.parse(b.turn_deadline) - now();
      clockEl.textContent = left(ms);
      clockEl.className = 'clock' + (ms < 3600000 ? ' low' : '');
      if (ms <= -1500 && !tick.asked) { tick.asked = true; fetchBout().then(function () { tick.asked = false; }, function () { tick.asked = false; }); }
    }
    ctx.every(500, tick);
    ctx.poll(function () {
      if (b.status === 'closed' || b.status === 'withdrawn' || b.status === 'expired') return;
      return fetchBout();
    }, function () { return b && b.status === 'live' && b.mine ? 6000 : 12000; });
    return fetchBout().then(function () { return root; });
  };

  views.post = function () {
    var s = st(), w = s.weights, order = ['favorite', 'lean_favorite', 'tossup', 'lean_dog', 'dog'];
    var topic = el('select', { id: 'p-topic' }, S.topics.map(function (t) { return el('option', { value: t.slug, text: t.name }); }));
    var claim = el('textarea', { id: 'p-claim', style: 'min-height:90px', placeholder: 'A plain sentence someone can disagree with.' });
    var cnt = el('p', { class: 'count' });
    var upd = function () { cnt.textContent = claim.value.length + ' / ' + s.claim_max_chars; cnt.className = 'count' + (claim.value.length > s.claim_max_chars ? ' over' : ''); };
    claim.addEventListener('input', upd); upd();
    var opening = el('textarea', { id: 'p-opening', placeholder: 'Your first speech. This is what a challenger reads and answers.' });
    var ocnt = el('p', { class: 'count' });
    var oupd = function () { ocnt.textContent = opening.value.length + ' / ' + s.turn_max_chars; ocnt.className = 'count' + (opening.value.length > s.turn_max_chars ? ' over' : ''); };
    opening.addEventListener('input', oupd); oupd();
    var mine = el('input', { type: 'text', id: 'p-mine', maxlength: s.label_max_chars, placeholder: 'Subtitles' });
    var other = el('input', { type: 'text', id: 'p-other', maxlength: s.label_max_chars, placeholder: 'Dub' });
    function radio(name, value, title, sub, checked) {
      return el('label', { class: 'choice', style: 'margin:0;font-weight:400' }, el('input', { type: 'radio', name: name, value: value, checked: checked }), el('span', {}, el('b', { text: title }), sub ? el('small', { text: sub }) : null));
    }
    var form = el('form', { novalidate: true },
      el('label', { for: 'p-topic', text: 'Topic' }), topic,
      el('label', { for: 'p-claim', text: 'The claim' }), claim, cnt,
      el('label', { for: 'p-mine' }, 'Your side, in a word or two'), mine,
      el('label', { for: 'p-other' }, 'The other side'), other,
      el('label', {}, 'Your podium'),
      el('div', { class: 'choices two', role: 'radiogroup', 'aria-label': 'Your podium' }, radio('side', 'l', 'Left', 'Crimson', true), radio('side', 'r', 'Right', 'Navy')),
      el('label', {}, 'The weight of your side ', el('span', { class: 'hint', text: 'How hard is it to win this side in front of a room? It locks when you post.' })),
      el('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Weight' }, order.map(function (k) {
        return radio('tier', k, w[k].label, 'Win ' + x(w[k].win) + ' \u00b7 loss ' + x(w[k].loss), k === 'tossup');
      })),
      el('label', { for: 'p-opening' }, 'Your opening speech ', el('span', { class: 'hint', text: 'You speak first. The bout is listed with it.' })), opening, ocnt,
      el('div', { style: 'margin-top:8px' }));
    var go = el('button', { type: 'submit', class: 'btn wide', text: 'List the bout' });
    form.lastChild.appendChild(go);
    form.addEventListener('submit', run(go, function () {
      if (!needSeat()) return;
      var fd = new FormData(form);
      return rpc('debatr_post', { p_topic: topic.value, p_claim: claim.value, p_my_label: mine.value, p_other_label: other.value, p_side: fd.get('side'), p_tier: fd.get('tier'), p_opening: opening.value })
        .then(function (b) { return loadState().then(function () { location.hash = '#/b/' + b.id; }); });
    }));
    return Promise.resolve(el('div', {},
      el('p', { class: 'eyebrow', text: 'Post' }),
      el('h1', { text: 'Put a side on the board.' }),
      el('p', { text: 'Any public claim. Politics, film, history, a method, a book, a conspiracy. Your opening speech goes up with it. A challenger sees your opening, your side and the price before they answer.' }),
      form));
  };

  views.mystery = function () {
    var s = st(), held = S.mine.filter(function (b) { return b.mine && b[b.mine].mystery; })[0];
    return Promise.resolve(el('div', {},
      el('p', { class: 'eyebrow', text: 'Mystery debate' }),
      el('h1', { text: 'You do not pick the side.' }),
      el('p', { text: 'A random claim. A podium assigned to you. If an opening is waiting on the board, the card puts you across from it and your clock starts. Otherwise you open. Walk away and the rank drops ' + s.mystery_walk_penalty + '. One card at a time.' }),
      held
        ? el('div', {}, el('div', { class: 'notice', text: 'You are holding a card.' }), boutCard(held))
        : button('Draw a card', 'btn wide', function () {
            if (!needSeat()) return;
            return rpc('debatr_mystery').then(function (b) { return loadState().then(function () { location.hash = '#/b/' + b.id; }); });
          })));
  };

  views.vote = function (arg, ctx) {
    var root = el('div', {});
    function load() {
      return rpc('debatr_vote_queue').then(function (q) {
        var s = st();
        fill(root,
          el('p', { class: 'eyebrow', text: 'The room' }),
          el('h1', { text: 'Vote' }),
          el('p', { text: 'Read the manuscript, then pick the side that argued it better. One vote a bout from this device, and not on a bout you sat. A bout closes at ' + s.votes_to_close + ' votes, or after ' + s.vote_window_hours + ' hours with whoever leads. The split stays sealed until you vote.' }),
          q.bouts.length ? q.bouts.map(function (b) {
            var art = el('article', { class: 'card' });
            function draw(z) {
              fill(art, 
                el('div', { class: 'cardhead' }, el('p', { class: 'eyebrow', text: 'Card \u00b7 ' + z.topic_name }), el('a', { class: 'price', href: '#/b/' + z.id, text: 'Open the bout' })),
                el('h2', { text: z.claim }),
                el('div', { class: 'podiums', style: 'margin-bottom:16px' }, pod(z, 'l'), pod(z, 'r')),
                el('p', { class: 'rlab eyebrow', style: 'color:var(--soft)', text: 'Manuscript' }),
                manuscript(z, false),
                voteBox(z, function (nb) { draw(Object.assign({}, z, nb)); }));
            }
            draw(b);
            return art;
          }) : el('div', { class: 'card' }, el('p', { style: 'margin:0', text: 'Nothing is waiting on your vote. A bout lands here when its last speech is in.' })),
          q.voted.length ? el('div', { class: 'section' }, el('h2', { text: 'Your vote is in' }), q.voted.map(boutCard)) : null);
      });
    }
    return load().then(function () { return root; });
  };

  views.cards = function () {
    return rpc('debatr_cards').then(function (c) {
      return el('div', {},
        el('p', { class: 'eyebrow', text: 'Your cards' }),
        el('h1', { text: 'Completed' }),
        el('p', { text: "Only the debates you finished. The room's count, the score a side, and the full manuscript of each round." }),
        S.me ? (c.mine.length ? c.mine.map(boutCard) : el('div', { class: 'card' }, el('p', { style: 'margin:0', text: 'No finished bouts yet. Your first card prints here.' })))
             : el('div', { class: 'card' }, el('p', { text: 'Sit down to keep a record.' }), el('a', { class: 'btn', href: '#/seat', text: 'Sit down' })),
        el('div', { class: 'section' }, el('h2', { text: 'Latest cards' }),
          c.latest.length ? c.latest.map(boutCard) : el('p', { class: 'muted', text: 'No bout has closed yet.' })));
    });
  };

  views.rank = function () {
    var mode = 'debaters', when = 'week';
    return rpc('debatr_rank').then(function (r) {
      var root = el('div', {}), s = st();
      function seg(opts, cur, set) {
        return el('div', { class: 'seg', role: 'group' }, opts.map(function (o) {
          return el('button', { type: 'button', 'aria-pressed': cur === o[0] ? 'true' : 'false', text: o[1], onclick: function () { set(o[0]); paint(); } });
        }));
      }
      function nameLink(n) { return el('a', { class: 'name', href: '#/s/' + encodeURIComponent(n), text: n }); }
      function list() {
        if (mode === 'hot') {
          return r.hot.length ? r.hot.map(function (b) { return el('div', {}, el('p', { class: 'small muted', style: 'margin:0 0 6px', text: b.week_votes + (b.week_votes === 1 ? ' vote' : ' votes') + ' this week' }), boutCard(b)); })
            : el('p', { class: 'muted', text: 'No votes yet this week.' });
        }
        var rows = mode === 'debaters' ? (when === 'week' ? r.debaters_week : r.debaters_all) : (when === 'week' ? r.crowd_week : r.crowd_all);
        if (!rows.length) return el('p', { class: 'muted', text: mode === 'debaters' ? (when === 'week' ? 'No ranked bout has closed this week.' : 'A seat prints here after its first finished bout.') : 'Vote for the side that wins and you print here. You need a seat to be listed.' });
        return el('ol', { class: 'board' }, rows.map(function (z, i) {
          var sub, val;
          if (mode === 'crowd') { sub = 'correct votes'; val = z.points; }
          else if (when === 'week') { sub = z.wins + '\u2013' + z.losses + ' this week \u00b7 rank ' + z.rank; val = signed(z.net); }
          else { sub = z.wins + '\u2013' + z.losses + (z.draws ? '\u2013' + z.draws : '') + (z.forfeits ? ' \u00b7 ' + z.forfeits + ' forfeit' + (z.forfeits > 1 ? 's' : '') : '') + (z.win_rate != null ? ' \u00b7 ' + z.win_rate + '% wins' : ''); val = z.rank; }
          return el('li', {}, el('span', { class: 'pos', text: i + 1 }), el('div', {}, nameLink(z.nick), el('p', { class: 'sub', text: sub })), el('span', { class: 'val', text: val }));
        }));
      }
      function paint() {
        fill(root,
          el('p', { class: 'eyebrow', text: 'The book' }),
          el('h1', { text: 'Rank' }),
          el('p', { text: "Rank moves on the room's margin, times the weight locked at post. Everyone starts at " + s.start_rank + '. The week turns over Monday at midnight Eastern. Win rate prints after ' + s.win_rate_min_bouts + ' bouts.' }),
          seg([['debaters', 'Debaters'], ['crowd', 'Crowd'], ['hot', 'Hot bouts']], mode, function (v) { mode = v; }),
          mode !== 'hot' ? seg([['week', 'This week'], ['all', 'All time']], when, function (v) { when = v; }) : null,
          list());
      }
      paint();
      return root;
    });
  };

  function seatBody(d) {
    var z = d.seat, total = z.bouts;
    return [
      el('p', { class: 'rankbig', text: z.rank }),
      el('p', { class: 'muted', text: 'Rank' + (total ? '' : ' \u00b7 no finished bout yet') }),
      el('div', { class: 'kv' },
        el('div', {}, el('div', { class: 'big', text: z.wins + '\u2013' + z.losses + (z.draws ? '\u2013' + z.draws : '') }), el('div', { class: 'lab', text: 'Record' })),
        el('div', {}, el('div', { class: 'big', text: z.win_rate != null ? z.win_rate + '%' : '\u2014' }), el('div', { class: 'lab', text: 'Win rate' })),
        el('div', {}, el('div', { class: 'big', text: z.crowd }), el('div', { class: 'lab', text: 'Crowd' }))),
      z.forfeits ? el('p', { class: 'small muted', text: z.forfeits + ' missed clock' + (z.forfeits > 1 ? 's' : '') + '.' }) : null,
      d.up.length ? el('div', { class: 'section' }, el('h2', { text: 'Up now' }), d.up.map(boutCard)) : null,
      el('div', { class: 'section' }, el('h2', { text: 'Past cards' }), d.cards.length ? d.cards.map(boutCard) : el('p', { class: 'muted', text: 'No cards yet.' }))];
  }
  views.seat = function () {
    if (S.me) {
      return rpc('debatr_seat', { p_nick: S.me.nick }).then(function (d) {
        return el('div', {}, el('p', { class: 'eyebrow', text: 'Your seat' }), el('h1', { text: d.seat.nick }),
          seatBody(d),
          el('p', { class: 'small muted', style: 'margin-top:24px', text: 'This seat lives in this browser. Clear the browser\u2019s data, or switch phone or browser, and the seat is gone for good. There is no password and no way to recover it.' }));
      });
    }
    var s = st();
    var nick = el('input', { type: 'text', id: 'nick', maxlength: s.nick_max, autocomplete: 'nickname', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Nickname' });
    var go = el('button', { type: 'submit', class: 'btn wide', text: 'Take the seat' });
    var form = el('form', { novalidate: true }, el('label', { for: 'nick' }, 'Nickname ', el('span', { class: 'hint', text: s.nick_min + ' to ' + s.nick_max + ' characters' })), nick, el('div', { style: 'margin-top:14px' }, go));
    form.addEventListener('submit', run(go, function () {
      return token().then(function () { return rpc('debatr_sit', { p_nick: nick.value }); }).then(loadState).then(function () {
        toast('Seated. You start at ' + s.start_rank + '.');
        var back = S.after; S.after = null;
        if (back && back !== '#/seat') location.hash = back; else route();
      });
    }));
    return Promise.resolve(el('div', {},
      el('p', { class: 'eyebrow', text: 'Your seat' }),
      el('h1', { text: 'Sit down.' }),
      el('p', { text: 'A nickname is all it takes. No email, no password. You need a seat to post, accept or draw a card. Voting works without one, but only a seat prints on the Crowd board.' }),
      form,
      el('div', { class: 'notice warn', style: 'margin-top:18px' }, 'Your seat is tied to this browser. Clear the browser\u2019s data, or switch phone or browser, and the seat is gone for good. It cannot be recovered.')));
  };
  views.seatOf = function (nick) {
    return rpc('debatr_seat', { p_nick: decodeURIComponent(nick) }).then(function (d) {
      return el('div', {}, el('p', { class: 'eyebrow', text: d.is_me ? 'Your seat' : 'Seat' }), el('h1', { text: d.seat.nick }), seatBody(d));
    });
  };

  views.rules = function () {
    var s = st(), w = s.weights, mins = Math.round(s.turn_seconds / 60);
    function row(t, d) { return el('div', {}, el('dt', { text: t }), el('dd', { text: d })); }
    return Promise.resolve(el('div', {},
      el('p', { class: 'eyebrow', text: 'House rules' }),
      el('h1', { text: 'The card stops at the rules.' }),
      el('p', { text: 'The floor is open. Politics, film, history, a cooking method, a conspiracy: all of it can be posted. The card still does not decide who is right. It records who the room thought argued it better. A slur, a threat, a personal attack, racial ranking, sexual content about a minor and a crime recipe do not get a podium.' }),
      el('dl', { class: 'rules' },
        row('Daily page', "Each topic opens the same questions for every seat that day. Finish one and it leaves your page for your cards. If you already sat a question that comes up again, a different one takes its place. Midnight Eastern refreshes the pages. A live match stays."),
        row('Match', s.rounds + ' rounds, back and forth. Whoever posts makes the opening speech, and the bout is listed with it. Answering takes the other podium and starts the clock: ' + durWords(s.turn_seconds) + ' a turn, ' + s.turn_max_chars + ' characters. Nobody has to be online at the same time. One missed clock forfeits.'),
        row('The room', 'There is no referee. When the last speech is in, the bout goes to the Vote tab. One vote a bout from each device. The two seats cannot vote on their own bout. The split stays sealed until you vote.'),
        row('Closing', 'A bout closes at ' + s.votes_to_close + ' votes. If it sits ' + s.vote_window_hours + ' hours short of that, it closes with whoever leads. Even at the bell is a draw, and a draw moves nothing.'),
        row('Card', 'Each side scores its share of the vote, 0 to 100. The card keeps both scores, every round, and the final count.'),
        row('Rank', 'Everyone starts at ' + s.start_rank + '. The winner gains the vote margin, times ' + s.rank_k + ', times the win weight of their side. The loser drops the margin, times ' + s.rank_k + ', times the loss weight of theirs. A forfeit counts as ' + s.votes_to_close + '\u20130.'),
        row('Weight', 'Set at post, then locked. The other podium gets the mirror. Daily questions and Mystery cards bring their price with them.'),
        row('Dog payout', 'Winning the harder side pays more. A worse argument on that side still loses. It loses for less.'),
        row('Mystery', 'A claim and an assigned side. If an opening is waiting on the board, the card seats you across from it. Walk away before the match and the rank drops ' + s.mystery_walk_penalty + '. One card at a time.'),
        row('Crowd', 'Vote for the side that wins and you score ' + s.crowd_points + '. A forfeit pays no Crowd points. The Crowd board lists seats only.'),
        row('Boards', 'Debaters and Crowd each have a weekly board and an all-time board. The week turns over Monday at midnight Eastern. Win rate prints after ' + s.win_rate_min_bouts + ' bouts.'),
        row('Seats', 'A nickname, tied to the browser you sat down in. No email, no password, no recovery. A seat holds up to ' + s.max_open_bouts + ' bouts that have not reached the vote.'),
        row('Reports', 'Every speech and every claim has a Report button. ' + s.reports_to_hide + ' reports from different devices hide it until the house reviews it. The house can restore it, remove it, void a bout, or remove a seat.')),
      el('h2', { text: 'How the weight marks your side' }),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Side' }), el('th', { class: 'numcol', text: 'Win' }), el('th', { class: 'numcol', text: 'Loss' }))),
        el('tbody', {}, ['favorite', 'lean_favorite', 'tossup', 'lean_dog', 'dog'].map(function (k) {
          return el('tr', {}, el('td', { text: w[k].label }), el('td', { class: 'numcol', text: x(w[k].win) }), el('td', { class: 'numcol', text: x(w[k].loss) }));
        }))),
      el('h2', { text: 'Not in this version' }),
      el('ul', {},
        el('li', { text: 'No house bots. Every podium is a person.' }),
        el('li', { text: 'No comment box, no links, no images.' }),
        el('li', { text: 'No civility score and no voter rank beyond the Crowd count.' }),
        el('li', { text: 'No rank window: any seat can sit across from any seat.' })),
      el('p', { class: 'small muted', style: 'margin-top:24px' }, 'The slur filter starts from the LDNOOBW word list (CC BY 4.0). ', el('a', { href: '#/admin', text: 'House door' }), '.')));
  };

  views.admin = function () {
    var root = el('div', {}), pass = '';
    function doIt(action, id, nick) {
      return rpc('debatr_admin_do', { p_pass: pass, p_action: action, p_id: id == null ? null : id, p_nick: nick || null }).then(function (r) {
        if (r.error) throw new Error(r.error);
        toast('Done.'); return open();
      });
    }
    function open() {
      return rpc('debatr_admin_queue', { p_pass: pass }).then(function (q) {
        if (q.error) { pass = ''; throw new Error(q.error); }
        var nick = el('input', { type: 'text', id: 'a-nick', placeholder: 'Nickname', autocapitalize: 'off' });
        var bid = el('input', { type: 'text', id: 'a-bout', inputmode: 'numeric', placeholder: 'Bout number' });
        fill(root,
          el('p', { class: 'eyebrow', text: 'House' }), el('h1', { text: 'Review' }),
          el('p', { class: 'muted', text: q.seats + ' seats \u00b7 ' + q.bouts_total + ' bouts on the books.' }),
          el('h2', { text: 'Hidden speeches' }),
          q.turns.length ? q.turns.map(function (t) {
            return el('div', { class: 'card' },
              el('p', { class: 'small muted', text: 'Bout ' + t.bout_id + ' \u00b7 ' + (t.nick || 'seat') + ' \u00b7 ' + t.reports + ' reports' }),
              el('p', { class: 'small', text: t.claim }), el('p', { text: t.body, style: 'white-space:pre-wrap' }),
              el('div', { class: 'row', style: 'margin:0' },
                button('Restore', 'btn ghost', function () { return doIt('restore_turn', t.id); }),
                sureButton('Remove', 'Remove it for good? Tap again', 'btn', function () { return doIt('delete_turn', t.id); }),
                el('a', { class: 'btn ghost', href: '#/b/' + t.bout_id, text: 'Open bout' })));
          }) : el('p', { class: 'muted', text: 'Nothing hidden.' }),
          el('h2', { style: 'margin-top:24px', text: 'Hidden bouts' }),
          q.bouts.length ? q.bouts.map(function (b) {
            return el('div', { class: 'card' },
              el('p', { class: 'small muted', text: 'Bout ' + b.id + ' \u00b7 ' + b.status + ' \u00b7 posted by ' + (b.nick || 'seat') + ' \u00b7 ' + b.reports + ' reports' }),
              el('p', { text: b.claim }),
              el('div', { class: 'row', style: 'margin:0' },
                button('Restore', 'btn ghost', function () { return doIt('restore_bout', b.id); }),
                sureButton('Void', 'Void it and take back its result? Tap again', 'btn', function () { return doIt('void_bout', b.id); })));
          }) : el('p', { class: 'muted', text: 'Nothing hidden.' }),
          el('h2', { style: 'margin-top:24px', text: 'Void a bout' }),
          el('p', { class: 'small muted', text: 'Takes the bout off the books. If it had closed, the rank and the record it moved are put back.' }),
          bid, el('div', { style: 'margin:10px 0 0' }, sureButton('Void this bout', 'Void it? Tap again', 'btn', function () {
            var n = parseInt(bid.value, 10); if (!n) throw new Error('Enter the bout number from its address.');
            return doIt('void_bout', n);
          })),
          el('h2', { style: 'margin-top:24px', text: 'Remove a seat' }),
          el('p', { class: 'small muted', text: 'The seat can no longer play and leaves the boards. Its open bouts are voided; a live match is forfeited.' }),
          nick, el('div', { style: 'margin:10px 0 0' }, sureButton('Remove this seat', 'Remove the seat for good? Tap again', 'btn', function () {
            if (!nick.value.trim()) throw new Error('Enter a nickname.');
            return doIt('remove_seat', null, nick.value);
          })));
      });
    }
    var pw = el('input', { type: 'password', id: 'a-pass', autocomplete: 'off', 'aria-label': 'House passphrase' });
    var go = el('button', { type: 'submit', class: 'btn wide', text: 'Open' });
    var form = el('form', { novalidate: true }, el('label', { for: 'a-pass', text: 'House passphrase' }), pw, el('div', { style: 'margin-top:14px' }, go));
    form.addEventListener('submit', run(go, function () { pass = pw.value; return open(); }));
    fill(root, el('p', { class: 'eyebrow', text: 'House' }), el('h1', { text: 'House door' }),
      el('p', { class: 'muted', text: 'For the person who runs this floor. The passphrase is set in the database, never in this page, and is not kept after you leave this screen.' }), form);
    return Promise.resolve(root);
  };

  // ---------------------------------------------------------------- router
  var gen = 0, timers = [];
  function clearTimers() { timers.forEach(function (t) { clearInterval(t); clearTimeout(t); }); timers = []; }
  function parse() {
    var h = (location.hash || '#/').replace(/^#\/?/, ''), p = h.split('/');
    if (!p[0]) return ['floor'];
    if (p[0] === 't' && p[1]) return ['topic', p[1]];
    if (p[0] === 'b' && /^\d+$/.test(p[1] || '')) return ['bout', p[1]];
    if (p[0] === 's' && p[1]) return ['seatOf', p[1]];
    if (views[p[0]] && p[0] !== 'topic' && p[0] !== 'bout' && p[0] !== 'seatOf' && p[0] !== 'floor') return [p[0]];
    return ['floor'];
  }
  function route() {
    var my = ++gen, r = parse(), name = r[0];
    clearTimers();
    var navKey = { topic: 'floor', bout: 'floor', post: 'floor', seatOf: 'rank', admin: 'rules' }[name] || name;
    Array.prototype.forEach.call(document.querySelectorAll('#nav a'), function (a) {
      if (a.getAttribute('data-nav') === navKey) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var ctx = {
      every: function (ms, fn) { timers.push(setInterval(function () { if (my === gen) fn(); }, ms)); },
      poll: function (fn, msFn) {
        (function loop() {
          timers.push(setTimeout(function () {
            if (my !== gen) return;
            if (document.hidden) return loop();
            Promise.resolve().then(fn).catch(function () {}).then(function () { if (my === gen) loop(); });
          }, msFn()));
        })();
      }
    };
    var ready = loadState();   // every page opens on fresh state: your seat, your turns, the vote count
    ready.then(function () { return views[name](r[1], ctx); }).then(function (node) {
      if (my !== gen) return;
      main.replaceChildren(node);
      window.scrollTo(0, 0);
      if (views[name].poll) {
        ctx.poll(function () {
          return loadState().then(function () { return views[name](r[1], ctx); }).then(function (n2) {
            if (my !== gen) return;
            var y = window.scrollY; main.replaceChildren(n2); window.scrollTo(0, y);
          });
        }, function () { return views[name].poll; });
      }
    }).catch(function (e) {
      if (my !== gen) return;
      main.replaceChildren(el('p', { class: 'eyebrow', text: 'The floor' }), el('h1', { text: 'That page did not open.' }),
        el('p', { class: 'muted', text: e.message || String(e) }), el('a', { class: 'btn', href: '#/', text: 'Back to the floor' }));
    });
  }

  if (!sb) {
    main.replaceChildren(el('p', { class: 'eyebrow', text: 'The floor' }), el('h1', { text: 'The floor is not open yet.' }),
      el('p', { class: 'muted', text: 'This page has not been connected to its database. The two public values go in config.js.' }));
    return;
  }
  window.addEventListener('hashchange', route);
  sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') { S.me = null; } });
  setInterval(function () { if (!document.hidden && S.settings) loadState().catch(function () {}); }, 45000);
  route();
})();
