// league-and-compare.js — the round-robin leaderboard and the version comparison.
// Leaderboard: every pair of built-in bots duels on the same set of seeds; each duel
// already plays both seat orders (leg 2 swaps seats, capacity resets to 24). League
// points are 3 per win, 1 per draw. Version comparison: bot X and bot Y face the same
// three opponents on the same seeds, and every order whose result changed is listed.

import { runDuel } from './duel-engine.js';
import { analyzeDuelRegret } from './regret-counterfactual.js';

// The arena's scale, counted not claimed: 12 bots make 66 pairs; at 8 seeds a
// pair the league is 528 duels and 31,680 orders. The version lab runs each
// version against the same 3 opponents on 16 seeds: 48 duels, 2,880 orders.
export const LEAGUE_SEEDS_PER_PAIR = 8;
export const VERSION_LAB_SEEDS = 16;
export function arenaScale(botCount) {
  const pairs = (botCount * (botCount - 1)) / 2;
  const leagueDuels = pairs * LEAGUE_SEEDS_PER_PAIR;
  return {
    bots: botCount, pairs, seedsPerPair: LEAGUE_SEEDS_PER_PAIR,
    leagueDuels, leagueOrders: leagueDuels * 60,
    versionLabDuels: 3 * VERSION_LAB_SEEDS, versionLabOrders: 3 * VERSION_LAB_SEEDS * 60,
  };
}

export function roundRobinLeaderboard(bots, seeds) {
  const table = new Map(bots.map((b) => [b.id, {
    bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0,
  }]));
  const fixtures = [];
  const headToHead = {};
  for (const b of bots) { headToHead[b.id] = {}; for (const o of bots) headToHead[b.id][o.id] = { played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0 }; }
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const seed of seeds) {
        const log = runDuel(bots[i], bots[j], seed);
        fixtures.push(log);
        const a = table.get(bots[i].id), b = table.get(bots[j].id);
        a.played++; b.played++;
        a.scoreFor += log.totalX; a.scoreAgainst += log.totalY;
        b.scoreFor += log.totalY; b.scoreAgainst += log.totalX;
        if (log.winner === bots[i].id) { a.wins++; b.losses++; a.points += 3; }
        else if (log.winner === bots[j].id) { b.wins++; a.losses++; b.points += 3; }
        else { a.draws++; b.draws++; a.points += 1; b.points += 1; }
        const hij = headToHead[bots[i].id][bots[j].id], hji = headToHead[bots[j].id][bots[i].id];
        hij.played++; hji.played++;
        hij.scoreFor += log.totalX; hij.scoreAgainst += log.totalY;
        hji.scoreFor += log.totalY; hji.scoreAgainst += log.totalX;
        if (log.winner === bots[i].id) { hij.wins++; hij.points += 3; hji.losses++; }
        else if (log.winner === bots[j].id) { hji.wins++; hji.points += 3; hij.losses++; }
        else { hij.draws++; hij.points += 1; hji.draws++; hji.points += 1; }
      }
    }
  }
  const rows = [...table.values()].map((r) => ({ ...r, avgScore: r.scoreFor / r.played }));
  rows.sort((p, q) => q.points - p.points || q.avgScore - p.avgScore || p.bot.name.localeCompare(q.bot.name));
  return { rows, fixtures, seeds, headToHead };
}

// Run version X and version Y against the same opponents on the same seeds and
// diff them order by order: an order "changed" when who won it, or the profit
// taken from it by the version under test, differs between the two runs.
export function compareBotVersions(botX, botY, opponents, seeds) {
  const runs = [];
  const changedOrders = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0, drawsX = 0, drawsY = 0, regretX = 0, regretY = 0;

  for (const opponent of opponents) {
    for (const seed of seeds) {
      const logX = runDuel(botX, opponent, seed);
      const logY = runDuel(botY, opponent, seed);
      runs.push({ opponent, seed, logX, logY });
      totalX += logX.totalX; totalY += logY.totalX;
      regretX += analyzeDuelRegret(logX).regretX;
      regretY += analyzeDuelRegret(logY).regretX;
      if (logX.winner === botX.id) winsX++; else if (logX.winner === null) drawsX++;
      if (logY.winner === botY.id) winsY++; else if (logY.winner === null) drawsY++;

      for (let leg = 0; leg < 2; leg++) {
        for (let i = 0; i < 30; i++) {
          const rx = logX.legs[leg].records[i];
          const ry = logY.legs[leg].records[i];
          // The version under test sits in Seat A in leg 1, Seat B in leg 2.
          const seat = leg === 0 ? 'A' : 'B';
          const outcome = (r) => (r.winnerSeat === seat ? `won +${r.profit}` : r.winnerSeat === null ? 'nobody' : 'lost');
          if (outcome(rx) !== outcome(ry)) {
            changedOrders.push({
              opponent: opponent.id, seed: String(seed), leg: leg + 1, index: i,
              size: rx.size, ceiling: rx.ceiling, cost: rx.cost,
              bidX: seat === 'A' ? rx.bidA : rx.bidB,
              bidY: seat === 'A' ? ry.bidA : ry.bidB,
              outcomeX: outcome(rx), outcomeY: outcome(ry),
            });
          }
        }
      }
    }
  }
  return {
    botX, botY, opponents, seeds, runs, changedOrders,
    totalX, totalY, difference: totalY - totalX,
    winsX, winsY, drawsX, drawsY, regretX, regretY,
    duelsEach: opponents.length * seeds.length,
    ordersCompared: opponents.length * seeds.length * 60,
  };
}
