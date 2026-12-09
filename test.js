'use strict';
const assert = require('assert');
const { Game, buildDeck, DEAL_SCHEDULE } = require('./game');
const { botAct } = require('./bot');

// deck
const deck = buildDeck();
assert.strictEqual(deck.length, 36);
assert.strictEqual(new Set(deck.map((c) => c.id)).size, 36);
assert(!deck.find((c) => c.id === 'S6' || c.id === 'C6'));
assert.strictEqual(DEAL_SCHEDULE.length, 24);

// trick resolution
{
  const g = new Game(['a', 'b', 'c', 'd']);
  const c = (id) => ({ id, suit: id[0], rank: +id.slice(1) });
  const J = (id) => ({ id, joker: true });
  g.trump = 'H';
  let t = [{ seat: 0, card: c('S10') }, { seat: 1, card: c('S14') }, { seat: 2, card: c('D6') }, { seat: 3, card: c('S7') }];
  assert.strictEqual(g.winnerOf(t), 1, 'highest of led suit');
  t = [{ seat: 0, card: c('S10') }, { seat: 1, card: c('S14') }, { seat: 2, card: c('H6') }, { seat: 3, card: c('S7') }];
  assert.strictEqual(g.winnerOf(t), 2, 'trump beats led suit');
  t = [{ seat: 0, card: c('S10') }, { seat: 1, card: J('J1'), mode: 'high' }, { seat: 2, card: c('H14') }, { seat: 3, card: c('S7') }];
  assert.strictEqual(g.winnerOf(t), 1, 'high joker wins');
  t = [{ seat: 0, card: c('S10') }, { seat: 1, card: J('J1'), mode: 'low' }, { seat: 2, card: c('D14') }, { seat: 3, card: c('D13') }];
  assert.strictEqual(g.winnerOf(t), 0, 'low joker loses; off-suit cannot win');
  t = [{ seat: 0, card: J('J1'), mode: 'low', suit: 'S' }, { seat: 1, card: c('D14') }, { seat: 2, card: c('D13') }, { seat: 3, card: c('C9') }];
  assert.strictEqual(g.winnerOf(t), 0, 'low lead joker is the only card of its suit');
  t = [{ seat: 0, card: J('J1'), mode: 'low', suit: 'S' }, { seat: 1, card: c('S6') }, { seat: 2, card: c('D13') }, { seat: 3, card: c('C9') }];
  assert.strictEqual(g.winnerOf(t), 1, 'any card of the suit beats a low lead joker');
  t = [{ seat: 0, card: J('J1'), mode: 'high', suit: 'S' }, { seat: 1, card: c('H14') }, { seat: 2, card: J('J2'), mode: 'high' }, { seat: 3, card: c('S9') }];
  assert.strictEqual(g.winnerOf(t), 2, 'later high joker beats earlier');
}

// dealer restriction
{
  const g = new Game(['a', 'b', 'c', 'd']);
  g.dealIndex = -1; g.startDeal(); // 1-card deal; dealer is seat 0 -> bids last
  assert.strictEqual(g.dealer, 0);
  g.placeBid(1, 0); g.placeBid(2, 0); g.placeBid(3, 1);
  assert.strictEqual(g.forbiddenBid(0), 0);
  assert.throws(() => g.placeBid(0, 0));
  g.placeBid(0, 1);
  assert.strictEqual(g.phase, 'play');
}

// full bot games
for (let n = 0; n < 200; n++) {
  const g = new Game(['a', 'b', 'c', 'd']);
  let guard = 0;
  while (g.phase !== 'gameEnd') {
    if (++guard > 5000) throw new Error('stuck in phase ' + g.phase);
    if (g.phase === 'trickDone') { g.finishTrick(); continue; }
    if (g.phase === 'dealEnd') {
      assert.strictEqual(g.tricksWon.reduce((a, b) => a + b, 0), g.cards);
      g.nextDeal();
      continue;
    }
    assert(botAct(g, g.current), 'bot failed to act in ' + g.phase);
  }
  assert.strictEqual(g.history.length, 24);
  g.history.forEach((d) => d.points.forEach((p, s) => { if (d.bids[s] > 0 && d.tricks[s] === 0) assert.strictEqual(p, -200); }));
}
console.log('all tests passed (incl. 200 full bot games)');
