// bot-interface.js — what a BotArena bot is, and the built-in reference bots.
// A bot is a plain object { id, name, version, blurb, bid(visibleState) }.
// bid() receives ONLY what the rules let a bot see and returns a whole-number bid
// or null to pass:
//   visibleState = {
//     orderIndex,   // 0..29
//     ordersLeft,   // orders remaining including this one
//     size,         // capacity units this order needs (1-5)
//     ceiling,      // highest bid the order pays (8-28 points)
//     cost,         // your cost for this order: 3 points per unit
//     capacityLeft, // your own remaining capacity (starts at 24 each leg)
//     seat,         // 'A' or 'B' — Seat A wins equal bids
//     leg,          // 1, or 2 for the seat-swapped replay of the same orders
//     random,       // a seeded random stream: deterministic for this seed/bot/order
//   }
// A bid counts only if it is above cost, not above the ceiling, and you have the
// capacity. The lowest valid bid wins and earns bid - cost. To add your own bot,
// copy any bot below, change the strategy inside bid(), and add it to BUILT_IN_BOTS.

export function defineBot({ id, name, version = '1.0', blurb, color, bid }) {
  return Object.freeze({ id, name, version, blurb, color, bid });
}

// Helpers every strategy shares: the cheapest legal bid, and "can I serve this at all".
export const lowestLegalBid = (s) => s.cost + 1;
export const canServe = (s) => s.size <= s.capacityLeft && s.ceiling > s.cost;
const clampBid = (s, bid) => Math.max(lowestLegalBid(s), Math.min(s.ceiling, Math.round(bid)));

// Sprint: bids the minimum legal price to win volume, whatever the margin.
export const sprintBot = defineBot({
  id: 'sprint', name: 'Sprint', version: '1.0', color: '#ffb454',
  blurb: 'Bids cost + 1 on everything it can serve. Wins volume, earns 1 point a win, burns capacity fast.',
  bid: (s) => (canServe(s) ? lowestLegalBid(s) : null),
});

// Marge: bids for margin — asks for most of the gap between cost and ceiling,
// and passes when the best possible profit is too thin to bother with.
export const margeBot = defineBot({
  id: 'marge', name: 'Marge', version: '1.0', color: '#7ee2a8',
  blurb: 'Asks cost + 70% of the headroom to the ceiling; passes if even the ceiling pays under 4 profit.',
  bid: (s) => {
    if (!canServe(s) || s.ceiling - s.cost < 4) return null;
    return clampBid(s, s.cost + 0.7 * (s.ceiling - s.cost));
  },
});

// Taktik 1.0: adapts to remaining capacity and orders left. Capacity is priced:
// when units are scarce against the orders still to come, each unit must earn more.
function taktikBid(s, { base, scarcityWeight, endgameDrop }) {
  if (!canServe(s)) return null;
  const ordersAfter = s.ordersLeft - 1;
  // Expected future demand if it won a fair share: ~3 units an order, half the orders.
  const fairShareDemand = ordersAfter * 1.5;
  const scarcity = fairShareDemand <= 0 ? 0 : Math.max(0, Math.min(1, fairShareDemand / Math.max(1, s.capacityLeft) - 0.55));
  let share = base + scarcityWeight * scarcity;
  if (s.ordersLeft <= 4) share -= endgameDrop; // capacity left over at the end is worthless
  const bid = clampBid(s, s.cost + share * (s.ceiling - s.cost));
  // Never spend the last units on a 1-point win while many orders remain.
  if (bid - s.cost < 2 && s.capacityLeft <= 6 && s.ordersLeft > 6) return null;
  return bid;
}

export const taktikV1Bot = defineBot({
  id: 'taktik-1', name: 'Taktik', version: '1.0', color: '#6ec3ff',
  blurb: 'Prices capacity by scarcity: asks more when units are tight against orders left, eases off in the endgame.',
  bid: (s) => taktikBid(s, { base: 0.38, scarcityWeight: 0.34, endgameDrop: 0.18 }),
});

// Taktik 2.0: the tuned successor. Version 1.0 asked too little and spent its
// 24 capacity on thin wins; 2.0 prices each unit properly — a higher base ask,
// sharper scarcity pricing, and it refuses fat orders at thin per-unit profit.
// The version-comparison screen proves the gain on identical opponents and seeds.
export const taktikV2Bot = defineBot({
  id: 'taktik-2', name: 'Taktik', version: '2.0', color: '#4f8cff',
  blurb: 'Tuned Taktik: prices capacity properly — higher base ask, sharper scarcity pricing, refuses big orders under 1.6 profit per unit.',
  bid: (s) => {
    if (!canServe(s)) return null;
    const bid = taktikBid(s, { base: 0.55, scarcityWeight: 0.44, endgameDrop: 0.1 });
    if (bid === null) return null;
    if (s.size >= 4 && (bid - s.cost) / s.size < 1.6 && s.ordersLeft > 5) return null;
    return bid;
  },
});

// Zufall-fix: seeded pseudo-random. The stream comes from the duel seed, so its
// "random" bids replay exactly — same seed, same bids, same log hash.
export const zufallFixBot = defineBot({
  id: 'zufall-fix', name: 'Zufall-fix', version: '1.0', color: '#e58cff',
  blurb: 'Seeded pseudo-random bids across the whole legal range. Unpredictable to face, perfectly replayable.',
  bid: (s) => {
    if (!canServe(s)) return null;
    if (s.random() < 0.12) return null;
    const span = s.ceiling - lowestLegalBid(s);
    return lowestLegalBid(s) + Math.floor(s.random() * (span + 1));
  },
});

// Sparfuchs: the capacity hoarder. Only takes small orders at fat margin early,
// then spends whatever is left in the last orders so nothing is wasted.
export const sparfuchsBot = defineBot({
  id: 'sparfuchs', name: 'Sparfuchs', version: '1.0', color: '#ffd76e',
  blurb: 'Hoards capacity for small, fat orders; dumps what remains in the final orders instead of wasting it.',
  bid: (s) => {
    if (!canServe(s)) return null;
    const headroom = s.ceiling - s.cost;
    if (s.ordersLeft <= 3) return lowestLegalBid(s);
    if (s.size > 3 && headroom < 9) return null;
    if (headroom < 5) return null;
    return clampBid(s, s.cost + 0.55 * headroom);
  },
});

export const BUILT_IN_BOTS = [sprintBot, margeBot, taktikV1Bot, taktikV2Bot, zufallFixBot, sparfuchsBot];

export function botById(id) {
  return BUILT_IN_BOTS.find((b) => b.id === id) ?? null;
}

// Build a custom bot from developer-page parameters, no code evaluation needed.
export function makeCustomBot({ name, marginShare, minProfit, maxSize }) {
  return defineBot({
    id: `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name, version: 'custom', color: '#ff7e7e',
    blurb: `Your bot: asks cost + ${Math.round(marginShare * 100)}% of headroom, needs ${minProfit}+ profit, max size ${maxSize}.`,
    bid: (s) => {
      if (!canServe(s) || s.size > maxSize || s.ceiling - s.cost < minProfit) return null;
      return clampBid(s, s.cost + marginShare * (s.ceiling - s.cost));
    },
  });
}
