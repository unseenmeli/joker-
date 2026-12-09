'use strict';
// Integration test: one scripted human + 3 bots play a full game against a running server.
// Usage: node server.js   (in another terminal)  then  node test-online.js
const WebSocket = require('ws');
const url = process.env.URL || 'ws://localhost:' + (process.env.PORT || 3000);
const ws = new WebSocket(url);
const send = (m) => ws.send(JSON.stringify(m));
let phaseSeen = new Set(), deals = 0, lastDeal = -1;

ws.on('open', () => send({ type: 'create', name: 'Tester' }));
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.type === 'error') { console.error('server error:', m.msg); process.exit(1); }
  if (m.type === 'lobby' && !m.started) {
    if (m.players.length < 4) send({ type: 'addBot' });
    else send({ type: 'start' });
  }
  if (m.type === 'state') {
    phaseSeen.add(m.phase);
    if (m.dealIndex !== lastDeal) { lastDeal = m.dealIndex; deals++; }
    if (m.phase === 'gameEnd') {
      console.log('game finished. deals seen:', deals, 'totals:', m.totals, 'phases:', [...phaseSeen].join(','));
      process.exit(0);
    }
    if (m.phase === 'dealEnd') return send({ type: 'continue' });
    if (m.current !== m.seat) return;
    if (m.phase === 'trump') return send({ type: 'trump', suit: 'H' });
    if (m.phase === 'bid') { for (let n = 0; n <= m.cards; n++) if (n !== m.forbiddenBid) return send({ type: 'bid', n }); }
    if (m.phase === 'play') {
      const id = m.legal[0];
      const c = m.hand.find((x) => x.id === id);
      return send({ type: 'play', cardId: id, mode: c.joker ? 'high' : undefined, suit: c.joker ? 'S' : undefined });
    }
  }
});
setTimeout(() => { console.error('timeout'); process.exit(1); }, 5 * 60 * 1000);
