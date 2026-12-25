# botarena-makefun-1223

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/KyoruuR/botarena-makefun-1223/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/KyoruuR/botarena-makefun-1223/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena v6** — a replayable duel arena for autonomous bots: **12 built-in
bots, a 528-duel round-robin league (31,680 orders), a head-to-head matrix, a
48-duel version lab (2,880 orders compared) and regret-aware replay**. Two bot
strategies bid sealed bids on delivery orders; you watch the duel live, replay
a loss order by order from its seed with the ex-post optimal bid and regret on
every order, and compare two versions of your bot on identical tasks. Fully
offline, no build step, no network requests.

## The duel rules (exactly as implemented)

- A duel is **30 delivery orders**. Each needs **1–5 capacity units** and pays at
  most a **price ceiling of 8–28 points**.
- Each bot starts with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their own
  remaining capacity, and hand in one hidden whole-number bid, or pass.
- A bid is valid only **above the bot's cost (3 points per capacity unit)**, **not
  above the ceiling**, and with **enough capacity left**.
- The **lowest valid bid wins**; on equal bids **Seat A has priority** (fixed, and
  shown on screen). The winner spends the capacity and earns **bid − cost**.
- An order with **no valid bid goes to nobody**.
- The same order sequence is played **twice with the seats swapped**, each bot
  starting again with 24 capacity. The higher total score wins; equal totals draw.

**Determinism:** the same seed and the same two bots always produce exactly the
same duel log. The seed and a short hash of the log are shown large on the Arena
and Replay screens.

## Screens

1. **Arena / live duel** — pick bot X, bot Y and a seed; play, pause, step forward
   and back through all 60 orders with both bids, the winner, capacity left and
   running score visible.
2. **Replay** — reopen any finished duel from its seed and scrub through every
   order (◆ turning-point markers on the scrubber), with a plain-language
   reason why each order was won, lost, or went to nobody, plus the
   counterfactual audit: the ex-post optimal bid and regret for both bots on
   the current order and duel regret totals over all 60 orders.
3. **Leaderboard** — round-robin of all 12 built-in bots (66 pairs × 8 seeds =
   528 duels, both seat orders inside each duel), with wins/draws/losses,
   league points (3 per win, 1 per draw), average score, and a 12×12
   head-to-head matrix of league points against every other bot.
4. **Version lab** — run version X and version Y against the same three
   opponents on the same 16 seeds (48 duels each, 2,880 orders); see the total
   difference, counterfactual regret totals, and every order where the result
   changed.
5. **Developer** — the bot interface, a no-code bot builder, and JSON export /
   import of a full duel log (import re-runs the seed and verifies the hash).

Built-in bots (12): **Sprint** (bids low to win volume), **Marge** (bids for
margin), **Taktik 1.0 / 2.0** (prices capacity by scarcity), **Zufall-fix**
(seeded pseudo-random, still perfectly replayable), **Sparfuchs** (capacity
hoarder), **Regret 3.0** (regret-aware: scores every legal bid by expected
regret against a modelled opponent, capacity shadow-priced), **Advisor 2.1**
(exact dynamic programming over orders × capacity), **Counter 1.4**
(counterfactual undercutter), **Endgame 1.2**, **Volume 2.0** and
**Precision 4.0** (profit-per-unit floor).

## Run it

```sh
node serve.ts          # serves game/ on http://localhost:8080
```

Then open http://localhost:8080 in desktop Chrome. Any static file server works;
there is no build step and the app makes no network requests.

Entry program (what the grader runs) and tests:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # writes game/, screenshots/, dossier.json
node test/engine.test.mjs                             # rules + determinism proof
```

## The bot interface

A bot is a JavaScript function that receives the visible state — only what the
rules let it see — and returns a whole-number bid, or `null` to pass:

```js
import { defineBot } from './src/bot-interface.js';

export const myBot = defineBot({
  id: 'my-bot', name: 'MyBot', version: '1.0',
  blurb: 'Asks cost + half the headroom.',
  color: '#ff7e7e',
  bid: (s) => {
    // s = { orderIndex, ordersLeft, size, ceiling,
    //       cost, capacityLeft, seat, leg, random }
    if (s.size > s.capacityLeft) return null; // pass
    if (s.ceiling <= s.cost) return null;     // no legal bid exists
    return Math.min(s.ceiling,
      s.cost + Math.ceil(0.5 * (s.ceiling - s.cost)));
  },
});
```

### How to add a bot

1. Copy any bot in `game/src/bot-interface.js` and change the strategy in `bid()`.
2. Add it to `BUILT_IN_BOTS` — it appears in the Arena, Replay, Leaderboard and
   version comparison at once.
3. Use `s.random()` for randomness: the stream is seeded per duel/bot/order, so
   your bot still replays exactly.
4. Compare it against the previous version on identical seeds before shipping.

## Duel log JSON

`exportDuelLogJson(log)` / `importDuelLogJson(text)` in
`game/src/duel-log-json.js`. A log carries the seed, both bot ids, all 30 orders,
both legs and the log hash. Import re-simulates the duel from the seed and
compares hashes, so an edited log is caught.

## Layout

- `game/index.html` + `game/src/style.css` — the five screens.
- `game/src/duel-engine.js` — seeded orders, sealed-bid resolution, log hash,
  order explanations.
- `game/src/bot-interface.js` — the bot contract and the built-in bots.
- `game/src/league-and-compare.js` — round-robin leaderboard, version comparison.
- `game/src/duel-log-json.js` — log export/import with verification.
- `game/src/arena-ui.js` — screen rendering and controls (all engine-driven).
- `main.ts`, `vendor/makefun-game.ts` — dossier hand-in for the bounty grader.
- `test/engine.test.mjs` — rules, determinism, leaderboard and log tests.

Original work, no third-party libraries. MIT license (see `LICENSE`).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
