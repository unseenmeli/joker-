'use strict';
// Joker (ჯოკერი) game engine. Pure logic, no networking.

const SUITS = ['S', 'H', 'D', 'C']; // spades, hearts, diamonds, clubs
const RULES = {
  // 36-card deck: 6-A in four suits, minus 6S and 6C, plus two jokers.
  removed: ['S6', 'C6'],
  // Cards per deal. Pulka 1 ascending, pulka 2 four nines, pulka 3 descending, pulka 4 four nines.
  pulkas: [
    [1, 2, 3, 4, 5, 6, 7, 8],
    [9, 9, 9, 9],
    [8, 7, 6, 5, 4, 3, 2, 1],
    [9, 9, 9, 9],
  ],
  // Scoring - tweak to match how your group plays.
  score: {
    passMade: 50,              // bid 0 and took no tricks
    made: (bid) => 50 + 50 * bid,       // bid > 0 and took exactly that many
    madeAll: (bid) => 100 * bid,        // bid every trick in the deal and took them all
    missed: (tricks) => 10 * tricks,    // any missed bid: 10 per trick actually taken
    fault: -200,                        // bid > 0 but took no tricks at all
  },
};

function buildDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (let rank = 6; rank <= 14; rank++) {
      const id = suit + rank;
      if (RULES.removed.includes(id)) continue;
      deck.push({ id, suit, rank });
    }
  }
  deck.push({ id: 'J1', joker: true });
  deck.push({ id: 'J2', joker: true });
  return deck;
}

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sortHand(hand) {
  const order = { S: 0, H: 1, C: 2, D: 3 };
  return hand.slice().sort((a, b) => {
    if (a.joker && b.joker) return a.id < b.id ? -1 : 1;
    if (a.joker) return -1;
    if (b.joker) return 1;
    if (a.suit !== b.suit) return order[a.suit] - order[b.suit];
    return b.rank - a.rank;
  });
}

const DEAL_SCHEDULE = [];
RULES.pulkas.forEach((p, i) => p.forEach((cards) => DEAL_SCHEDULE.push({ pulka: i + 1, cards })));

class Game {
  constructor(names, rng = Math.random) {
    this.names = names.slice(); // 4 names, index = seat
    this.rng = rng;
    this.dealIndex = -1;
    this.totals = [0, 0, 0, 0];
    this.history = []; // per deal: {pulka, cards, trump, bids, tricks, points}
    this.phase = 'init';
    this.startDeal();
  }

  get totalDeals() { return DEAL_SCHEDULE.length; }
  next(seat) { return (seat + 1) % 4; }

  // ---- dealing ----
  startDeal() {
    this.dealIndex++;
    if (this.dealIndex >= DEAL_SCHEDULE.length) {
      this.phase = 'gameEnd';
      return;
    }
    const { pulka, cards } = DEAL_SCHEDULE[this.dealIndex];
    this.pulka = pulka;
    this.cards = cards;
    this.dealer = this.dealIndex % 4;
    this.first = this.next(this.dealer); // bids first, leads first trick
    const deck = shuffle(buildDeck(), this.rng);
    this.hands = [[], [], [], []];
    for (let i = 0; i < cards; i++) {
      for (let s = 0; s < 4; s++) this.hands[s].push(deck.pop());
    }
    this.hands = this.hands.map(sortHand);
    this.bids = [null, null, null, null];
    this.tricksWon = [0, 0, 0, 0];
    this.trick = [];
    this.leadSuit = null;
    this.trickWinner = null;
    this.trickCount = 0;
    this.lastTrick = null;
    this.trump = null;       // suit or null (no trump)
    this.trumpCard = null;   // card turned up (deals under 9 cards)
    this.trumpChosenBy = null;
    if (cards < 9) {
      this.trumpCard = deck.pop();
      this.trump = this.trumpCard.joker ? null : this.trumpCard.suit;
      this.phase = 'bid';
    } else {
      // 9-card deal: player left of the dealer names trump (or none) before bidding.
      this.phase = 'trump';
      this.trumpChosenBy = this.first;
    }
    this.current = this.first;
  }

  // ---- trump (9-card deals) ----
  chooseTrump(seat, suit) {
    if (this.phase !== 'trump') throw new Error('Not choosing trump now');
    if (seat !== this.current) throw new Error('Not your turn');
    if (suit !== 'none' && !SUITS.includes(suit)) throw new Error('Bad suit');
    this.trump = suit === 'none' ? null : suit;
    this.phase = 'bid';
    this.current = this.first;
  }

  // ---- bidding ----
  forbiddenBid(seat) {
    // The dealer (last bidder) may not make the bids add up to the number of cards.
    if (seat !== this.dealer) return null;
    const sum = this.bids.reduce((a, b) => a + (b === null ? 0 : b), 0);
    const f = this.cards - sum;
    return f >= 0 && f <= this.cards ? f : null;
  }

  placeBid(seat, n) {
    if (this.phase !== 'bid') throw new Error('Not bidding now');
    if (seat !== this.current) throw new Error('Not your turn');
    if (!Number.isInteger(n) || n < 0 || n > this.cards) throw new Error('Bad bid');
    if (n === this.forbiddenBid(seat)) throw new Error(`Dealer cannot bid ${n}`);
    this.bids[seat] = n;
    if (seat === this.dealer) {
      this.phase = 'play';
      this.current = this.first;
    } else {
      this.current = this.next(seat);
    }
  }

  // ---- playing ----
  leadSuitOfTrick() {
    if (!this.trick.length) return null;
    const lead = this.trick[0];
    return lead.card.joker ? lead.suit : lead.card.suit;
  }

  legalCardIds(seat) {
    const hand = this.hands[seat];
    if (this.phase !== 'play' || seat !== this.current) return [];
    if (!this.trick.length) return hand.map((c) => c.id);
    const ls = this.leadSuitOfTrick();
    const follow = hand.filter((c) => !c.joker && c.suit === ls);
    let legal;
    if (follow.length) {
      legal = follow;
    } else {
      const trumps = this.trump ? hand.filter((c) => !c.joker && c.suit === this.trump) : [];
      legal = trumps.length ? trumps : hand.filter((c) => !c.joker);
    }
    // Jokers can always be played.
    legal = legal.concat(hand.filter((c) => c.joker));
    return legal.map((c) => c.id);
  }

  // decl: for jokers { mode: 'high'|'low', suit } (suit only needed when leading)
  playCard(seat, cardId, decl = {}) {
    if (this.phase !== 'play') throw new Error('Not playing now');
    if (seat !== this.current) throw new Error('Not your turn');
    const hand = this.hands[seat];
    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx < 0) throw new Error('You do not have that card');
    if (!this.legalCardIds(seat).includes(cardId)) throw new Error('Illegal card - follow suit (or trump if you cannot)');
    const card = hand[idx];
    const entry = { seat, card };
    if (card.joker) {
      if (decl.mode !== 'high' && decl.mode !== 'low') throw new Error('Joker must be high or low');
      entry.mode = decl.mode;
      if (!this.trick.length) {
        if (!SUITS.includes(decl.suit)) throw new Error('Leading joker must name a suit');
        entry.suit = decl.suit;
      }
    }
    hand.splice(idx, 1);
    this.trick.push(entry);
    if (this.trick.length === 4) {
      this.trickWinner = this.winnerOf(this.trick);
      this.tricksWon[this.trickWinner]++;
      this.phase = 'trickDone';
    } else {
      this.current = this.next(seat);
    }
  }

  winnerOf(trick) {
    // A high joker wins; the most recently played high joker beats an earlier one.
    for (let i = trick.length - 1; i >= 0; i--) {
      if (trick[i].card.joker && trick[i].mode === 'high') return trick[i].seat;
    }
    const lead = trick[0];
    const ls = lead.card.joker ? lead.suit : lead.card.suit;
    let best = -Infinity, winner = lead.seat;
    for (const e of trick) {
      let strength;
      if (e.card.joker) {
        // Only a *leading* low joker counts, as the lowest card of the named suit.
        strength = e === lead ? (ls === this.trump ? 200 : 100) : -1;
      } else if (this.trump && e.card.suit === this.trump) {
        strength = 200 + e.card.rank;
      } else if (e.card.suit === ls) {
        strength = 100 + e.card.rank;
      } else {
        strength = 0;
      }
      if (strength > best) { best = strength; winner = e.seat; }
    }
    return winner;
  }

  finishTrick() {
    if (this.phase !== 'trickDone') return;
    this.lastTrick = { cards: this.trick, winner: this.trickWinner };
    this.trickCount++;
    this.current = this.trickWinner;
    this.trick = [];
    this.trickWinner = null;
    if (this.trickCount === this.cards) {
      this.scoreDeal();
      this.phase = 'dealEnd';
    } else {
      this.phase = 'play';
    }
  }

  scoreDeal() {
    const points = [0, 0, 0, 0];
    for (let s = 0; s < 4; s++) {
      const bid = this.bids[s], took = this.tricksWon[s];
      if (took === bid) {
        if (bid === 0) points[s] = RULES.score.passMade;
        else if (bid === this.cards) points[s] = RULES.score.madeAll(bid);
        else points[s] = RULES.score.made(bid);
      } else if (bid > 0 && took === 0) {
        points[s] = RULES.score.fault;
      } else {
        points[s] = RULES.score.missed(took);
      }
      this.totals[s] += points[s];
    }
    this.history.push({
      pulka: this.pulka, cards: this.cards, trump: this.trump,
      dealer: this.dealer,
      bids: this.bids.slice(), tricks: this.tricksWon.slice(), points,
    });
  }

  nextDeal() {
    if (this.phase !== 'dealEnd') return;
    this.startDeal();
  }

  // ---- per-player view (never leaks other hands) ----
  view(seat) {
    return {
      phase: this.phase,
      seat,
      names: this.names,
      dealer: this.dealer,
      first: this.first,
      dealIndex: this.dealIndex,
      totalDeals: this.totalDeals,
      pulka: this.pulka,
      cards: this.cards,
      trump: this.trump,
      trumpCard: this.trumpCard,
      trumpChosenBy: this.trumpChosenBy,
      hand: seat === null ? [] : this.hands[seat],
      handCounts: this.hands.map((h) => h.length),
      bids: this.bids,
      tricksWon: this.tricksWon,
      current: this.current,
      trick: this.trick,
      trickWinner: this.trickWinner,
      leadSuit: this.leadSuitOfTrick(),
      lastTrick: this.lastTrick,
      forbiddenBid: seat !== null && this.phase === 'bid' && seat === this.current ? this.forbiddenBid(seat) : null,
      legal: seat !== null ? this.legalCardIds(seat) : [],
      totals: this.totals,
      history: this.history,
      trickCount: this.trickCount,
    };
  }
}

module.exports = { Game, SUITS, RULES, DEAL_SCHEDULE, buildDeck, shuffle };
