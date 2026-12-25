// regret-counterfactual.js — learn from every lost (and underpriced) bid.
// After a duel, both hidden bids are known, so for each order we can compute the
// ex-post optimal bid: the highest bid that would still have won that order.
// Against a valid opponent bid that is the opponent's bid from Seat A (equal
// bids go to Seat A) or one point under it from Seat B; against a pass or an
// invalid bid it is the ceiling itself. Regret is the profit that optimal bid
// would have earned minus the profit actually earned on the order, holding
// capacity as played (a single-order counterfactual). Turning points are the
// orders that swung the running score difference most, lead changes first.

import { DUEL_RULES } from './duel-engine.js';

// The highest bid that would still have won this order, or null when no legal
// bid could have won it (no capacity, ceiling at or under cost, or the
// opponent bid so low that beating it pays nothing).
export function counterfactualOptimalBid(record, seat, capacityBefore) {
  if (record.size > capacityBefore || record.ceiling <= record.cost) return null;
  const opponentBid = seat === 'A' ? record.bidB : record.bidA;
  const opponentProblem = seat === 'A' ? record.problemB : record.problemA;
  if (opponentProblem !== null) return record.ceiling; // opponent passed/invalid
  const optimal = seat === 'A' ? opponentBid : opponentBid - 1; // Seat A wins ties
  return optimal > record.cost ? Math.min(optimal, record.ceiling) : null;
}

// Regret on one order for one seat: optimal profit minus actual profit, with
// the kind of mistake named — a winnable order lost, or money left on the
// table by bidding under the ex-post optimum on an order already won.
export function regretForOrder(record, seat, capacityBefore) {
  const optimalBid = counterfactualOptimalBid(record, seat, capacityBefore);
  const actualBid = seat === 'A' ? record.bidA : record.bidB;
  const actualProfit = record.winnerSeat === seat ? record.profit : 0;
  const optimalProfit = optimalBid === null ? 0 : optimalBid - record.cost;
  const regret = Math.max(0, optimalProfit - actualProfit);
  const kind = regret === 0 ? 'none' : record.winnerSeat === seat ? 'left-on-table' : 'lost-win';
  return { seat, actualBid, optimalBid, actualProfit, optimalProfit, regret, kind };
}

// Whole-duel regret audit: every one of the 60 orders scored for both bots,
// totals per bot, and the biggest-regret orders ranked for the replay screen.
export function analyzeDuelRegret(log) {
  const orders = [];
  let regretX = 0, regretY = 0, lostWinsX = 0, lostWinsY = 0;
  for (const leg of log.legs) {
    let capacityA = DUEL_RULES.startCapacity, capacityB = DUEL_RULES.startCapacity;
    for (const record of leg.records) {
      const seatOfX = leg.leg === 1 ? 'A' : 'B';
      const forX = regretForOrder(record, seatOfX, seatOfX === 'A' ? capacityA : capacityB);
      const forY = regretForOrder(record, seatOfX === 'A' ? 'B' : 'A', seatOfX === 'A' ? capacityB : capacityA);
      regretX += forX.regret; regretY += forY.regret;
      if (forX.kind === 'lost-win') lostWinsX++;
      if (forY.kind === 'lost-win') lostWinsY++;
      orders.push({
        position: orders.length + 1, leg: leg.leg, index: record.index,
        size: record.size, ceiling: record.ceiling, cost: record.cost,
        winnerBot: record.winnerBot, profit: record.profit, x: forX, y: forY,
      });
      capacityA = record.capacityA; capacityB = record.capacityB;
    }
  }
  const biggestRegrets = [...orders]
    .sort((p, q) => Math.max(q.x.regret, q.y.regret) - Math.max(p.x.regret, p.y.regret) || p.position - q.position)
    .slice(0, 5);
  return { orders, regretX, regretY, lostWinsX, lostWinsY, biggestRegrets };
}

// Turning points: the orders that moved the running X-minus-Y score most.
// A lead change outranks a plain swing of the same size; markers on the
// replay scrubber and the order strip point at exactly these orders.
export function findTurningPoints(log, limit = 5) {
  const points = [];
  let diff = 0, position = 0;
  for (const leg of log.legs) {
    for (const record of leg.records) {
      position++;
      const before = diff;
      if (record.winnerBot === log.botX) diff += record.profit;
      else if (record.winnerBot === log.botY) diff -= record.profit;
      const leadChange = before !== 0 && diff !== 0 && Math.sign(before) !== Math.sign(diff);
      points.push({
        position, leg: leg.leg, index: record.index, winnerBot: record.winnerBot,
        profit: record.profit, diffBefore: before, diffAfter: diff,
        swing: Math.abs(diff - before), leadChange,
        rank: Math.abs(diff - before) + (leadChange ? 6 : 0) + (before !== 0 && diff === 0 ? 2 : 0),
      });
    }
  }
  return points.filter((p) => p.swing > 0)
    .sort((p, q) => q.rank - p.rank || p.position - q.position)
    .slice(0, limit);
}
