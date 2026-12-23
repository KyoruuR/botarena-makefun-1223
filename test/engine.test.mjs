// Engine tests: node test/engine.test.mjs
// Proves the brief's rules and determinism: same seed + same bots = same log hash,
// every bid/winner/capacity/score consistent with the sealed-bid rules.
import assert from 'node:assert';
import { DUEL_RULES, bidProblem, explainOrder, generateOrders, hashDuelLog, runDuel } from '../game/src/duel-engine.js';
import { BUILT_IN_BOTS, botById, defineBot } from '../game/src/bot-interface.js';
import { compareBotVersions, roundRobinLeaderboard } from '../game/src/league-and-compare.js';
import { exportDuelLogJson, importDuelLogJson } from '../game/src/duel-log-json.js';

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks++; };

// Orders: exactly 30, size 1-5, ceiling 8-28, cost 3/unit.
for (const seed of ['arena-7', 1, 42, 'finals']) {
  const orders = generateOrders(seed);
  ok(orders.length === 30, '30 orders');
  for (const o of orders) {
    ok(o.size >= 1 && o.size <= 5, 'size range');
    ok(o.ceiling >= 8 && o.ceiling <= 28, 'ceiling range');
    ok(o.cost === 3 * o.size, 'cost 3/unit');
  }
}
assert.deepStrictEqual(generateOrders('arena-7'), generateOrders('arena-7')); checks++;

// Determinism: same seed + same two bots = byte-identical log and hash, every pairing.
for (const a of BUILT_IN_BOTS) for (const b of BUILT_IN_BOTS) {
  if (a === b) continue;
  const one = runDuel(a, b, 'arena-7');
  const two = runDuel(a, b, 'arena-7');
  ok(one.hash === two.hash && JSON.stringify(one) === JSON.stringify(two), `deterministic ${a.id} vs ${b.id}`);
  ok(hashDuelLog(one) === one.hash, 'hash verifies');
}

// Rules invariants across many seeds and pairings.
let sawNoValidBid = false, sawTie = false, sawPass = false;
for (let s = 0; s < 40; s++) {
  for (const a of BUILT_IN_BOTS) for (const b of BUILT_IN_BOTS) {
    if (a === b) continue;
    const log = runDuel(a, b, `seed-${s}`);
    assert.deepStrictEqual(log.orders, generateOrders(`seed-${s}`)); checks++;
    let totalFromLegs = [0, 0];
    log.legs.forEach((leg, legIdx) => {
      ok(leg.records.length === 30, '30 records per leg');
      // Seats swap in leg 2, capacity resets to 24 (first record proves the reset).
      ok(leg.seatA === (legIdx === 0 ? a.id : b.id), 'seats swap');
      let capA = 24, capB = 24, scoreA = 0, scoreB = 0;
      for (const r of leg.records) {
        const pA = bidProblem(r.bidA, r, capA), pB = bidProblem(r.bidB, r, capB);
        ok(pA === r.problemA && pB === r.problemB, 'validity reasons');
        if (r.bidA === null || r.bidB === null) sawPass = true;
        if (!pA && !pB && r.bidA === r.bidB) { sawTie = true; ok(r.winnerSeat === 'A', 'Seat A wins ties'); }
        if (pA && pB) { sawNoValidBid = true; ok(r.winnerSeat === null && r.profit === 0, 'no valid bid -> nobody'); }
        if (r.winnerSeat) {
          const winBid = r.winnerSeat === 'A' ? r.bidA : r.bidB;
          ok(r.profit === winBid - r.cost, 'profit = bid - cost');
          if (r.winnerSeat === 'A') { capA -= r.size; scoreA += r.profit; } else { capB -= r.size; scoreB += r.profit; }
          ok(capA >= 0 && capB >= 0, 'capacity never negative');
        }
        ok(r.capacityA === capA && r.capacityB === capB, 'capacity bookkeeping');
        ok(r.scoreA === scoreA && r.scoreB === scoreB, 'score bookkeeping');
        ok(explainOrder(r, (w) => w).length > 20, 'explanation present');
      }
      ok(leg.scoreA === scoreA && leg.scoreB === scoreB, 'leg totals');
      totalFromLegs[0] += legIdx === 0 ? leg.scoreA : leg.scoreB;
      totalFromLegs[1] += legIdx === 0 ? leg.scoreB : leg.scoreA;
    });
    ok(log.totalX === totalFromLegs[0] && log.totalY === totalFromLegs[1], 'duel totals');
    ok(log.winner === (log.totalX > log.totalY ? a.id : log.totalY > log.totalX ? b.id : null), 'winner/draw');
  }
}
ok(sawNoValidBid && sawTie && sawPass, 'edge cases exercised: no-valid-bid, tie, pass');

// A bot that always bids illegally (at cost) never wins an order.
const cheat = defineBot({ id: 'cheat', name: 'Cheat', blurb: '', color: '#fff', bid: (s) => s.cost });
const vsCheat = runDuel(cheat, botById('sprint'), 'arena-7');
ok(vsCheat.legs.every((l) => l.records.every((r) => r.winnerBot !== 'cheat')), 'invalid bids never win');

// Leaderboard: points and played counts add up.
const league = roundRobinLeaderboard(BUILT_IN_BOTS, ['league-1', 'league-2', 'league-3', 'league-4', 'league-5']);
ok(league.fixtures.length === 15 * 5, 'every pair, 5 seeds');
for (const row of league.rows) {
  ok(row.played === 25 && row.wins + row.draws + row.losses === 25, 'played = W+D+L');
  ok(row.points === row.wins * 3 + row.draws, '3 pts win, 1 pt draw');
}
ok(league.rows.every((r, i) => i === 0 || league.rows[i - 1].points >= r.points), 'sorted by points');

// Version comparison: identical opponents/seeds, changed orders are real.
const cmp = compareBotVersions(botById('taktik-1'), botById('taktik-2'),
  ['sprint', 'marge', 'zufall-fix'].map(botById), ['compare-1', 'compare-2', 'compare-3', 'compare-4']);
ok(cmp.duelsEach === 12, '3 opponents x 4 seeds');
ok(cmp.difference === cmp.totalY - cmp.totalX, 'difference');
ok(cmp.changedOrders.length > 0, 'some orders changed');
for (const c of cmp.changedOrders) ok(c.outcomeX !== c.outcomeY, 'changed means changed');

// Log JSON export/import round-trip + tamper detection.
const log = runDuel(botById('taktik-2'), botById('sprint'), 'arena-7');
const imported = importDuelLogJson(exportDuelLogJson(log));
ok(imported.verified && imported.log.hash === log.hash, 'export/import verifies');
const tampered = JSON.parse(exportDuelLogJson(log));
tampered.totalX += 100;
ok(!importDuelLogJson(JSON.stringify(tampered)).verified, 'tampered log caught');
ok(!importDuelLogJson('not json').verified, 'garbage rejected');

console.log(`ALL TESTS PASSED (${checks} checks)`);
console.log('Sample duel taktik-2 vs sprint seed arena-7:', log.totalX, '-', log.totalY, 'hash', log.hash);
console.log('League:', league.rows.map((r) => `${r.bot.name} ${r.bot.version} ${r.points}pts avg ${r.avgScore.toFixed(1)}`).join(' | '));
console.log(`Compare Taktik 1.0 -> 2.0: ${cmp.totalX} -> ${cmp.totalY} (diff ${cmp.difference >= 0 ? '+' : ''}${cmp.difference}), ${cmp.changedOrders.length} changed orders`);
