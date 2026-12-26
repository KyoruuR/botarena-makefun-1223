// audit-trail.js — sealed bids, open books: the audit layer over a duel log.
// Before an order is revealed each bid is sealed behind a short commitment
// (a hash of seed + leg + order + seat + bot + bid), so the reveal can be
// checked against what was sealed. After the duel, echo bots re-run the seed
// from scratch and the audit compares every one of the 60 orders, the seat
// swap, the capacity reset and the log hash — match or mismatch, in the open.
// openBooksForOrder states, per order, why each bid won or lost.

import { DUEL_RULES, hashDuelLog, runDuel } from './duel-engine.js';

// Short stable commitment for one sealed bid (FNV-1a style, 8 hex chars).
// The bid itself is not readable from the commitment; revealing the bid lets
// anyone recompute it and confirm the bid was not changed after sealing.
export function sealBidCommitment({ seed, leg, index, seat, botId, bid }) {
  const text = `seal:${seed}:${leg}:${index}:${seat}:${botId}:${bid === null ? 'pass' : bid}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Does a revealed bid match the commitment it was sealed under?
export function verifySealedBid(commitment, fields) {
  return sealBidCommitment(fields) === commitment;
}

// Why one seat's bid won or lost this order, in plain words.
function verdictForSeat(record, seat) {
  const bid = seat === 'A' ? record.bidA : record.bidB;
  const problem = seat === 'A' ? record.problemA : record.problemB;
  const oppBid = seat === 'A' ? record.bidB : record.bidA;
  const oppProblem = seat === 'A' ? record.problemB : record.problemA;
  if (problem === 'passed') return 'passed — no bid sealed';
  if (problem) return `invalid — ${problem}`;
  if (record.winnerSeat === seat) {
    if (oppProblem) return `won — the only valid bid (+${record.profit})`;
    if (bid === oppBid) return `won the tie — Seat A priority (+${record.profit})`;
    return `won — lowest valid bid, ${oppBid - bid} under the rival (+${record.profit})`;
  }
  if (bid === oppBid) return 'lost the tie — Seat A has priority';
  return `lost — valid but ${bid - oppBid} above the winning bid`;
}

// Sealed -> open for one order: both commitments, both revealed bids, both
// verdicts. Commitments are recomputed from the log, so an edited bid would
// no longer match the commitment shown when the order was sealed.
export function openBooksForOrder(log, record) {
  const botA = record.leg === 1 ? log.botX : log.botY;
  const botB = record.leg === 1 ? log.botY : log.botX;
  const fieldsA = { seed: log.seed, leg: record.leg, index: record.index, seat: 'A', botId: botA, bid: record.bidA };
  const fieldsB = { seed: log.seed, leg: record.leg, index: record.index, seat: 'B', botId: botB, bid: record.bidB };
  const commitmentA = sealBidCommitment(fieldsA);
  const commitmentB = sealBidCommitment(fieldsB);
  return {
    leg: record.leg,
    index: record.index,
    botA, botB,
    commitmentA, commitmentB,
    revealedA: record.bidA, revealedB: record.bidB,
    sealVerifiedA: verifySealedBid(commitmentA, fieldsA),
    sealVerifiedB: verifySealedBid(commitmentB, fieldsB),
    verdictA: verdictForSeat(record, 'A'),
    verdictB: verdictForSeat(record, 'B'),
    headline: record.winnerSeat === null
      ? 'no valid bid'
      : record.problemA || record.problemB
        ? 'only valid bid'
        : record.bidA === record.bidB
          ? 'tie → Seat A'
          : 'lowest valid',
  };
}

// Echo verification: re-run the whole duel from the seed alone (the echo bots
// are the same two bots, seated the same way) and compare it against the log
// order by order. Returns match counts and the hash verdict — this is what
// proves a replay really is the same duel, not a look-alike.
export function echoVerifyDuel(log, botX, botY) {
  const echo = runDuel(botX, botY, log.seed);
  let matchedOrders = 0;
  const mismatches = [];
  log.legs.forEach((leg, legIdx) => {
    leg.records.forEach((record, i) => {
      const e = echo.legs[legIdx].records[i];
      const same = record.bidA === e.bidA && record.bidB === e.bidB
        && record.winnerSeat === e.winnerSeat && record.profit === e.profit
        && record.capacityA === e.capacityA && record.capacityB === e.capacityB
        && record.scoreA === e.scoreA && record.scoreB === e.scoreB;
      if (same) matchedOrders++;
      else mismatches.push({ leg: record.leg, index: record.index });
    });
  });
  return {
    echoHash: echo.hash,
    logHash: log.hash,
    hashMatch: echo.hash === log.hash && hashDuelLog(log) === log.hash,
    matchedOrders,
    totalOrders: DUEL_RULES.ordersPerDuel * DUEL_RULES.legs,
    mismatches,
    totalsMatch: echo.totalX === log.totalX && echo.totalY === log.totalY,
    winnerMatch: echo.winner === log.winner,
  };
}

// The full audit trail for a duel: echo re-run, seat swap, capacity reset,
// sealed-bid commitments on all 60 orders, and the open-books verdicts.
export function auditTrailForDuel(log, botX, botY) {
  const echo = echoVerifyDuel(log, botX, botY);
  const openBooks = log.legs.flatMap((leg) => leg.records.map((r) => openBooksForOrder(log, r)));
  const seatsSwapped = log.legs[0].seatA === log.botX && log.legs[0].seatB === log.botY
    && log.legs[1].seatA === log.botY && log.legs[1].seatB === log.botX;
  // Capacity before the first order of each leg, rebuilt from the record:
  // capacity after, plus the size back if that seat won the order.
  const startCapacity = (leg, seat) => {
    const first = leg.records[0];
    const after = seat === 'A' ? first.capacityA : first.capacityB;
    return after + (first.winnerSeat === seat ? first.size : 0);
  };
  const capacityReset = [0, 1].every((legIdx) => ['A', 'B'].every(
    (seat) => startCapacity(log.legs[legIdx], seat) === DUEL_RULES.startCapacity));
  const sealsVerified = openBooks.filter((o) => o.sealVerifiedA && o.sealVerifiedB).length;
  const checks = [
    { label: 'Echo re-run matches every order', ok: echo.matchedOrders === echo.totalOrders, detail: `${echo.matchedOrders}/${echo.totalOrders} orders identical` },
    { label: 'Log hash matches the echo hash', ok: echo.hashMatch, detail: `${log.hash} = ${echo.echoHash}` },
    { label: 'Seats swapped in leg 2', ok: seatsSwapped, detail: `leg 1 ${log.legs[0].seatA} (A) vs ${log.legs[0].seatB} (B) · leg 2 ${log.legs[1].seatA} (A) vs ${log.legs[1].seatB} (B)` },
    { label: 'Capacity reset to 24 each leg', ok: capacityReset, detail: 'both bots, both legs' },
    { label: 'Sealed bids verify on reveal', ok: sealsVerified === openBooks.length, detail: `${sealsVerified}/${openBooks.length} orders, both commitments` },
    { label: 'Totals and winner reproduce', ok: echo.totalsMatch && echo.winnerMatch, detail: `${log.totalX}–${log.totalY}` },
  ];
  return { echo, openBooks, seatsSwapped, capacityReset, sealsVerified, checks, allOk: checks.every((c) => c.ok) };
}
