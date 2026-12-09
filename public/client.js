'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
  const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const isRed = (s) => s === 'H' || s === 'D';
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  const roman = (n) => ROMAN[n] || String(n);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let ws = null;
  let session = JSON.parse(localStorage.getItem('joker_session') || 'null'); // {code, id}
  let lobby = null;
  let state = null;
  let deadline = 0;
  let modal = null; // 'scores' | 'joker' | null
  let jokerCard = null;
  let wasMyTurn = false;
  let reconnectTimer = null;
  let wakeLock = null;
  let lastDealIndex = -1;

  // ---------- connection ----------
  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen = () => { if (session) send({ type: 'rejoin', code: session.code, id: session.id }); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => { clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connect, 1500); };
  }
  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
    else toast('Connecting…');
  }

  function onMessage(m) {
    switch (m.type) {
      case 'joined':
        session = { code: m.code, id: m.id };
        localStorage.setItem('joker_session', JSON.stringify(session));
        history.replaceState(null, '', '?room=' + m.code);
        break;
      case 'lobby':
        lobby = m;
        if (!state && !lobby.started) show('lobby');
        renderLobby();
        break;
      case 'state':
        state = m;
        deadline = m.msLeft != null ? Date.now() + m.msLeft : 0;
        show('game');
        keepAwake();
        if (modal === 'joker' && state.phase !== 'play') modal = null;
        renderGame();
        break;
      case 'error':
        if (/Room no longer exists|Seat not found/.test(m.msg)) { clearSession(); show('home'); }
        toast(m.msg);
        break;
      case 'kicked':
        clearSession(); toast('You were removed from the table'); show('home');
        break;
    }
  }

  function clearSession() {
    session = null; lobby = null; state = null; modal = null;
    localStorage.removeItem('joker_session');
    history.replaceState(null, '', location.pathname);
  }

  function toast(text) {
    const t = $('toast');
    t.textContent = text; t.classList.remove('hidden');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add('hidden'), 3000);
  }

  function show(screen) {
    for (const s of ['home', 'lobby', 'game']) $(s).classList.toggle('hidden', s !== screen);
  }

  // Keep the phone awake while playing at a table.
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* not supported / denied */ }
  }
  document.addEventListener('visibilitychange', () => { if (state) keepAwake(); });

  // ---------- home ----------
  $('name').value = localStorage.getItem('joker_name') || '';
  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam) $('code').value = roomParam.toUpperCase();

  function needName() {
    const n = $('name').value.trim();
    if (!n) { toast('Enter your name first'); $('name').focus(); return null; }
    localStorage.setItem('joker_name', n);
    return n;
  }
  $('btn-create').onclick = () => { const n = needName(); if (n) send({ type: 'create', name: n }); };
  $('btn-join').onclick = () => {
    const n = needName(); if (!n) return;
    const code = $('code').value.trim();
    if (code.length !== 4) return toast('Enter the 4-letter table code');
    send({ type: 'join', code, name: n });
  };
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });

  // ---------- lobby ----------
  $('btn-copy').onclick = async () => {
    const link = $('share').value;
    if (navigator.share) { try { await navigator.share({ title: 'Joker', text: 'Join my Joker table', url: link }); return; } catch { /* cancelled */ } }
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { $('share').select(); document.execCommand('copy'); toast('Link copied'); }
  };
  $('btn-bot').onclick = () => send({ type: 'addBot' });
  $('btn-start').onclick = () => send({ type: 'start' });
  $('btn-leave-lobby').onclick = leave;
  $('btn-exit').onclick = () => { if (confirm('Leave this game?')) leave(); };
  function leave() {
    clearSession();
    if (ws) { ws.onclose = null; ws.close(); }
    show('home');
    connect();
  }

  function renderLobby() {
    if (!lobby) return;
    $('lobby-code').textContent = lobby.code;
    $('share').value = `${location.origin}/?room=${lobby.code}`;
    $('btn-copy').textContent = navigator.share ? 'Share' : 'Copy link';
    const isHost = lobby.host === lobby.you;
    const ul = $('seats');
    ul.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const p = lobby.players[i];
      const li = document.createElement('li');
      if (!p) { li.className = 'empty'; li.innerHTML = `<span class="rn">${roman(i + 1)}</span><span class="nm">Awaiting a player</span>`; }
      else {
        li.innerHTML = `<span class="rn">${roman(i + 1)}</span><span class="nm">${esc(p.name)}</span>` +
          (p.bot ? '<span class="tag">bot</span>' : '') +
          (p.seat === lobby.hostSeat ? '<span class="tag">host</span>' : '') +
          (p.seat === lobby.mySeat ? '<span class="tag you">you</span>' : '');
        if (isHost && p.seat !== lobby.hostSeat) {
          const b = document.createElement('button');
          b.className = 'link'; b.textContent = 'remove';
          b.onclick = () => send({ type: 'kick', seat: p.seat });
          li.appendChild(b);
        }
      }
      ul.appendChild(li);
    }
    $('host-actions').classList.toggle('hidden', !isHost);
    $('btn-bot').disabled = lobby.players.length >= 4;
    $('btn-start').disabled = lobby.players.length !== 4;
    $('lobby-hint').textContent = isHost
      ? (lobby.players.length < 4 ? 'Four players are needed. Add bots to fill empty seats.' : 'Everyone is seated.')
      : 'Waiting for the host to deal…';
  }

  // ---------- cards ----------
  function cardEl(c, cls = '') {
    const d = document.createElement('div');
    if (c.joker) {
      d.className = 'card joker ' + cls;
      d.innerHTML = '<div class="corner">★</div><div class="pip">★</div><div class="jt">JOKER</div>';
    } else {
      d.className = `card ${isRed(c.suit) ? 'red' : ''} ${cls}`;
      d.innerHTML = `<div class="corner">${RANK[c.rank] || c.rank}<span>${SYM[c.suit]}</span></div><div class="pip">${SYM[c.suit]}</div>`;
    }
    d.dataset.id = c.id;
    return d;
  }

  const rel = (seat) => (seat - state.seat + 4) % 4;

  // bid is the big number; "took" is small. Colour hints how the deal is going.
  function scoreHTML(seat) {
    const s = state;
    const bid = s.bids[seat];
    if (bid === null) return `<div class="score none"><span class="bid">–</span></div>`;
    if (s.phase === 'bid') return `<div class="score"><span class="bid">${bid}</span></div>`;
    const took = s.tricksWon[seat];
    const cls = took === bid ? 'ok' : took > bid ? 'over' : 'pend';
    return `<div class="score ${cls}"><span class="bid">${bid}</span><span class="took">took ${took}</span></div>`;
  }

  function renderGame() {
    const s = state;
    const myTurn = s.current === s.seat && ['trump', 'bid', 'play'].includes(s.phase);
    if (myTurn && !wasMyTurn && navigator.vibrate) navigator.vibrate(60);
    wasMyTurn = myTurn;

    // top bar
    $('i-deal').innerHTML = `Deal <b>${s.dealIndex + 1}</b> / ${s.totalDeals}`;
    $('i-sub').textContent = `Pulka ${roman(s.pulka)} · ${s.cards} card${s.cards > 1 ? 's' : ''}`;
    renderTrumpBox();

    // opponents: cards on top, name underneath, big bid
    for (let r = 1; r < 4; r++) {
      const seat = (s.seat + r) % 4;
      const active = s.current === seat && ['trump', 'bid', 'play'].includes(s.phase);
      const box = document.createElement('div');
      box.className = 'pbox' + (active ? ' active' : '');
      let backs = '';
      for (let i = 0; i < s.handCounts[seat]; i++) backs += '<div class="back"></div>';
      box.innerHTML = `<div class="backs">${backs}</div>` +
        `<div class="nm">${esc(s.names[seat])}${s.dealer === seat ? '<span class="dealer" title="Dealer">D</span>' : ''}</div>` +
        scoreHTML(seat);
      const el = $('p' + r); el.innerHTML = ''; el.appendChild(box);
    }

    // me, underneath my cards
    const me = $('mebar');
    me.className = 'mebar' + (myTurn ? ' active' : '');
    me.innerHTML = `<div class="nm">${esc(s.names[s.seat])}${s.dealer === s.seat ? '<span class="dealer" title="Dealer">D</span>' : ''}</div>` +
      scoreHTML(s.seat) + `<div class="tot">${s.totals[s.seat]} pts</div>`;

    // trick area
    const trick = $('trick');
    trick.innerHTML = '';
    for (const e of s.trick) {
      const slot = document.createElement('div');
      slot.className = `slot pos${rel(e.seat)}` + (s.trickWinner === e.seat ? ' win' : '');
      slot.appendChild(cardEl(e.card));
      if (e.card.joker) {
        const t = document.createElement('div');
        t.className = 'tag';
        t.textContent = (e.mode === 'high' ? 'HIGH' : 'LOW') + (e.suit ? ' ' + SYM[e.suit] : '');
        slot.appendChild(t);
      }
      trick.appendChild(slot);
    }

    // status + actions
    const status = $('status'), actions = $('actions');
    actions.innerHTML = '';
    status.classList.toggle('mine', myTurn);
    const nm = (seat) => esc(s.names[seat]);
    if (s.phase === 'trump') {
      if (myTurn) {
        status.textContent = 'Pick the trump suit';
        for (const su of ['S', 'H', 'D', 'C']) actions.appendChild(btn(SYM[su], () => send({ type: 'trump', suit: su }), 'suitbtn ' + (isRed(su) ? 'red' : ''), SUIT_NAME[su]));
        actions.appendChild(btn('No trump', () => send({ type: 'trump', suit: 'none' }), 'wide'));
      } else status.innerHTML = `${nm(s.current)} is picking trump…`;
    } else if (s.phase === 'bid') {
      if (myTurn) {
        status.textContent = 'How many tricks will you take?';
        for (let n = 0; n <= s.cards; n++) {
          const b = btn(String(n), () => send({ type: 'bid', n }));
          if (n === s.forbiddenBid) b.disabled = true;
          actions.appendChild(b);
        }
        if (s.forbiddenBid !== null) {
          const note = document.createElement('div');
          note.className = 'note';
          note.textContent = `You're the dealer — you can't bid ${s.forbiddenBid}`;
          actions.appendChild(note);
        }
      } else status.innerHTML = `${nm(s.current)} is bidding…`;
    } else if (s.phase === 'play') {
      if (myTurn) {
        status.innerHTML = 'Your turn' + (s.trick.length && s.leadSuit ? ` <small>· follow ${SYM[s.leadSuit]}</small>` : ' <small>· you lead</small>');
      } else status.innerHTML = `${nm(s.current)}'s turn`;
    } else if (s.phase === 'trickDone') {
      status.innerHTML = `${nm(s.trickWinner)} takes the trick`;
    } else if (s.phase === 'dealEnd' || s.phase === 'gameEnd') {
      status.textContent = s.phase === 'gameEnd' ? 'Game over' : 'Deal finished';
    }

    if (myTurn) status.innerHTML = '<span class="pulse"></span>' + status.innerHTML;

    // hand
    const hand = $('hand');
    const fresh = s.dealIndex !== lastDealIndex;
    lastDealIndex = s.dealIndex;
    hand.className = 'hand' + (fresh ? ' deal-in' : '');
    hand.innerHTML = '';
    const playing = s.phase === 'play' && myTurn;
    s.hand.forEach((c, idx) => {
      const legal = playing && s.legal.includes(c.id);
      const el = cardEl(c, playing ? (legal ? 'legal' : 'dim') : '');
      el.style.setProperty('--i', idx);
      if (legal) el.onclick = () => tapCard(c);
      hand.appendChild(el);
    });
    fitHand();
    renderModal();
  }

  // Overlap the hand just enough that every card fits across the screen.
  function fitHand() {
    const hand = $('hand');
    const cards = hand.children.length;
    if (cards < 2) { hand.style.setProperty('--ov', '0px'); return; }
    const cw = hand.firstChild.getBoundingClientRect().width;
    const avail = hand.clientWidth - 8;
    const total = cards * cw;
    const ov = total > avail ? (total - avail) / (cards - 1) : 0;
    hand.style.setProperty('--ov', ov.toFixed(1) + 'px');
  }
  window.addEventListener('resize', () => { if (state) fitHand(); });

  // Draws the always-visible trump: turned-up card (deals under 9 cards) or a suit tile.
  function renderTrumpBox() {
    const s = state, box = $('trumpbox');
    box.innerHTML = '';
    const label = document.createElement('div');
    label.className = 'lbl';
    let el;
    if (s.phase === 'trump') {
      el = document.createElement('div'); el.className = 'card suit-tile'; el.innerHTML = '<div class="pip">?</div>';
      label.innerHTML = 'Trump<br>choosing';
    } else if (s.trumpCard) {
      el = cardEl(s.trumpCard);
      label.innerHTML = s.trumpCard.joker ? 'No<br>trump' : 'Trump<br>card';
    } else if (s.trump) {
      el = document.createElement('div'); el.className = 'card suit-tile ' + (isRed(s.trump) ? 'red' : '');
      el.innerHTML = '<div class="pip">' + SYM[s.trump] + '</div>';
      label.innerHTML = 'Trump<br>suit';
    } else {
      el = document.createElement('div'); el.className = 'card suit-tile'; el.innerHTML = '<div class="pip no">✕</div>';
      label.innerHTML = 'No<br>trump';
    }
    box.appendChild(el); box.appendChild(label);
  }

  function btn(label, fn, cls = '', title = '') {
    const b = document.createElement('button');
    b.textContent = label; b.onclick = fn;
    if (cls) b.className = cls;
    if (title) b.title = title;
    return b;
  }

  // ---------- playing ----------
  // One tap plays a card. A joker opens the High/Low sheet first, which doubles as its confirmation.
  function tapCard(c) {
    if (c.joker) { jokerCard = c; modal = 'joker'; renderModal(); return; }
    send({ type: 'play', cardId: c.id });
  }

  function renderModal() {
    const m = $('modal'), body = $('modal-body');
    // The end-of-deal / end-of-game sheet shows automatically unless another sheet is open.
    const kind = modal || (state && (state.phase === 'dealEnd' || state.phase === 'gameEnd') ? 'end' : null);
    if (!kind || !state) { m.classList.add('hidden'); return; }
    m.classList.remove('hidden');
    body.innerHTML = '';
    if (kind === 'end') {
      buildEndModal(body);
    } else if (kind === 'joker') {
      const leading = state.trick.length === 0;
      body.innerHTML = '<h3>Play the joker as…</h3>';
      const mk = (mode, title, sub) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = `<div class="opt">${title}<small>${sub}</small></div>`;
        const row = document.createElement('div'); row.className = 'btns';
        if (leading) {
          for (const su of ['S', 'H', 'D', 'C']) {
            row.appendChild(btn(SYM[su], () => doJoker(mode, su), 'suitbtn ' + (isRed(su) ? 'red' : ''), `${title}, ${SUIT_NAME[su]}`));
          }
        } else {
          row.appendChild(btn(mode === 'high' ? 'Play High' : 'Play Low', () => doJoker(mode), mode === 'high' ? 'primary' : ''));
        }
        wrap.appendChild(row);
        return wrap;
      };
      body.appendChild(mk('high', 'HIGH', leading ? 'Wins the trick — pick the suit everyone must follow' : 'Wins the trick'));
      body.appendChild(mk('low', 'LOW', leading ? 'Loses unless nobody can beat it — pick the suit' : 'Cannot win the trick'));
      const foot = document.createElement('div'); foot.className = 'foot';
      foot.appendChild(btn('Cancel', closeModal, 'link'));
      body.appendChild(foot);
    } else if (kind === 'scores') {
      body.appendChild(scoreTable(true));
      const foot = document.createElement('div'); foot.className = 'foot';
      foot.appendChild(btn('Close', closeModal, 'primary'));
      body.appendChild(foot);
    }
  }
  function doJoker(mode, suit) {
    send({ type: 'play', cardId: jokerCard.id, mode, suit });
    closeModal();
  }
  function closeModal() { modal = null; renderModal(); }

  function scoreTable(full) {
    const s = state;
    const wrap = document.createElement('div');
    wrap.innerHTML = '<h3>Scores</h3>';
    const t = document.createElement('table'); t.className = 'score';
    let h = '<tr><th>Deal</th>' + s.names.map((n) => `<th>${esc(n)}</th>`).join('') + '</tr>';
    const rows = full ? s.history : s.history.slice(-1);
    const offset = full ? 0 : s.history.length - 1;
    rows.forEach((d, i) => {
      h += `<tr><td><div class="dl">${offset + i + 1}<small>${d.cards}c ${d.trump ? SYM[d.trump] : 'NT'}</small></div></td>` +
        d.points.map((p, seat) => {
          const ok = d.bids[seat] === d.tricks[seat];
          // only the penalty (bid something, took nothing) is struck through
          const fault = d.bids[seat] > 0 && d.tricks[seat] === 0;
          return `<td class="${ok ? 'ok' : 'miss'}"><span class="pts${fault ? ' fail' : ''}">${p}</span><small>bid ${d.bids[seat]}<br>took ${d.tricks[seat]}</small></td>`;
        }).join('') + '</tr>';
    });
    h += '<tr class="total"><td>Total</td>' + s.totals.map((x) => `<td><span class="pts">${x}</span></td>`).join('') + '</tr>';
    t.innerHTML = h;
    wrap.appendChild(t);
    const legend = document.createElement('p');
    legend.className = 'legend';
    legend.innerHTML = '<span class="pts fail">00</span> struck through = bid and took nothing (penalty)';
    wrap.appendChild(legend);
    return wrap;
  }

  function buildEndModal(body) {
    const s = state;
    const over = s.phase === 'gameEnd';
    if (over) {
      const max = Math.max(...s.totals);
      const winners = s.names.filter((_, i) => s.totals[i] === max);
      const w = document.createElement('div');
      w.className = 'winner';
      w.innerHTML = `<small>${winners.length > 1 ? 'Winners' : 'Winner'}</small>${esc(winners.join(' & '))}`;
      body.appendChild(w);
      body.appendChild(scoreTable(true));
    } else {
      body.appendChild(scoreTable(false));
    }
    const foot = document.createElement('div'); foot.className = 'foot';
    if (over) {
      const host = lobby && lobby.host === lobby.you;
      if (host) foot.appendChild(btn('Play again', () => send({ type: 'again' }), 'primary big'));
      else { const p = document.createElement('span'); p.className = 'sub'; p.textContent = 'Waiting for the host to start another game…'; foot.appendChild(p); }
    } else {
      const cd = document.createElement('span'); cd.className = 'sub'; cd.id = 'countdown';
      foot.appendChild(cd);
      foot.appendChild(btn('Next deal', () => send({ type: 'continue' }), 'primary big'));
      foot.appendChild(btn('Full scoresheet', () => { modal = 'scores'; renderModal(); }, 'link'));
    }
    body.appendChild(foot);
    tickCountdown();
  }

  function tickCountdown() {
    const el = $('countdown');
    if (!el || !deadline) return;
    el.textContent = `Auto-continues in ${Math.max(0, Math.ceil((deadline - Date.now()) / 1000))}s`;
  }
  setInterval(tickCountdown, 300);

  $('btn-scores').onclick = () => { if (state) { modal = 'scores'; renderModal(); } };
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal') && modal) closeModal(); });

  // decorative fan of cards on the home screen
  (function buildFan() {
    const fan = $('fan');
    const faces = [{ id: 'S14', suit: 'S', rank: 14 }, { id: 'H13', suit: 'H', rank: 13 }, { id: 'J1', joker: true }, { id: 'D12', suit: 'D', rank: 12 }, { id: 'C11', suit: 'C', rank: 11 }];
    faces.forEach((f, i) => {
      const el = cardEl(f);
      el.style.setProperty('--i', i);
      el.style.setProperty('--r', (i - 2) * 13 + 'deg');
      el.style.setProperty('--x', (i - 2) * 38 + 'px');
      fan.appendChild(el);
    });
  })();

  show('home');
  connect();
})();
