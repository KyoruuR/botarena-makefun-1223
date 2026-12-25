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

export function defineBot({ id, name, version = '1.0', short, blurb, color, bid }) {
  return Object.freeze({ id, name, version, short: short ?? name.slice(0, 3).toUpperCase(), blurb, color, bid });
}

// Helpers every strategy shares: the cheapest legal bid, and "can I serve this at all".
export const lowestLegalBid = (s) => s.cost + 1;
export const canServe = (s) => s.size <= s.capacityLeft && s.ceiling > s.cost;
const clampBid = (s, bid) => Math.max(lowestLegalBid(s), Math.min(s.ceiling, Math.round(bid)));

// Sprint: bids the minimum legal price to win volume, whatever the margin.
export const sprintBot = defineBot({
  id: 'sprint', name: 'Sprint', version: '1.0', short: 'SPR', color: '#ffb454',
  blurb: 'Bids cost + 1 on everything it can serve. Wins volume, earns 1 point a win, burns capacity fast.',
  bid: (s) => (canServe(s) ? lowestLegalBid(s) : null),
});

// Marge: bids for margin — asks for most of the gap between cost and ceiling,
// and passes when the best possible profit is too thin to bother with.
export const margeBot = defineBot({
  id: 'marge', name: 'Marge', version: '1.0', short: 'MAR', color: '#7ee2a8',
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
  id: 'taktik-1', name: 'Taktik', version: '1.0', short: 'TAK1', color: '#6ec3ff',
  blurb: 'Prices capacity by scarcity: asks more when units are tight against orders left, eases off in the endgame.',
  bid: (s) => taktikBid(s, { base: 0.38, scarcityWeight: 0.34, endgameDrop: 0.18 }),
});

// Taktik 2.0: the tuned successor. Version 1.0 asked too little and spent its
// 24 capacity on thin wins; 2.0 prices each unit properly — a higher base ask,
// sharper scarcity pricing, and it refuses fat orders at thin per-unit profit.
// The version-comparison screen proves the gain on identical opponents and seeds.
export const taktikV2Bot = defineBot({
  id: 'taktik-2', name: 'Taktik', version: '2.0', short: 'TAK2', color: '#4f8cff',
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
  id: 'zufall-fix', name: 'Zufall-fix', version: '1.0', short: 'ZUF', color: '#e58cff',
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
  id: 'sparfuchs', name: 'Sparfuchs', version: '1.0', short: 'SPA', color: '#ffd76e',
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

// Regret 3.0: regret-aware bidding. It models the opponent's hidden bid as a
// distribution over headroom shares (plus a pass chance), then scores every
// legal bid by its EXPECTED REGRET — the profit the ex-post optimal bid would
// have earned, minus what this bid earns, scenario by scenario — charging
// itself a shadow price for the capacity a win would spend. It plays the bid
// with the least expected regret, and passes when passing regrets less. The
// replay screen audits the same regret after the fact (regret-counterfactual.js).
const OPPONENT_SHARES = [[0.05, 0.14], [0.2, 0.2], [0.35, 0.22], [0.5, 0.18], [0.65, 0.12], [0.8, 0.06]];
const OPPONENT_PASS = 0.08;
export function expectedRegretBid(s) {
  if (!canServe(s)) return null;
  const headroom = s.ceiling - s.cost;
  // Shadow price of one capacity unit: rises when orders left outrun capacity.
  const lambda = Math.max(0, Math.min(2.2, (s.ordersLeft * 1.5) / Math.max(1, s.capacityLeft) - 0.45)) * 1.15;
  const scenarios = OPPONENT_SHARES.map(([share, weight]) => ({
    weight, opponentBid: Math.min(s.ceiling, s.cost + Math.max(1, Math.ceil(share * headroom))),
  }));
  scenarios.push({ weight: OPPONENT_PASS, opponentBid: null });
  // Value of a bid in one scenario: profit minus capacity shadow cost if it
  // wins (Seat A also wins the tie), else 0. Best achievable is the ex-post
  // optimum for that scenario; regret is the gap.
  const valueOf = (bid, opponentBid) => {
    if (bid === null) return 0;
    const wins = opponentBid === null || bid < opponentBid || (bid === opponentBid && s.seat === 'A');
    return wins ? bid - s.cost - lambda * s.size : 0;
  };
  let bestBid = null, bestRegret = Infinity;
  for (let bid = null, first = true; first || bid !== null; first = false, bid = bid === null ? s.cost + 1 : bid + 1) {
    if (bid !== null && bid > s.ceiling) break;
    let regret = 0;
    for (const { weight, opponentBid } of scenarios) {
      const optimal = opponentBid === null ? s.ceiling : s.seat === 'A' ? opponentBid : opponentBid - 1;
      const bestValue = optimal > s.cost ? Math.max(0, optimal - s.cost - lambda * s.size) : 0;
      regret += weight * (bestValue - valueOf(bid, opponentBid));
    }
    if (regret < bestRegret - 1e-9) { bestRegret = regret; bestBid = bid; }
  }
  return bestBid;
}
export const regretBot = defineBot({
  id: 'regret-3', name: 'Regret', version: '3.0', short: 'REG', color: '#ff5d8f',
  blurb: 'Regret-aware: scores every legal bid by expected regret against a modelled opponent, capacity shadow-priced.',
  bid: (s) => expectedRegretBid(s),
});

// Advisor 2.1: exact dynamic programming over (orders left, capacity left).
// The table holds the expected future profit of each state under the order
// distribution (size 1-5, ceiling 8-28) and a modelled opponent; the bid that
// maximises win chance x (profit - capacity shadow price) is played. The
// table is built once, deterministically, from the rules alone.
const advisorTable = (() => {
  const winChance = (share) => OPPONENT_PASS + OPPONENT_SHARES.reduce(
    (sum, [oppShare, weight]) => sum + (oppShare > share ? weight : oppShare === share ? weight / 2 : 0), 0);
  const table = [Array.from({ length: 25 }, () => 0)]; // 0 orders left: worth 0
  for (let ordersLeft = 1; ordersLeft <= 30; ordersLeft++) {
    const prev = table[ordersLeft - 1], row = [];
    for (let capacity = 0; capacity <= 24; capacity++) {
      let total = 0;
      for (let size = 1; size <= 5; size++) for (let ceiling = 8; ceiling <= 28; ceiling++) {
        const cost = 3 * size;
        let best = prev[capacity]; // passing keeps every unit
        if (size <= capacity && ceiling > cost) {
          const shadow = prev[capacity] - prev[capacity - size];
          for (let share = 0.05; share < 1; share += 0.05) {
            const bid = Math.min(ceiling, cost + Math.max(1, Math.ceil(share * (ceiling - cost))));
            const value = prev[capacity] + winChance(share) * (bid - cost - shadow);
            if (value > best) best = value;
          }
        }
        total += best;
      }
      row.push(total / (5 * 21));
    }
    table.push(row);
  }
  return table;
})();
export function capacityShadowPrice(ordersLeft, capacityLeft, size) {
  const prev = advisorTable[Math.max(0, Math.min(30, ordersLeft - 1))];
  return prev[Math.min(24, capacityLeft)] - prev[Math.max(0, Math.min(24, capacityLeft - size))];
}
export const advisorBot = defineBot({
  id: 'advisor-2', name: 'Advisor', version: '2.1', short: 'ADV', color: '#4fe3c1',
  blurb: 'Exact-DP advisor: dynamic programming over orders x capacity prices every unit before it bids.',
  bid: (s) => {
    if (!canServe(s)) return null;
    const shadow = capacityShadowPrice(s.ordersLeft, s.capacityLeft, s.size);
    let bestBid = null, bestValue = 0;
    for (let bid = s.cost + 1; bid <= s.ceiling; bid++) {
      const share = (bid - s.cost) / Math.max(1, s.ceiling - s.cost);
      const chance = OPPONENT_PASS + OPPONENT_SHARES.reduce(
        (sum, [oppShare, weight]) => sum + (oppShare > share ? weight : 0), 0)
        + (s.seat === 'A' ? 0.04 : 0);
      const value = chance * (bid - s.cost - shadow);
      if (value > bestValue) { bestValue = value; bestBid = bid; }
    }
    return bestBid;
  },
});

// Counter 1.4: counterfactual undercutter — bids one point under the typical
// margin ask (cost + half the headroom), the bid that would have beaten it.
export const counterBot = defineBot({
  id: 'counter-1', name: 'Counter', version: '1.4', short: 'CTR', color: '#f28bff',
  blurb: 'Bids one point under the typical margin ask — the counterfactual bid that would have won.',
  bid: (s) => {
    if (!canServe(s) || s.ceiling - s.cost < 3) return null;
    return clampBid(s, s.cost + 0.5 * (s.ceiling - s.cost) - 1);
  },
});

// Endgame 1.2: refuses thin orders while the duel is young, then spends every
// remaining unit cheaply in the last orders — leftover capacity earns nothing.
export const endgameBot = defineBot({
  id: 'endgame-1', name: 'Endgame', version: '1.2', short: 'END', color: '#ffa26e',
  blurb: 'Picking early, ruthless late: dumps leftover capacity at cost + 1 in the final orders.',
  bid: (s) => {
    if (!canServe(s)) return null;
    if (s.ordersLeft <= 5) return lowestLegalBid(s);
    if (s.ordersLeft <= 10) return clampBid(s, s.cost + 0.3 * (s.ceiling - s.cost));
    if (s.ceiling - s.cost < 7) return null;
    return clampBid(s, s.cost + 0.6 * (s.ceiling - s.cost));
  },
});

// Volume 2.0: small orders at thin prices, big orders only when the ceiling
// pays properly per unit — capacity spread over as many wins as possible.
export const volumeBot = defineBot({
  id: 'volume-2', name: 'Volume', version: '2.0', short: 'VOL', color: '#9dff6e',
  blurb: 'Snaps up small orders cheap; big orders must pay per unit or it passes.',
  bid: (s) => {
    if (!canServe(s)) return null;
    if (s.size <= 2) return clampBid(s, s.cost + 2);
    if (s.size === 3) return clampBid(s, s.cost + 0.3 * (s.ceiling - s.cost));
    if ((s.ceiling - s.cost) / s.size < 1.8 && s.ordersLeft > 4) return null;
    return clampBid(s, s.cost + 0.45 * (s.ceiling - s.cost));
  },
});

// Precision 4.0: a profit-per-unit floor that relaxes as orders run out;
// above the floor it asks a firm 60% of the headroom.
export const precisionBot = defineBot({
  id: 'precision-4', name: 'Precision', version: '4.0', short: 'PRE', color: '#6e9dff',
  blurb: 'Demands a profit-per-unit floor, relaxing it as the orders run out.',
  bid: (s) => {
    if (!canServe(s)) return null;
    const floor = s.ordersLeft > 18 ? 2.1 : s.ordersLeft > 8 ? 1.5 : 0.6;
    const bid = clampBid(s, s.cost + 0.6 * (s.ceiling - s.cost));
    return (bid - s.cost) / s.size >= floor ? bid : null;
  },
});

export const BUILT_IN_BOTS = [sprintBot, margeBot, taktikV1Bot, taktikV2Bot, zufallFixBot, sparfuchsBot,
  regretBot, advisorBot, counterBot, endgameBot, volumeBot, precisionBot];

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
