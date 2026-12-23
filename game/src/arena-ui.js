// arena-ui.js — the five BotArena screens, all driven by the real duel engine:
// Arena (live duel, play/pause/step), Replay (reopen a duel from its seed and step
// order by order with the reason each order was won or lost), Leaderboard
// (round-robin), Version comparison (same opponents, same seeds, changed orders),
// and Developer (bot interface, custom bot builder, duel-log JSON export/import).
// Screenshot scenes: ?shot=arena|replay|league|compare&seed=<seed>&at=<orders shown>

import { DUEL_RULES, explainOrder, runDuel } from './duel-engine.js';
import { BUILT_IN_BOTS, botById, makeCustomBot } from './bot-interface.js';
import { compareBotVersions, roundRobinLeaderboard } from './league-and-compare.js';
import { downloadDuelLog, exportDuelLogJson, importDuelLogJson } from './duel-log-json.js';

const $ = (id) => document.getElementById(id);
const roster = [...BUILT_IN_BOTS];
const findBot = (id) => roster.find((b) => b.id === id) ?? botById(id);
const botLabel = (b) => `${b.name} ${b.version}`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- shared state ----------
let arenaLog = null, arenaShown = 0, playTimer = null;
let replayLog = null, replayShown = 0;

function fillBotSelect(select, selectedId) {
  select.innerHTML = roster.map((b) => `<option value="${b.id}">${esc(botLabel(b))}</option>`).join('');
  select.value = selectedId;
}
function fillAllSelects() {
  fillBotSelect($('arena-bot-x'), $('arena-bot-x').value || 'sparfuchs');
  fillBotSelect($('arena-bot-y'), $('arena-bot-y').value || 'marge');
  fillBotSelect($('replay-bot-x'), $('replay-bot-x').value || 'sparfuchs');
  fillBotSelect($('replay-bot-y'), $('replay-bot-y').value || 'marge');
  fillBotSelect($('compare-x'), $('compare-x').value || 'taktik-1');
  fillBotSelect($('compare-y'), $('compare-y').value || 'taktik-2');
}

// Flatten a log into its 60 order records with the seat each bot sits in.
function flatRecords(log) {
  return log.legs.flatMap((leg) => leg.records.map((r) => ({ ...r, seatOfX: leg.leg === 1 ? 'A' : 'B' })));
}
// Score/capacity of X and Y after `shown` orders have been revealed.
function stateAfter(log, shown) {
  const records = flatRecords(log);
  let scoreX = 0, scoreY = 0, capX = DUEL_RULES.startCapacity, capY = DUEL_RULES.startCapacity, wonX = 0, wonY = 0;
  for (let i = 0; i < shown; i++) {
    const r = records[i];
    if (r.index === 0 && r.leg === 2) { capX = capY = DUEL_RULES.startCapacity; } // leg 2 resets capacity
    if (r.seatOfX === 'A') { scoreX = r.scoreA + (r.leg === 2 ? log.legs[0].scoreA : 0); scoreY = r.scoreB + (r.leg === 2 ? log.legs[0].scoreB : 0); capX = r.capacityA; capY = r.capacityB; }
    else { scoreX = r.scoreB + log.legs[0].scoreA; scoreY = r.scoreA + log.legs[0].scoreB; capX = r.capacityB; capY = r.capacityA; }
    if (r.winnerBot === log.botX) wonX++; else if (r.winnerBot === log.botY) wonY++;
  }
  return { scoreX, scoreY, capX, capY, wonX, wonY };
}
function nameOfBot(log, which) {
  const bot = findBot(which === 'x' ? log.botX : log.botY);
  return bot ? botLabel(bot) : (which === 'x' ? log.botX : log.botY);
}

// ---------- Arena ----------
function newArenaDuel() {
  stopPlay();
  arenaLog = runDuel(findBot($('arena-bot-x').value), findBot($('arena-bot-y').value), $('arena-seed-input').value.trim() || 'arena-7');
  arenaShown = 0;
  renderArena();
}
function botCardHtml(bot, seatText, score, capacity, won, lastBidText, flash) {
  const cells = Array.from({ length: DUEL_RULES.startCapacity }, (_, i) => `<i class="${i < capacity ? 'full' : ''}"></i>`).join('');
  return `<div class="seat">${seatText}</div>
    <div class="bot-name">${esc(bot.name)} <small>v${esc(bot.version)}</small></div>
    <p class="blurb">${esc(bot.blurb)}</p>
    <div class="score">${score}</div><div class="score-label">POINTS</div>
    <div class="capacity">${cells}</div>
    <div class="cap-label">capacity ${capacity} / ${DUEL_RULES.startCapacity} · orders won ${won}</div>
    <div class="last-bid">${lastBidText}</div>`;
}
function renderArena() {
  const log = arenaLog, records = flatRecords(log);
  const botX = findBot(log.botX), botY = findBot(log.botY);
  const state = stateAfter(log, arenaShown);
  const current = arenaShown > 0 ? records[arenaShown - 1] : null;
  const next = arenaShown < 60 ? records[arenaShown] : null;
  const leg = current ? current.leg : 1;
  const seatOfX = leg === 1 ? 'A' : 'B';

  $('arena-seed').textContent = log.seed;
  $('arena-hash').textContent = log.hash;
  $('arena-progress').textContent = arenaShown === 60
    ? 'Duel complete · 60/60 orders'
    : `Leg ${next.leg} · order ${next.index + 1}/30 · ${arenaShown}/60 revealed`;

  const bidOf = (r, which) => {
    if (!r) return '';
    const seat = which === 'x' ? r.seatOfX : (r.seatOfX === 'A' ? 'B' : 'A');
    const bid = seat === 'A' ? r.bidA : r.bidB;
    const problem = seat === 'A' ? r.problemA : r.problemB;
    if (problem === 'passed') return 'last: passed';
    if (problem) return `last: ${bid} (invalid)`;
    return `last bid: ${bid}${r.winnerBot === (which === 'x' ? log.botX : log.botY) ? ` · won +${r.profit}` : ''}`;
  };
  const cardX = $('card-x'), cardY = $('card-y');
  cardX.style.setProperty('--bot', botX.color); cardY.style.setProperty('--bot', botY.color);
  cardX.className = 'bot-card card' + (current?.winnerBot === log.botX ? ' winner-flash' : '');
  cardY.className = 'bot-card card' + (current?.winnerBot === log.botY ? ' winner-flash' : '');
  cardX.innerHTML = botCardHtml(botX, `SEAT ${seatOfX}${seatOfX === 'A' ? ' · WINS TIES' : ''}`, state.scoreX, state.capX, state.wonX, bidOf(current, 'x'));
  cardY.innerHTML = botCardHtml(botY, `SEAT ${seatOfX === 'A' ? 'B' : 'A'}${seatOfX === 'B' ? ' · WINS TIES' : ''}`, state.scoreY, state.capY, state.wonY, bidOf(current, 'y'));

  const stage = $('order-stage');
  if (!current) {
    stage.innerHTML = `<div class="order-title">SEALED BIDS · LEG 1 · ORDER 1 OF 30</div>
      <div class="size-blocks">${'<i></i>'.repeat(next.size)}</div>
      <div class="order-facts"><div class="fact"><b>${next.size}</b><span>SIZE (UNITS)</span></div>
      <div class="fact"><b>${next.ceiling}</b><span>CEILING</span></div>
      <div class="fact"><b>${next.cost}</b><span>COST (3/UNIT)</span></div></div>
      <p class="sealed">✉ &nbsp;✉</p>
      <p class="explain">Both bots see the size, the ceiling and their own capacity, then hand in a hidden bid. Press <b>Step</b> or <b>Play</b> to reveal both bids at once.</p>`;
  } else {
    const seatName = (seat) => (seat === current.seatOfX ? botX : botY);
    const bidBox = (seat) => {
      const bot = seatName(seat);
      const bid = seat === 'A' ? current.bidA : current.bidB;
      const problem = seat === 'A' ? current.problemA : current.problemB;
      const won = current.winnerSeat === seat;
      const note = problem === 'passed' ? 'passed' : problem ? `invalid — ${esc(problem)}` : won ? `wins · +${current.profit} points` : 'valid, but higher';
      return `<div class="bid-box ${won ? 'won' : ''} ${problem && problem !== 'passed' ? 'invalid' : ''}">
        <div class="who">SEAT ${seat} · ${esc(botLabel(bot)).toUpperCase()}</div>
        <div class="bid">${problem === 'passed' ? 'pass' : bid}</div><div class="note">${note}</div></div>`;
    };
    stage.innerHTML = `<div class="order-title">LEG ${current.leg} ${current.leg === 2 ? '(SEATS SWAPPED)' : ''} · ORDER ${current.index + 1} OF 30</div>
      <div class="size-blocks">${'<i></i>'.repeat(current.size)}</div>
      <div class="order-facts"><div class="fact"><b>${current.size}</b><span>SIZE (UNITS)</span></div>
      <div class="fact"><b>${current.ceiling}</b><span>CEILING</span></div>
      <div class="fact"><b>${current.cost}</b><span>COST (3/UNIT)</span></div></div>
      <div class="bid-row">${bidBox('A')}<div class="versus">vs</div>${bidBox('B')}</div>
      <p class="explain">${esc(explainOrder(current, (w) => nameOfBot(log, w)))}</p>
      ${next ? `<p class="hint">Next: leg ${next.leg} order ${next.index + 1} — size ${next.size}, ceiling ${next.ceiling}, bids sealed ✉</p>` : ''}`;
  }

  $('strip-legend').textContent = `gold = ${botLabel(botX)} won · blue = ${botLabel(botY)} won · grey = nobody · top row leg 1, bottom leg 2 (seats swapped)`;
  $('order-strip').innerHTML = records.map((r, i) => {
    const cls = i >= arenaShown ? '' : r.winnerBot === log.botX ? 'seen-x' : r.winnerBot === log.botY ? 'seen-y' : 'seen-none';
    return `<button class="${cls} ${i === arenaShown - 1 ? 'cursor' : ''}" data-jump="${i + 1}" title="Leg ${r.leg} order ${r.index + 1}: size ${r.size}, ceiling ${r.ceiling}">${r.index + 1}</button>`;
  }).join('');
  $('order-strip').querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => { stopPlay(); arenaShown = Number(b.dataset.jump); renderArena(); }));

  const recent = records.slice(Math.max(0, arenaShown - 3), arenaShown);
  $('arena-log').innerHTML = recent.map((r) => `<li>Leg ${r.leg} #${r.index + 1} (size ${r.size}, ceiling ${r.ceiling}): ${esc(explainOrder(r, (w) => nameOfBot(log, w)))}</li>`).join('')
    || '<li>No orders revealed yet — the bids are sealed.</li>';

  $('arena-result').textContent = arenaShown === 60
    ? (log.winner ? `🏆 ${nameOfBot(log, log.winner === log.botX ? 'x' : 'y')} wins ${Math.max(log.totalX, log.totalY)}–${Math.min(log.totalX, log.totalY)}` : `Draw ${log.totalX}–${log.totalY}`)
    : `Running total ${state.scoreX}–${state.scoreY}`;
}
function stopPlay() { if (playTimer) { clearInterval(playTimer); playTimer = null; $('arena-play').textContent = '▶ Play'; } }
function togglePlay() {
  if (playTimer) { stopPlay(); return; }
  if (arenaShown >= 60) arenaShown = 0;
  $('arena-play').textContent = '⏸ Pause';
  playTimer = setInterval(() => {
    arenaShown = Math.min(60, arenaShown + 1);
    renderArena();
    if (arenaShown >= 60) stopPlay();
  }, Number($('arena-speed').value));
}

// ---------- Replay ----------
function openReplay() {
  replayLog = runDuel(findBot($('replay-bot-x').value), findBot($('replay-bot-y').value), $('replay-seed-input').value.trim() || 'arena-7');
  replayShown = 0;
  renderReplay();
}
function renderReplay() {
  const log = replayLog, records = flatRecords(log);
  const botX = findBot(log.botX), botY = findBot(log.botY);
  $('replay-seed').textContent = log.seed;
  $('replay-hash').textContent = log.hash;
  $('replay-slider').value = replayShown;
  const current = replayShown > 0 ? records[replayShown - 1] : null;
  const state = stateAfter(log, replayShown);
  $('replay-progress').textContent = current ? `Leg ${current.leg} · order ${current.index + 1}/30` : 'Before order 1';
  $('replay-detail').innerHTML = current ? `
    <div class="order-title" style="color:var(--muted);font-weight:800;letter-spacing:2px">WHY THIS ORDER ENDED THIS WAY</div>
    <div class="big-state">
      <div><b>${current.size} units</b><span>SIZE</span></div>
      <div><b>${current.ceiling}</b><span>CEILING</span></div>
      <div><b>${current.cost}</b><span>COST</span></div>
      <div><b>${current.bidA ?? 'pass'} vs ${current.bidB ?? 'pass'}</b><span>SEAT A vs SEAT B BIDS</span></div>
    </div>
    <p class="explain">${esc(explainOrder(current, (w) => nameOfBot(log, w)))}</p>
    <div class="big-state">
      <div><b style="color:${botX.color}">${state.scoreX}</b><span>${esc(botLabel(botX)).toUpperCase()} · CAP ${state.capX}</span></div>
      <div><b style="color:${botY.color}">${state.scoreY}</b><span>${esc(botLabel(botY)).toUpperCase()} · CAP ${state.capY}</span></div>
      <div><b>${log.totalX}–${log.totalY}</b><span>FINAL (BOTH LEGS)</span></div>
    </div>
    <div class="cap-label" style="color:var(--muted)">${esc(botLabel(botX))} capacity ${state.capX}/24 · orders won ${state.wonX}</div>
    <div class="capacity" style="justify-content:flex-start;--bot:${botX.color}">${Array.from({length:24},(_,i)=>`<i class="${i<state.capX?'full':''}"></i>`).join('')}</div>
    <div class="cap-label" style="color:var(--muted)">${esc(botLabel(botY))} capacity ${state.capY}/24 · orders won ${state.wonY}</div>
    <div class="capacity" style="justify-content:flex-start;--bot:${botY.color}">${Array.from({length:24},(_,i)=>`<i class="${i<state.capY?'full':''}"></i>`).join('')}</div>
    <p class="hint">Reopened from seed <b>${esc(log.seed)}</b> alone — no stored state. Log hash <b>${log.hash}</b> proves this is the same duel. Export or import this log as JSON on the Developer tab.</p>`
    : `<p class="explain">Step forward to walk the duel order by order. The same seed and bots always rebuild this exact log — hash <b>${log.hash}</b>.</p>`;

  $('replay-table').innerHTML = `<tr><th>Leg</th><th>#</th><th>Size</th><th>Ceil</th><th>Seat A bid</th><th>Seat B bid</th><th>Winner</th><th>+pts</th><th>Score X–Y</th></tr>`
    + records.map((r, i) => {
      const s = stateAfter(log, i + 1);
      const winner = r.winnerBot ? esc(nameOfBot(log, r.winnerBot === log.botX ? 'x' : 'y')) : 'nobody';
      return `<tr class="${i === replayShown - 1 ? 'cursor' : ''}"><td>${r.leg}</td><td>${r.index + 1}</td><td>${r.size}</td><td>${r.ceiling}</td>
        <td>${r.bidA ?? 'pass'}${r.problemA && r.problemA !== 'passed' ? ' ✗' : ''}</td>
        <td>${r.bidB ?? 'pass'}${r.problemB && r.problemB !== 'passed' ? ' ✗' : ''}</td>
        <td>${winner}</td><td>${r.profit || ''}</td><td>${s.scoreX}–${s.scoreY}</td></tr>`;
    }).join('');
  const cursorRow = $('replay-table').querySelector('tr.cursor');
  if (cursorRow) { const scroller = cursorRow.closest('.table-scroll'); const target = Math.max(0, (replayShown - 1) * 35 - 105); scroller.scrollTop = target; requestAnimationFrame(() => { scroller.scrollTop = target; }); }
}

// ---------- Leaderboard ----------
function runLeague() {
  const base = $('league-seed').value.trim() || 'league';
  const count = Number($('league-count').value);
  const seeds = Array.from({ length: count }, (_, i) => `${base}-${i + 1}`);
  const { rows, fixtures } = roundRobinLeaderboard(roster, seeds);
  const maxAvg = Math.max(...rows.map((r) => r.avgScore));
  $('league-table').innerHTML = `<tr><th>#</th><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>League pts</th><th>Avg score</th><th></th><th>For–against</th></tr>`
    + rows.map((r, i) => `<tr><td class="rank">${i + 1}</td>
      <td><span class="dot" style="background:${r.bot.color}"></span><b>${esc(botLabel(r.bot))}</b></td>
      <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
      <td><b>${r.points}</b></td><td>${r.avgScore.toFixed(1)}</td>
      <td><div class="avg-bar"><i style="width:${Math.round(100 * r.avgScore / maxAvg)}%;background:${r.bot.color}"></i></div></td>
      <td>${r.scoreFor}–${r.scoreAgainst}</td></tr>`).join('');
  $('league-note').textContent = `${fixtures.length} duels (${roster.length} bots, every pair, seeds ${seeds.join(', ')}). Each duel plays the 30 orders twice with seats swapped and capacity reset to 24, so seat priority is shared. Same seed base, same table — every time.`;
}

// ---------- Version comparison ----------
const COMPARE_OPPONENT_IDS = ['sprint', 'marge', 'zufall-fix'];
function runCompare() {
  const botX = findBot($('compare-x').value), botY = findBot($('compare-y').value);
  const opponents = COMPARE_OPPONENT_IDS.map(findBot).filter((b) => b.id !== botX.id && b.id !== botY.id);
  const count = Number($('compare-count').value);
  const seeds = Array.from({ length: count }, (_, i) => `compare-${i + 1}`);
  $('compare-opponents').textContent = opponents.map(botLabel).join(' · ');
  const result = compareBotVersions(botX, botY, opponents, seeds);
  const card = (bot, total, wins, draws) => `<article class="card compare-card" style="--bot:${bot.color}">
    <div class="bot-name">${esc(botLabel(bot))}</div><div class="total">${total}</div>
    <div class="hint">total points over ${result.duelsEach} duels · ${wins} wins · ${draws} draws · avg ${(total / result.duelsEach).toFixed(1)}</div></article>`;
  $('compare-summary').innerHTML = card(botX, result.totalX, result.winsX, result.drawsX)
    + `<div class="card compare-diff"><span class="hint">DIFFERENCE (Y − X)</span>
       <b class="${result.difference >= 0 ? 'pos' : 'neg'}">${result.difference >= 0 ? '+' : ''}${result.difference}</b>
       <span class="hint">same ${opponents.length} opponents<br>same seeds ${seeds.join(', ')}</span></div>`
    + card(botY, result.totalY, result.winsY, result.drawsY);
  $('compare-changed-count').textContent = `${result.changedOrders.length} of ${result.duelsEach * 60} orders changed result`;
  $('compare-table').innerHTML = `<tr><th>Opponent</th><th>Seed</th><th>Leg</th><th>Order</th><th>Size</th><th>Ceil</th><th>${esc(botLabel(botX))} bid → result</th><th>${esc(botLabel(botY))} bid → result</th></tr>`
    + result.changedOrders.slice(0, 60).map((c) => `<tr><td>${esc(botLabel(findBot(c.opponent)))}</td><td>${esc(c.seed)}</td><td>${c.leg}</td><td>${c.index + 1}</td>
      <td>${c.size}</td><td>${c.ceiling}</td><td>${c.bidX ?? 'pass'} → ${esc(c.outcomeX)}</td><td>${c.bidY ?? 'pass'} → ${esc(c.outcomeY)}</td></tr>`).join('')
    + (result.changedOrders.length > 60 ? `<tr><td colspan="8" class="hint">…and ${result.changedOrders.length - 60} more changed orders.</td></tr>` : '');
  $('compare-dev-strip').innerHTML = `<b>Developer:</b> a bot is <code>bid(visibleState) → bid | null</code> — see the Developer tab for the interface, the no-code bot builder, and duel-log JSON <code>exportDuelLogJson</code> / <code>importDuelLogJson</code> with hash verification.`;
}

// ---------- Developer ----------
function wireDeveloper() {
  const sync = () => {
    $('custom-margin-out').textContent = `${$('custom-margin').value}% of headroom`;
    $('custom-minprofit-out').textContent = $('custom-minprofit').value;
    $('custom-maxsize-out').textContent = $('custom-maxsize').value;
  };
  ['custom-margin', 'custom-minprofit', 'custom-maxsize'].forEach((id) => $(id).addEventListener('input', sync));
  sync();
  $('custom-add').addEventListener('click', () => {
    const bot = makeCustomBot({
      name: $('custom-name').value.trim() || 'MyBot',
      marginShare: Number($('custom-margin').value) / 100,
      minProfit: Number($('custom-minprofit').value),
      maxSize: Number($('custom-maxsize').value),
    });
    const existing = roster.findIndex((b) => b.id === bot.id);
    if (existing >= 0) roster[existing] = bot; else roster.push(bot);
    fillAllSelects();
    $('arena-bot-x').value = bot.id;
    showScreen('arena');
    newArenaDuel();
  });
  $('log-export').addEventListener('click', () => downloadDuelLog(arenaLog));
  $('log-copy').addEventListener('click', async () => {
    $('log-text').value = exportDuelLogJson(arenaLog);
    try { await navigator.clipboard.writeText($('log-text').value); setLogStatus('Copied the current duel log JSON.', true); }
    catch { setLogStatus('Log JSON is in the box below — copy it manually.', true); }
  });
  $('log-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) { $('log-text').value = await file.text(); importFromBox(); }
  });
  $('log-import').addEventListener('click', importFromBox);
}
function setLogStatus(text, ok) {
  const el = $('log-status');
  el.textContent = text;
  el.className = ok ? 'ok' : 'err';
}
function importFromBox() {
  const { log, verified, problems } = importDuelLogJson($('log-text').value);
  if (!log) { setLogStatus(problems.join(' '), false); return; }
  setLogStatus(verified
    ? `✓ Verified: re-running seed ${log.seed} reproduces hash ${log.hash}. Opening it in Replay.`
    : `Imported, but verification failed: ${problems.join(' ')}`, verified);
  replayLog = log;
  replayShown = 60;
  $('replay-bot-x').value = log.botX; $('replay-bot-y').value = log.botY;
  $('replay-seed-input').value = log.seed;
  renderReplay();
  showScreen('replay');
}

// ---------- navigation + wiring ----------
function showScreen(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.screen === name));
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showScreen(t.dataset.screen)));

fillAllSelects();
$('arena-new').addEventListener('click', newArenaDuel);
$('arena-bot-x').addEventListener('change', newArenaDuel);
$('arena-bot-y').addEventListener('change', newArenaDuel);
$('arena-step').addEventListener('click', () => { stopPlay(); arenaShown = Math.min(60, arenaShown + 1); renderArena(); });
$('arena-back').addEventListener('click', () => { stopPlay(); arenaShown = Math.max(0, arenaShown - 1); renderArena(); });
$('arena-play').addEventListener('click', togglePlay);
$('replay-open').addEventListener('click', openReplay);
$('replay-step').addEventListener('click', () => { replayShown = Math.min(60, replayShown + 1); renderReplay(); });
$('replay-back').addEventListener('click', () => { replayShown = Math.max(0, replayShown - 1); renderReplay(); });
$('replay-slider').addEventListener('input', (e) => { replayShown = Number(e.target.value); renderReplay(); });
$('league-run').addEventListener('click', runLeague);
$('compare-run').addEventListener('click', runCompare);
$('compare-x').addEventListener('change', runCompare);
$('compare-y').addEventListener('change', runCompare);
wireDeveloper();

// Deterministic screenshot scenes (?shot=...): real engine, fixed seed, fixed cursor.
const params = new URLSearchParams(location.search);
const shotSeed = params.get('seed') || 'arena-7';
$('arena-seed-input').value = shotSeed;
$('replay-seed-input').value = shotSeed;
newArenaDuel();
openReplay();
runLeague();
runCompare();
const shot = params.get('shot');
if (shot === 'arena') { arenaShown = Math.min(60, Number(params.get('at') || 18)); renderArena(); showScreen('arena'); }
else if (shot === 'replay') { replayShown = Math.min(60, Number(params.get('at') || 41)); renderReplay(); showScreen('replay'); }
else if (shot === 'league') showScreen('league');
else if (shot === 'compare') showScreen('compare');
else if (shot === 'developer') showScreen('developer');
