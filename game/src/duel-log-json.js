// duel-log-json.js — export a full duel log as JSON, import it back, and verify it.
// An exported log carries the seed, both bot ids, every order, both legs (the second
// with seats swapped) and a short hash. Importing re-runs the duel from the seed with
// the named built-in bots and compares hashes, so a tampered or stale log is caught.

import { hashDuelLog, runDuel } from './duel-engine.js';
import { botById } from './bot-interface.js';

export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

export function downloadDuelLog(log) {
  const blob = new Blob([exportDuelLogJson(log)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `botarena-${log.botX}-vs-${log.botY}-seed-${log.seed}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// Parse + verify an imported log. Returns { log, verified, problems[] }.
export function importDuelLogJson(text) {
  const problems = [];
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    return { log: null, verified: false, problems: ['That is not valid JSON.'] };
  }
  if (log?.format !== 'botarena-duel/1') problems.push('Missing format "botarena-duel/1".');
  if (!Array.isArray(log?.orders) || log.orders.length !== 30) problems.push('A duel log holds exactly 30 orders.');
  if (!Array.isArray(log?.legs) || log.legs.length !== 2) problems.push('A duel log holds two legs (seats swapped).');
  if (problems.length) return { log: null, verified: false, problems };

  if (hashDuelLog(log) !== log.hash) problems.push('Hash mismatch: the log was edited after it was produced.');

  const botX = botById(log.botX);
  const botY = botById(log.botY);
  if (!botX || !botY) {
    problems.push('Unknown bot id: only built-in bots can be re-simulated for verification.');
  } else {
    const rerun = runDuel(botX, botY, log.seed);
    if (rerun.hash !== log.hash) problems.push('Re-running the seed does not reproduce this log.');
  }
  return { log, verified: problems.length === 0, problems };
}
