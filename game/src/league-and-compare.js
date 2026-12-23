// league-and-compare.js — the round-robin leaderboard and the version comparison.
// Leaderboard: every pair of built-in bots duels on the same set of seeds; each duel
// already plays both seat orders (leg 2 swaps seats, capacity resets to 24). League
// points are 3 per win, 1 per draw. Version comparison: bot X and bot Y face the same
// three opponents on the same seeds, and every order whose result changed is listed.

import { runDuel } from './duel-engine.js';

export function roundRobinLeaderboard(bots, seeds) {
  const table = new Map(bots.map((b) => [b.id, {
    bot: b, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0,
  }]));
  const fixtures = [];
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
      }
    }
  }
  const rows = [...table.values()].map((r) => ({ ...r, avgScore: r.scoreFor / r.played }));
  rows.sort((p, q) => q.points - p.points || q.avgScore - p.avgScore || p.bot.name.localeCompare(q.bot.name));
  return { rows, fixtures, seeds };
}

// Run version X and version Y against the same opponents on the same seeds and
// diff them order by order: an order "changed" when who won it, or the profit
// taken from it by the version under test, differs between the two runs.
export function compareBotVersions(botX, botY, opponents, seeds) {
  const runs = [];
  const changedOrders = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0, drawsX = 0, drawsY = 0;

  for (const opponent of opponents) {
    for (const seed of seeds) {
      const logX = runDuel(botX, opponent, seed);
      const logY = runDuel(botY, opponent, seed);
      runs.push({ opponent, seed, logX, logY });
      totalX += logX.totalX; totalY += logY.totalX;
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
    winsX, winsY, drawsX, drawsY,
    duelsEach: opponents.length * seeds.length,
  };
}
