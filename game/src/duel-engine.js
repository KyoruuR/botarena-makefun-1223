// duel-engine.js — the sealed-bid duel rules, exactly as the brief states them.
// 30 delivery orders (1-5 capacity units, price ceiling 8-28 points). Each bot starts
// each playing with 24 capacity units. On every order both bots see the order size, the
// price ceiling and their own remaining capacity, and hand in one hidden integer bid or
// pass. A bid is valid only above the bot's cost (3 points per capacity unit), not above
// the ceiling, and with enough capacity left. The lowest valid bid wins; on equal bids
// Seat A has priority (fixed, and shown in the app). The winner spends the capacity and
// earns its own bid minus its cost. An order with no valid bid goes to nobody. The same
// order sequence is played twice with the seats swapped and capacity reset to 24; the
// higher total score wins the duel, equal totals are a draw. Everything is seeded, so
// the same seed and the same two bots always produce exactly the same duel log.

export const DUEL_RULES = Object.freeze({
  ordersPerDuel: 30,
  minOrderSize: 1,
  maxOrderSize: 5,
  minCeiling: 8,
  maxCeiling: 28,
  startCapacity: 24,
  costPerUnit: 3,
  tiePrioritySeat: 'A',
  legs: 2, // the same orders again with seats swapped, capacity reset to 24
});

// mulberry32: a small seeded PRNG. Same seed, same stream, on every machine.
export function seededRandom(seed) {
  let state = hashSeed(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Any seed a developer types ("finals-7", 42) becomes one stable 32-bit number.
export function hashSeed(seed) {
  const text = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// The 30 orders of a duel, generated from the seed alone: replay needs nothing else.
export function generateOrders(seed) {
  const random = seededRandom(`orders:${seed}`);
  const orders = [];
  for (let i = 0; i < DUEL_RULES.ordersPerDuel; i++) {
    const size = DUEL_RULES.minOrderSize + Math.floor(random() * DUEL_RULES.maxOrderSize);
    const ceiling = DUEL_RULES.minCeiling + Math.floor(random() * (DUEL_RULES.maxCeiling - DUEL_RULES.minCeiling + 1));
    orders.push({ index: i, size, ceiling, cost: size * DUEL_RULES.costPerUnit });
  }
  return orders;
}

// Why a bid counts or not. Returns null for a valid bid, else the reason in plain words.
export function bidProblem(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return 'passed';
  if (!Number.isInteger(bid)) return 'not a whole number';
  if (order.size > capacityLeft) return `needs ${order.size} capacity, only ${capacityLeft} left`;
  if (bid <= order.cost) return `bid ${bid} is not above cost ${order.cost}`;
  if (bid > order.ceiling) return `bid ${bid} is above ceiling ${order.ceiling}`;
  return null;
}

// One playing of the order sequence: seatA and seatB are bot objects (see bot-interface.js).
function playLeg(orders, seatA, seatB, seed, leg) {
  const seats = [
    { seat: 'A', bot: seatA, capacity: DUEL_RULES.startCapacity, score: 0, won: 0 },
    { seat: 'B', bot: seatB, capacity: DUEL_RULES.startCapacity, score: 0, won: 0 },
  ];
  const records = [];
  for (const order of orders) {
    // Both bids are collected from the visible state only, before either is revealed.
    const bids = seats.map((s) => {
      const visibleState = Object.freeze({
        orderIndex: order.index,
        ordersLeft: DUEL_RULES.ordersPerDuel - order.index,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        capacityLeft: s.capacity,
        seat: s.seat,
        leg,
        // A deterministic random stream per bot and order, for seeded-random bots.
        random: seededRandom(`bot:${seed}:${s.bot.id}:${leg}:${order.index}`),
      });
      let bid;
      try { bid = s.bot.bid(visibleState); } catch { bid = null; }
      return bid === undefined ? null : bid;
    });
    const problems = seats.map((s, i) => bidProblem(bids[i], order, s.capacity));
    const valid = seats.map((s, i) => problems[i] === null);
    let winner = -1;
    if (valid[0] && valid[1]) winner = bids[0] <= bids[1] ? 0 : 1; // equal bids: Seat A priority
    else if (valid[0]) winner = 0;
    else if (valid[1]) winner = 1;
    let profit = 0;
    if (winner >= 0) {
      profit = bids[winner] - order.cost;
      seats[winner].capacity -= order.size;
      seats[winner].score += profit;
      seats[winner].won += 1;
    }
    records.push({
      leg, index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost,
      bidA: bids[0], bidB: bids[1],
      problemA: problems[0], problemB: problems[1],
      winnerSeat: winner === -1 ? null : seats[winner].seat,
      winnerBot: winner === -1 ? null : seats[winner].bot.id,
      profit,
      capacityA: seats[0].capacity, capacityB: seats[1].capacity,
      scoreA: seats[0].score, scoreB: seats[1].score,
    });
  }
  return {
    leg,
    seatA: seatA.id, seatB: seatB.id,
    scoreA: seats[0].score, scoreB: seats[1].score,
    capacityLeftA: seats[0].capacity, capacityLeftB: seats[1].capacity,
    ordersWonA: seats[0].won, ordersWonB: seats[1].won,
    records,
  };
}

// A full duel: leg 1 as seated, leg 2 with seats swapped and capacity reset to 24.
export function runDuel(botX, botY, seed) {
  const orders = generateOrders(seed);
  const leg1 = playLeg(orders, botX, botY, seed, 1);
  const leg2 = playLeg(orders, botY, botX, seed, 2);
  const totalX = leg1.scoreA + leg2.scoreB;
  const totalY = leg1.scoreB + leg2.scoreA;
  const log = {
    format: 'botarena-duel/1',
    seed: String(seed),
    botX: botX.id, botY: botY.id,
    rules: { ...DUEL_RULES },
    orders,
    legs: [leg1, leg2],
    totalX, totalY,
    winner: totalX > totalY ? botX.id : totalY > totalX ? botY.id : null, // null: draw
  };
  log.hash = hashDuelLog(log);
  return log;
}

// Short stable hash of the whole log (cyrb53 over its canonical JSON, hash field aside).
export function hashDuelLog(log) {
  const { hash, ...rest } = log;
  const text = JSON.stringify(rest);
  let h1 = 0xdeadbeef ^ 0, h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}

// Why an order ended the way it did, in one sentence, for the replay screen.
export function explainOrder(record, nameOf) {
  const a = nameOf(record.leg === 1 ? 'x' : 'y'), b = nameOf(record.leg === 1 ? 'y' : 'x');
  const bidText = (bid, problem) => (problem === 'passed' ? 'passed' : problem ? `${bid} (invalid: ${problem})` : `bid ${bid}`);
  const head = `${a} ${bidText(record.bidA, record.problemA)} · ${b} ${bidText(record.bidB, record.problemB)}.`;
  if (record.winnerSeat === null) {
    return `${head} No valid bid, so the order goes to nobody and no capacity is spent.`;
  }
  const winnerName = record.winnerSeat === 'A' ? a : b;
  const winBid = record.winnerSeat === 'A' ? record.bidA : record.bidB;
  let why;
  if (record.problemA && record.problemB) why = 'the only valid bid';
  else if (record.problemA || record.problemB) why = 'the only valid bid';
  else if (record.bidA === record.bidB) why = `equal bids, and Seat A has priority`;
  else why = 'the lowest valid bid';
  return `${head} ${winnerName} wins with ${why}: earns ${winBid} − cost ${record.cost} = +${record.profit}, spends ${record.size} capacity.`;
}
