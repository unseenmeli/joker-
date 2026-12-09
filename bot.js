'use strict';
// Simple computer player so you can test alone or fill an empty seat.
const { SUITS } = require('./game');

function suitStrength(hand, suit) {
  return hand.filter((c) => !c.joker && c.suit === suit).reduce((a, c) => a + 1 + (c.rank >= 12 ? 2 : 0), 0);
}

function pickTrump(game, seat) {
  const hand = game.hands[seat];
  let best = 'none', score = 0;
  for (const s of SUITS) {
    const v = suitStrength(hand, s);
    if (v > score) { score = v; best = s; }
  }
  return score >= 4 ? best : 'none';
}

function pickBid(game, seat) {
  const hand = game.hands[seat];
  let est = 0;
  for (const c of hand) {
    if (c.joker) est += 1;
    else if (c.rank === 14) est += 0.8;
    else if (c.rank === 13) est += 0.4;
    if (!c.joker && game.trump && c.suit === game.trump) est += c.rank >= 11 ? 0.5 : 0.25;
  }
  let bid = Math.max(0, Math.min(game.cards, Math.round(est)));
  const forbidden = game.forbiddenBid(seat);
  if (bid === forbidden) {
    bid = bid > 0 && (bid >= game.cards || est < bid) ? bid - 1 : bid + 1;
    if (bid > game.cards) bid = game.cards - 1;
    if (bid < 0) bid = 1;
  }
  return bid;
}

function pickPlay(game, seat) {
  const hand = game.hands[seat];
  const legalIds = game.legalCardIds(seat);
  const legal = hand.filter((c) => legalIds.includes(c.id));
  const need = game.bids[seat] - game.tricksWon[seat];
  const remaining = game.cards - game.trickCount;
  const leading = game.trick.length === 0;
  const jokers = legal.filter((c) => c.joker);
  const normals = legal.filter((c) => !c.joker);
  const byRank = (a, b) => a.rank - b.rank;
  normals.sort(byRank);

  const bestSuit = () => {
    let best = SUITS[0], v = -1;
    for (const s of SUITS) { const x = suitStrength(hand, s); if (x > v) { v = x; best = s; } }
    return best;
  };

  if (need > 0) {
    // Want tricks: spend a joker only when it is needed or the cards are running out.
    if (jokers.length && (need >= remaining || (!normals.length))) {
      return { cardId: jokers[0].id, mode: 'high', suit: leading ? bestSuit() : undefined };
    }
    if (normals.length) return { cardId: normals[normals.length - 1].id };
  } else {
    // Want to avoid tricks: dump a joker low, otherwise throw the lowest card.
    if (jokers.length && !leading) return { cardId: jokers[0].id, mode: 'low' };
    if (normals.length) return { cardId: normals[0].id };
    if (jokers.length) return { cardId: jokers[0].id, mode: 'low', suit: bestSuit() };
  }
  const c = legal[0];
  return c.joker ? { cardId: c.id, mode: 'high', suit: leading ? bestSuit() : undefined } : { cardId: c.id };
}

// Performs the bot's action for the current phase. Returns true if it acted.
function botAct(game, seat) {
  if (game.current !== seat) return false;
  if (game.phase === 'trump') { game.chooseTrump(seat, pickTrump(game, seat)); return true; }
  if (game.phase === 'bid') { game.placeBid(seat, pickBid(game, seat)); return true; }
  if (game.phase === 'play') {
    const p = pickPlay(game, seat);
    game.playCard(seat, p.cardId, { mode: p.mode, suit: p.suit });
    return true;
  }
  return false;
}

module.exports = { botAct };
