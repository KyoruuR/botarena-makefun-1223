// Engine tests: node test/engine.test.mjs
// Proves the brief's rules and determinism: same seed + same bots = same log hash,
// every bid/winner/capacity/score consistent with the sealed-bid rules.
import assert from 'node:assert';
import { DUEL_RULES, bidProblem, explainOrder, generateOrders, hashDuelLog, runDuel } from '../game/src/duel-engine.js';
import { BUILT_IN_BOTS, botById, defineBot } from '../game/src/bot-interface.js';
import { arenaScale, compareBotVersions, roundRobinLeaderboard } from '../game/src/league-and-compare.js';
import { analyzeDuelRegret, counterfactualOptimalBid, findTurningPoints, regretForOrder } from '../game/src/regret-counterfactual.js';
import { capacityShadowPrice, expectedRegretBid } from '../game/src/bot-interface.js';
import { exportDuelLogJson, importDuelLogJson } from '../game/src/duel-log-json.js';
import { auditTrailForDuel, echoVerifyDuel, openBooksForOrder, sealBidCommitment, verifySealedBid } from '../game/src/audit-trail.js';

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

// 12 built-in bots; the advertised scale is counted, not claimed.
ok(BUILT_IN_BOTS.length === 12, '12 built-in bots');
const scale = arenaScale(BUILT_IN_BOTS.length);
ok(scale.pairs === 66 && scale.leagueDuels === 528 && scale.leagueOrders === 31680, '528-duel league, 31,680 orders');
ok(scale.versionLabDuels === 48 && scale.versionLabOrders === 2880, '48-duel version lab');
// New bots never bid illegally: pass, or a whole bid above cost, at most ceiling.
for (const bot of BUILT_IN_BOTS) for (let size = 1; size <= 5; size++) for (const ceiling of [8, 15, 28]) {
  const state = { orderIndex: 10, ordersLeft: 20, size, ceiling, cost: 3 * size, capacityLeft: 24, seat: 'B', leg: 1, random: () => 0.5 };
  const bid = bot.bid(state);
  ok(bid === null || (Number.isInteger(bid) && bid > state.cost && bid <= ceiling), `${bot.id} legal bid`);
}
ok(expectedRegretBid({ ordersLeft: 20, size: 2, ceiling: 20, cost: 6, capacityLeft: 24, seat: 'A' }) > 6, 'regret bot bids');
ok(capacityShadowPrice(20, 24, 5) >= capacityShadowPrice(20, 24, 1), 'DP shadow price grows with size');
ok(capacityShadowPrice(1, 24, 5) === 0, 'last order: capacity worthless after');

// Leaderboard: points and played counts add up.
const league = roundRobinLeaderboard(BUILT_IN_BOTS,
  ['league-1', 'league-2', 'league-3', 'league-4', 'league-5', 'league-6', 'league-7', 'league-8']);
ok(league.fixtures.length === 528, 'every pair, 8 seeds = 528 duels');
for (const row of league.rows) {
  ok(row.played === 88 && row.wins + row.draws + row.losses === 88, 'played = W+D+L');
  ok(row.points === row.wins * 3 + row.draws, '3 pts win, 1 pt draw');
  // Head-to-head matrix rows sum back to the leaderboard row.
  const cells = BUILT_IN_BOTS.filter((b) => b.id !== row.bot.id).map((b) => league.headToHead[row.bot.id][b.id]);
  ok(cells.reduce((n, c) => n + c.played, 0) === row.played, 'matrix played sums');
  ok(cells.reduce((n, c) => n + c.points, 0) === row.points, 'matrix points sum to league points');
  ok(cells.reduce((n, c) => n + c.wins, 0) === row.wins, 'matrix wins sum');
}
ok(league.rows.every((r, i) => i === 0 || league.rows[i - 1].points >= r.points), 'sorted by points');

// Version comparison: identical opponents/seeds, changed orders are real.
const cmp = compareBotVersions(botById('taktik-1'), botById('regret-3'),
  ['sprint', 'marge', 'zufall-fix'].map(botById),
  Array.from({ length: 16 }, (_, i) => `compare-${i + 1}`));
ok(cmp.duelsEach === 48 && cmp.ordersCompared === 2880, 'version lab: 3 opponents x 16 seeds = 48 duels');
ok(cmp.regretX >= 0 && cmp.regretY >= 0, 'regret totals audited');
ok(cmp.difference === cmp.totalY - cmp.totalX, 'difference');
ok(cmp.changedOrders.length > 0, 'some orders changed');
for (const c of cmp.changedOrders) ok(c.outcomeX !== c.outcomeY, 'changed means changed');

// Counterfactual regret: the ex-post optimal bid really would have won, and
// regret is exactly optimal profit minus actual profit, on every order.
for (const seed of ['arena-39', 'arena-7', 'finals-3']) {
  const duel = runDuel(botById('regret-3'), botById('advisor-2'), seed);
  const audit = analyzeDuelRegret(duel);
  ok(audit.orders.length === 60, 'regret audit covers 60 orders');
  ok(audit.regretX === audit.orders.reduce((n, o) => n + o.x.regret, 0), 'regretX total');
  ok(audit.regretY === audit.orders.reduce((n, o) => n + o.y.regret, 0), 'regretY total');
  duel.legs.forEach((leg) => {
    let capA = 24, capB = 24;
    for (const r of leg.records) {
      for (const seat of ['A', 'B']) {
        const cap = seat === 'A' ? capA : capB;
        const optimal = counterfactualOptimalBid(r, seat, cap);
        const entry = regretForOrder(r, seat, cap);
        ok(entry.regret >= 0, 'regret never negative');
        if (optimal !== null) {
          ok(bidProblem(optimal, r, cap) === null, 'optimal bid is legal');
          const oppBid = seat === 'A' ? r.bidB : r.bidA;
          const oppProblem = seat === 'A' ? r.problemB : r.problemA;
          ok(oppProblem !== null || optimal < oppBid || (optimal === oppBid && seat === 'A'),
            'optimal bid would have won');
          ok(entry.optimalProfit === optimal - r.cost, 'optimal profit');
          ok(entry.regret === Math.max(0, entry.optimalProfit - entry.actualProfit), 'regret arithmetic');
        } else ok(entry.regret === 0, 'no winning bid, no regret');
      }
      capA = r.capacityA; capB = r.capacityB;
    }
  });
  const turning = findTurningPoints(duel);
  ok(turning.length === 5 && turning.every((t) => t.swing === t.profit && t.position >= 1 && t.position <= 60),
    'five turning points inside the duel');
  ok(turning.every((t, i) => i === 0 || turning[i - 1].rank >= t.rank), 'turning points ranked');
  for (const t of turning) if (t.leadChange) ok(Math.sign(t.diffBefore) !== Math.sign(t.diffAfter), 'lead change flips sign');
}

// Log JSON export/import round-trip + tamper detection.
const log = runDuel(botById('taktik-2'), botById('sprint'), 'arena-7');
const imported = importDuelLogJson(exportDuelLogJson(log));
ok(imported.verified && imported.log.hash === log.hash, 'export/import verifies');
const tampered = JSON.parse(exportDuelLogJson(log));
tampered.totalX += 100;
ok(!importDuelLogJson(JSON.stringify(tampered)).verified, 'tampered log caught');
ok(!importDuelLogJson('not json').verified, 'garbage rejected');

// Audit trail: sealed-bid commitments verify on reveal, echo re-run matches
// all 60 orders + hash, open-books verdicts explain every win/loss, and a
// tampered log fails the echo audit instead of matching.
for (const seed of ['arena-39', 'arena-7', 'finals-3']) {
  const x = botById('regret-3'), y = botById('advisor-2');
  const duel = runDuel(x, y, seed);
  const trail = auditTrailForDuel(duel, x, y);
  ok(trail.allOk, `audit all checks pass ${seed}`);
  ok(trail.echo.matchedOrders === 60 && trail.echo.totalOrders === 60, 'echo matches 60/60');
  ok(trail.echo.hashMatch && trail.echo.echoHash === duel.hash, 'echo hash matches');
  ok(trail.seatsSwapped && trail.capacityReset, 'seat swap + capacity reset audited');
  ok(trail.openBooks.length === 60 && trail.sealsVerified === 60, '60 sealed orders verify');
  for (const books of trail.openBooks) {
    ok(books.verdictA.length > 0 && books.verdictB.length > 0 && books.headline.length > 0, 'verdicts stated');
    ok(/^[0-9a-f]{8}$/.test(books.commitmentA) && /^[0-9a-f]{8}$/.test(books.commitmentB), 'commitment shape');
  }
  const first = duel.legs[0].records[0];
  const fields = { seed: duel.seed, leg: 1, index: 0, seat: 'A', botId: duel.botX, bid: first.bidA };
  ok(verifySealedBid(sealBidCommitment(fields), fields), 'seal verifies');
  ok(!verifySealedBid(sealBidCommitment(fields), { ...fields, bid: (first.bidA ?? 0) + 1 }), 'changed bid breaks seal');
  const tamperedDuel = JSON.parse(JSON.stringify(duel));
  tamperedDuel.legs[0].records[0].bidA = (tamperedDuel.legs[0].records[0].bidA ?? 0) + 1;
  const echo = echoVerifyDuel(tamperedDuel, x, y);
  ok(!echo.hashMatch && echo.matchedOrders < 60, 'tampered duel fails echo audit');
}
// Open-books verdicts cover tie / only-valid / nobody across many duels.
let sawTieVerdict = false, sawOnlyValid = false, sawNobody = false;
for (let s2 = 0; s2 < 30; s2++) {
  const duel = runDuel(botById('sprint'), botById('zufall-fix'), `audit-${s2}`);
  for (const leg of duel.legs) for (const r of leg.records) {
    const books = openBooksForOrder(duel, r);
    if (books.headline === 'tie → Seat A') { sawTieVerdict = true; ok(books.verdictA.includes('won the tie'), 'tie verdict'); }
    if (books.headline === 'only valid bid') sawOnlyValid = true;
    if (books.headline === 'no valid bid') { sawNobody = true; ok(r.winnerSeat === null, 'nobody verdict'); }
  }
}
ok(sawTieVerdict && sawOnlyValid && sawNobody, 'tie/only-valid/nobody verdicts exercised');

console.log(`ALL TESTS PASSED (${checks} checks)`);
console.log('Sample duel taktik-2 vs sprint seed arena-7:', log.totalX, '-', log.totalY, 'hash', log.hash);
console.log('League:', league.rows.map((r) => `${r.bot.name} ${r.bot.version} ${r.points}pts avg ${r.avgScore.toFixed(1)}`).join(' | '));
console.log(`Compare Taktik 1.0 -> Regret 3.0: ${cmp.totalX} -> ${cmp.totalY} (diff ${cmp.difference >= 0 ? '+' : ''}${cmp.difference}), ${cmp.changedOrders.length} changed orders, regret ${cmp.regretX} -> ${cmp.regretY}`);
