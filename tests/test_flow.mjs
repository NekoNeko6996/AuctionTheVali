// Chạy: node tests/test_flow.mjs   (mặc định trỏ tới http://127.0.0.1:8080/api.php)
// Đổi địa chỉ: đặt biến môi trường ATV_BASE, ví dụ ATV_BASE=http://127.0.0.1:8000/api.php
const BASE = process.env.ATV_BASE || 'http://127.0.0.1:8080/api.php';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const toks = Array.from({length: 5}, () => Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2,'0')).join(''));

async function call(action, body, token, method = 'POST', query = {}) {
  const qs = new URLSearchParams({ action, ...query }).toString();
  const res = await fetch(`${BASE}?${qs}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Player-Token': token } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  let data; try { data = await res.json(); } catch { data = { parseError: await res.text() }; }
  return { status: res.status, data };
}
const state = (code, i) => call('state', null, toks[i], 'GET', { code });
const act = (action, code, i, extra = {}) => call(action, { code, ...extra }, toks[i]);
const assert = (cond, msg) => { if (!cond) { console.error('ASSERT FAIL:', msg); process.exitCode = 1; throw new Error(msg); } console.log('OK', msg); };

// Kiểm tra dữ liệu gợi ý/định giá mà máy chủ gửi cho người xem không rò rỉ thông tin ẩn.
function validateKnowledge(d) {
  const me = d.me; const board = d.game && d.game.board;
  if (!board || !Array.isArray(me.knownItems)) return;
  const items = board.items || [];
  const qcells = board.qualityCells || [];
  for (const k of me.knownItems) {
    const b = items.find(x => x.idx === k.idx);
    if (k.kind === 'full') {
      assert(k.full === true && !!k.typeId && k.price > 0 && k.min === k.price && k.max === k.price, 'full hint reveals exact item + single price');
      assert(b && b.full === true && b.typeId === k.typeId && b.price === k.price, 'full hint renders icon + price on board');
    } else if (k.kind === 'line') {
      assert(!k.typeId && b && !b.typeId && !b.category && !b.full, 'line hint only shows footprint, never leaks item id/icon');
      assert(b && b.latest === k.latest, 'line tile latest flag matches');
    } else if (k.kind === 'category') {
      assert(!k.typeId && !!k.category, 'category hint exposes category only, no item id');
      assert(b && b.category === k.category && !b.typeId && !b.full, 'category tile carries category icon data, no item icon');
    } else if (k.kind === 'quality') {
      assert(!k.typeId && k.w == null && k.h == null, 'quality-only hint never leaks size or item id');
      assert(qcells.some(q => q.row === k.row && q.col === k.col && q.quality === k.quality), 'quality-only hint has 1x1 quality cell');
      assert(!items.some(x => x.idx === k.idx), 'quality-only hint is not drawn as a footprint tile');
    }
  }
  for (const q of qcells) {
    assert(typeof q.quality === 'string' && q.quality.length > 0 && q.row >= 0 && q.row < 12 && q.col >= 0 && q.col < 10, 'quality cell in bounds with quality color');
    assert(!items.some(b => q.row >= b.row && q.row < b.row + b.h && q.col >= b.col && q.col < b.col + b.w), 'quality cell overlay does not duplicate a footprint tile');
  }
  for (const b of items) {
    if (!b.full && !b.category && b.typeId) assert(false, 'board tile leaks typeId without full info');
    assert(typeof b.latest === 'boolean', 'board tile latest flag');
  }
  const est = me.estimate;
  assert(est.knownMin <= est.knownMax && est.min <= est.max && est.min >= est.bandMin && est.max <= est.bandMax, 'estimate bounds valid and clamped to band');
  const lastHint = me.hints && me.hints.length ? me.hints[me.hints.length - 1] : null;
  assert(Array.isArray(me.latestTargets), 'latestTargets present');
  if (lastHint) assert(me.latestTargets.length === lastHint.targetCount, 'latestTargets matches latest hint target count');
}

const names = ['An', 'Bình', 'Chi', 'Dũng', 'Em'];
let r = await call('create', { name: names[0], levelId: 1 }, toks[0]);
assert(r.status === 200 && r.data.ok, 'create room ' + JSON.stringify(r));
const code = r.data.code;
for (let i = 1; i < 4; i++) {
  r = await call('join', { name: names[i], code }, toks[i]);
  assert(r.status === 200 && r.data.ok, `join ${names[i]} (${code})`);
}
r = await call('join', { name: names[4], code }, toks[4]);
assert(r.status === 409, '5th player rejected: ' + r.data.error);
r = await call('join', { name: 'An', code }, toks[4]);
assert(r.status === 409, 'duplicate name rejected: ' + r.data.error);

let s = await state(code, 0);
assert(s.data.players.length === 4 && s.data.room.status === 'lobby' && s.data.me.isHost, 'lobby state 4 players, host');
r = await act('start', code, 1);
assert(r.status === 403, 'non-host cannot start');
r = await act('start', code, 0);
assert(r.status === 200, 'host starts game');
s = await state(code, 0);
assert(s.data.game.phase === 'hint_buy' && s.data.game.round === 1, 'round 1 hint_buy');
assert(s.data.me.credits === 500000000 - 5000000, 'entry fee deducted: ' + s.data.me.credits);
assert(s.data.game.hintBuy.candidates.length === 3, '3 hint candidates');
assert(s.data.me.estimate.min === 10000000 && s.data.me.estimate.max === 15000000, 'initial estimate = band ' + JSON.stringify(s.data.me.estimate));
let stage = s.data.game.stageKey;
const cand = s.data.game.hintBuy.candidates[0];
r = await act('buyHint', code, 0, { hintId: cand.id, stageKey: stage });
assert(r.status === 200 && r.data.ok, 'p1 buys hint');
r = await act('buyHint', code, 0, { hintId: s.data.game.hintBuy.candidates[1].id, stageKey: stage });
assert(r.status === 409, 'second hint purchase in round rejected: ' + r.data.error);
s = await state(code, 0);
assert(s.data.me.credits === 500000000 - 5000000 - 1000000, 'hint cost deducted');
assert(s.data.me.hints.length === 1 && s.data.game.hintBuy.bought, 'hint in log');
validateKnowledge(s.data);
const s2 = await state(code, 1);
assert(s2.data.me.hints.length === 0 && s2.data.me.credits === 500000000 - 5000000, 'other player does not see bought hint');
for (let i = 0; i < 4; i++) {
  r = await act('continue', code, i, { stageKey: stage });
  assert(r.status === 200, `continue p${i+1}`);
}
s = await state(code, 0);
assert(s.data.game.phase === 'public' && s.data.game.publicHint, 'phase public with public hint');
assert(s.data.me.hints.length === 2, 'p1 has bought + public hint');
validateKnowledge(s.data);
stage = s.data.game.stageKey;
for (let i = 0; i < 4; i++) await act('continue', code, i, { stageKey: stage });
s = await state(code, 0);
assert(s.data.game.phase === 'auction' && s.data.game.auction.lots.length === 3, 'phase auction with 3 lots');
stage = s.data.game.stageKey;

// Hint auction bidding + escrow/refund
r = await act('bidLot', code, 0, { lotId: 'lot_1', stageKey: stage });
assert(r.status === 200 && r.data.amount === 1000000, 'p1 bids lot1 1M');
let before = await state(code, 0);
assert(before.data.me.credits === 500000000 - 5000000 - 1000000 - 1000000, 'p1 credits escrow 1M: ' + before.data.me.credits);
r = await act('bidLot', code, 1, { lotId: 'lot_1', stageKey: stage });
assert(r.status === 200 && r.data.amount === 1500000, 'p2 outbids lot1 1.5M');
let a1 = await state(code, 0); let a2 = await state(code, 1);
assert(a1.data.me.credits === 500000000 - 5000000 - 1000000, 'p1 refunded after outbid: ' + a1.data.me.credits);
assert(a2.data.me.credits === 500000000 - 5000000 - 1500000, 'p2 escrow 1.5M: ' + a2.data.me.credits);
assert(a1.data.game.auction.lots[0].isLeader === false && a2.data.game.auction.lots[0].isLeader === true, 'leader flags');
// p3 leads lot2 and lot3 (multi-lot with sufficient credits)
r = await act('bidLot', code, 2, { lotId: 'lot_2', stageKey: stage });
assert(r.status === 200 && r.data.amount === 1000000, 'p3 bids lot2');
r = await act('bidLot', code, 2, { lotId: 'lot_3', stageKey: stage });
assert(r.status === 200 && r.data.amount === 1000000, 'p3 bids lot3');
let a3 = await state(code, 2);
assert(a3.data.me.credits === 500000000 - 5000000 - 2000000, 'p3 escrow 2M total');
const beforeHints3 = a3.data.me.hints.length;
const beforeHints4 = (await state(code, 3)).data.me.hints.length;
// Anti-snipe (hint auction): a bid in the last 3s extends the shared phase by 5s.
let preAuc = await state(code, 3);
const aucEnds0 = preAuc.data.game.phaseEndsAt;
const waitAuc = Math.max(0, aucEnds0 - preAuc.data.serverNow - 1800);
console.log('waiting into hint auction last 3s:', waitAuc, 'ms');
await sleep(waitAuc);
r = await act('bidLot', code, 3, { lotId: 'lot_2', stageKey: stage });
assert(r.status === 200 && r.data.amount === 1500000, 'p4 late bid lot2 1.5M');
assert(r.data.extended === true && r.data.extensions === 1 && r.data.endsAt === aucEnds0 + 5000, 'hint auction extended +5s: ' + JSON.stringify(r.data));
let extAuc = await state(code, 0);
assert(extAuc.data.game.phase === 'auction' && extAuc.data.game.auction.extensions === 1 && extAuc.data.game.phaseEndsAt === aucEnds0 + 5000, 'hint auction extension reflected in state');
for (let i = 0; i < 4; i++) await act('continue', code, i, { stageKey: stage });
let after = await state(code, 2);
assert(after.data.game.phase === 'hint_buy' && after.data.game.round === 2, 'next round hint_buy after auction');
assert(after.data.me.hints.length === beforeHints3 + 1, 'p3 got 1 auction hint (lot3): ' + after.data.me.hints.length);
const afterP4 = await state(code, 3);
assert(afterP4.data.me.hints.length === beforeHints4 + 1 && afterP4.data.me.stats.auctionCost === 1500000, 'p4 got 1 auction hint (lot2) and paid 1.5M');
const afterP3 = after;
assert(afterP3.data.me.stats.auctionCost === 1000000, 'p3 pays 1M for lot3 after refund on lot2');
let b1 = await state(code, 0);
assert(b1.data.me.hints.length === 2, 'p1 got no extra auction hint');
// Round 2: skip hint buy
for (let i = 0; i < 4; i++) await act('continue', code, i, { stageKey: after.data.game.stageKey });
s = await state(code, 1);
assert(s.data.game.phase === 'public' && s.data.game.early.available, 'round 2 public, early available');
assert(s.data.game.early.feeNow === 4000000 && s.data.game.early.hintsNow === 3, 'early fee/hints round 2');
validateKnowledge(s.data);
stage = s.data.game.stageKey;
let oldStage = stage;
const hintsBefore2 = s.data.me.hints.length;
// race for early: p2 and p3 concurrently
const [e1, e2] = await Promise.all([
  act('early', code, 1, { stageKey: stage }),
  act('early', code, 2, { stageKey: stage }),
]);
const winners = [e1, e2].filter(x => x.status === 200);
const losers = [e1, e2].filter(x => x.status === 409);
assert(winners.length === 1 && losers.length === 1, `early auction atomic: one success one 409 (${e1.status}, ${e2.status})`);
const earlyBy = e1.status === 200 ? 1 : 2;
s = await state(code, earlyBy);
assert(s.data.game.early.used && s.data.game.early.byId === (earlyBy === 1 ? 'p2' : 'p3'), 'early flagged used by winner');
assert(s.data.me.hints.length === hintsBefore2 + 3, 'early triggerer got 3 private hints');
validateKnowledge(s.data);
const other = earlyBy === 1 ? 2 : 1;
let so = await state(code, other);
assert(so.data.me.hints.length < hintsBefore2 + 3, 'other player did not get private early hints');
// bidding in auction after early rejected
r = await act('early', code, 0, { stageKey: oldStage });
assert(r.status === 409, 'second early trigger rejected');
// wait cut then final
await sleep(3200);
s = await state(code, 0);
assert(s.data.game.phase === 'final', 'entered final after early cut: ' + s.data.game.phase);
stage = s.data.game.stageKey;
console.log('final info', s.data.game.final.startPrice, s.data.game.final.increment, s.data.game.final.minNext);
const credits0 = s.data.me.credits;
// invalid low bid
r = await act('finalBid', code, 0, { amount: 3999999, stageKey: stage });
assert(r.status === 409 && r.data.error, 'below opening rejected: ' + r.data.error);
// valid p1 bid 4M
r = await act('finalBid', code, 0, { amount: 4000000, stageKey: stage });
assert(r.status === 200 && r.data.extended === false, 'p1 bids 4M');
// concurrent p2/p3 both bid 4.5M -> exactly one succeeds
const [bA, bB] = await Promise.all([
  act('finalBid', code, 1, { amount: 4500000, stageKey: stage }),
  act('finalBid', code, 2, { amount: 4500000, stageKey: stage }),
]);
assert([bA.status, bB.status].sort().join(',') === '200,409', `concurrent final bids atomic: ${bA.status},${bB.status}`);
const leader = bA.status === 200 ? 1 : 2;
const loser = leader === 1 ? 2 : 1;
s = await state(code, leader);
assert(s.data.game.final.highestBid === 4500000 && s.data.game.final.isLeader, 'leader is highest bidder');
// leader cannot bid again
r = await act('finalBid', code, leader, { amount: 5000000, stageKey: stage });
assert(r.status === 409, 'leader cannot raise own bid');
// loser bids 5M then 6M by other? p1 bids 5M (previous p1 bid was 4M, can bid again)
r = await act('finalBid', code, 0, { amount: 5000000, stageKey: stage });
assert(r.status === 200, 'p1 bids 5M');
// over credits check: p4 has ~495M, try 500M > credits
r = await act('finalBid', code, 3, { amount: 500000000, stageKey: stage });
assert(r.status === 409, 'bid above credits rejected: ' + r.data.error);
// Try amount 100M within credits -> becomes leader, placed in the last 3s so it extends +5s
const preFinal = await state(code, 0);
const finalEnds0 = preFinal.data.game.phaseEndsAt;
const waitFinal = Math.max(0, finalEnds0 - preFinal.data.serverNow - 1800);
console.log('waiting into final last 3s:', waitFinal, 'ms');
await sleep(waitFinal);
r = await act('finalBid', code, 3, { amount: 100000000, stageKey: stage });
assert(r.status === 200, 'p4 bids 100M');
assert(r.data.extended === true && r.data.extensions === 1 && r.data.endsAt === finalEnds0 + 5000, 'final extended +5s: ' + JSON.stringify(r.data));
s = await state(code, 0);
assert(s.data.game.phase === 'final' && s.data.game.final.extensions === 1 && s.data.game.phaseEndsAt === finalEnds0 + 5000, 'final extension reflected in state');
assert(s.data.game.final.bids.length === 4, 'bid log size: ' + s.data.game.final.bids.length);
stage = s.data.game.stageKey;
// Wait for final to end (remaining up to 15s)
console.log('waiting for final countdown...');
let fin = null;
for (let i = 0; i < 80; i++) {
  await sleep(500);
  s = await state(code, 0);
  if (s.data.finished) { fin = s.data.finished; break; }
}
assert(fin, 'game finished');
assert(fin.sold && fin.winnerName === names[3] && fin.winningBid === 100000000, `winner ${fin.winnerName} at ${fin.winningBid}`);
const winRow = fin.players.find(p => p.name === names[3]);
console.log('settlement', JSON.stringify(fin.players, null, 1));
assert(winRow.isWinner && winRow.winningBid === 100000000 && winRow.valueWon === fin.boxValue, 'winner settlement values');
const winExpenses = 5000000 + 1500000; // entry fee + lot2 auction hint bought in round 1
assert(winRow.auctionCost === 1500000 && winRow.totalExpenses === winExpenses && winRow.net === fin.boxValue - 100000000 - winExpenses, 'winner net calculation');
const p3row = fin.players.find(p => p.name === names[2]);
console.log('p3 row', p3row);
// rematch host
r = await act('rematch', code, 0);
assert(r.status === 200, 'host rematch');
s = await state(code, 0);
assert(s.data.room.status === 'playing' && s.data.game.round === 1 && s.data.me.credits === 495000000 && s.data.me.hints.length === 0, 'rematch resets game');
// toLobby is not allowed during playing
r = await act('toLobby', code, 0);
assert(r.status === 409, 'toLobby rejected while playing');
console.log('ALL TESTS PASSED');
