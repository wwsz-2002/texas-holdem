// 机器人互打模拟：无 UI 跑 N 手牌，统计各原型盈亏
// 用法: node scripts/simulate.mjs [手数=2000] [难度=hard] [种子=1]
// 每手 9 人桌，从 10 种原型中轮换选 9 个；每手筹码重置 10000（现金桌口径），
// 盈亏按 bb/100 统计。对手统计跨手累计（与游戏内 opponentStats 一致）。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Cards = require('../src/engine/cards.js');
const Pots = require('../src/engine/pots.js');
const Ai = require('../src/engine/ai.js');

const HANDS = Number(process.argv[2] || 2000);
const DIFFICULTY = process.argv[3] || 'hard';
const SEED = Number(process.argv[4] || 1);
const SMALL_BLIND = 50, BIG_BLIND = 100, STARTING = 10000;
const ARCHETYPES = ['tag', 'lag', 'station', 'balanced', 'nit',
  'maniac', 'trapper', 'power', 'random', 'defender'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);

const blankProfile = () => ({
  preflopAction: 'none', vpip: false, pfr: false,
  postflopBets: 0, postflopRaises: 0, postflopCalls: 0, facedBetThisHand: false
});
const blankStats = () => ({
  hands: 0, vpipHands: 0, pfrHands: 0, threeBetHands: 0,
  postflopBets: 0, postflopRaises: 0, postflopCalls: 0,
  facedBet: 0, foldedToBet: 0, facedCbet: 0, foldedToCbet: 0
});
const statsByArch = Object.fromEntries(ARCHETYPES.map(a => [a, blankStats()]));
const result = Object.fromEntries(ARCHETYPES.map(a => [a, { hands: 0, profit: 0, wins: 0 }]));

function shuffle(deck) {
  const a = deck.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function playHand(handNo) {
  const offset = handNo % ARCHETYPES.length;
  const seats = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => ARCHETYPES[(offset + i) % ARCHETYPES.length]);
  const dealerSeat = handNo % 9;
  const sbSeat = (dealerSeat + 1) % 9;
  const bbSeat = (dealerSeat + 2) % 9;
  const deck = shuffle(Cards.createDeck());
  let deckIdx = 0;
  const players = seats.map((styleKey, id) => ({
    id, styleKey, chips: STARTING, hole: [deck[deckIdx++], deck[deckIdx++]],
    inHand: true, folded: false, allIn: false, streetBet: 0, totalBet: 0
  }));
  const profiles = players.map(blankProfile);
  const stats = players.map(p => statsByArch[p.styleKey]);
  for (const s of stats) s.hands++;

  const st = {
    street: 'preflop', community: [], currentBet: 0, lastRaiseSize: BIG_BLIND,
    preflopRaises: 0, preflopAggressor: -1, lastStreetAggressor: -1, streetBetsCount: 0,
    acted: new Set(), toAct: new Set()
  };
  const postBlind = (seat, amt) => {
    const p = players[seat];
    const pay = Math.min(p.chips, amt);
    p.chips -= pay; p.streetBet += pay; p.totalBet += pay;
    if (p.chips === 0) p.allIn = true;
  };
  postBlind(sbSeat, SMALL_BLIND);
  postBlind(bbSeat, BIG_BLIND);
  st.currentBet = BIG_BLIND;

  const alive = () => players.filter(p => p.inHand && !p.folded);
  const canAct = () => players.filter(p => p.inHand && !p.folded && !p.allIn);
  const totalPot = () => players.reduce((s, p) => s + p.totalBet, 0);
  const boundsOf = p => {
    const toCall = Math.max(0, st.currentBet - p.streetBet);
    const maxTo = p.streetBet + p.chips;
    return {
      toCall, maxTo,
      minRaiseTo: Math.min(maxTo, st.currentBet + st.lastRaiseSize),
      canCheck: toCall === 0, canCall: toCall > 0,
      canRaise: p.chips > toCall && !st.acted.has(p.id)
    };
  };

  function apply(seat, action, amount) {
    const p = players[seat];
    const hp = profiles[seat], os = stats[seat];
    const { toCall, maxTo, minRaiseTo } = boundsOf(p);
    const isCbetSpot = st.street === 'flop' && st.streetBetsCount === 1 &&
      st.lastStreetAggressor === st.preflopAggressor && st.preflopAggressor !== -1;
    if (toCall > 0 && st.street !== 'preflop') {
      os.facedBet++;
      if (action === 'fold') os.foldedToBet++;
      if (isCbetSpot) { os.facedCbet++; if (action === 'fold') os.foldedToCbet++; }
    }
    st.toAct.delete(seat);
    if (action === 'fold') { p.folded = true; return; }
    if (action === 'check') {
      if (toCall > 0) return apply(seat, 'call');
      st.acted.add(seat); return;
    }
    if (action === 'call') {
      const pay = Math.min(p.chips, toCall);
      p.chips -= pay; p.streetBet += pay; p.totalBet += pay;
      if (p.chips === 0) p.allIn = true;
      if (st.street === 'preflop') {
        if (!hp.vpip) { hp.vpip = true; os.vpipHands++; }
        if (hp.preflopAction === 'none') hp.preflopAction = st.preflopRaises === 0 ? 'limp' : 'call';
      } else { hp.postflopCalls++; os.postflopCalls++; }
      st.acted.add(seat); return;
    }
    // raise
    let desiredTo = Math.round(amount);
    if (Number.isNaN(desiredTo)) desiredTo = minRaiseTo;
    desiredTo = Math.max(minRaiseTo, Math.min(maxTo, desiredTo));
    if (desiredTo - p.streetBet <= toCall) return apply(seat, 'call');
    const prevBet = st.currentBet;
    const raiseDelta = desiredTo - prevBet;
    const isFullRaise = raiseDelta >= st.lastRaiseSize;
    p.chips -= desiredTo - p.streetBet;
    p.totalBet += desiredTo - p.streetBet;
    p.streetBet = desiredTo;
    st.currentBet = Math.max(st.currentBet, desiredTo);
    if (p.chips === 0) p.allIn = true;
    if (isFullRaise) {
      st.lastRaiseSize = raiseDelta;
      st.acted.clear(); st.acted.add(seat);
    }
    for (const o of canAct()) {
      if (o.id !== seat && o.streetBet < st.currentBet) st.toAct.add(o.id);
    }
    if (st.street === 'preflop') {
      if (!hp.vpip) { hp.vpip = true; os.vpipHands++; }
      if (!hp.pfr) { hp.pfr = true; os.pfrHands++; }
      st.preflopRaises++;
      st.preflopAggressor = seat;
      if (p.allIn && st.preflopRaises >= 2) hp.preflopAction = 'allin';
      else if (st.preflopRaises === 1) hp.preflopAction = 'open';
      else if (st.preflopRaises === 2) { hp.preflopAction = '3bet'; os.threeBetHands++; }
      else hp.preflopAction = '4bet';
    } else {
      st.streetBetsCount++;
      st.lastStreetAggressor = seat;
      if (prevBet === 0) { hp.postflopBets++; os.postflopBets++; }
      else { hp.postflopRaises++; os.postflopRaises++; }
    }
  }

  function bettingRound(firstSeat) {
    st.toAct = new Set(canAct().map(p => p.id));
    let cursor = firstSeat;
    let guard = 0;
    while (st.toAct.size > 0 && alive().length > 1) {
      if (++guard > 500) throw new Error('betting round guard');
      let seat = -1;
      for (let k = 0; k < 9; k++) {
        const cand = (cursor + k) % 9;
        if (st.toAct.has(cand) && !players[cand].folded && !players[cand].allIn) { seat = cand; break; }
      }
      if (seat === -1) break;
      const p = players[seat];
      const decision = Ai.computeAiDecision({
        player: p, players, community: st.community, street: st.street,
        currentBet: st.currentBet, preflopRaises: st.preflopRaises,
        preflopAggressor: st.preflopAggressor, handProfiles: profiles,
        opponentStats: stats, difficulty: DIFFICULTY,
        dealerSeat, sbSeat, bbSeat, pot: totalPot(), bounds: boundsOf(p), rng
      });
      apply(seat, decision.action, decision.amount);
      cursor = (seat + 1) % 9;
    }
  }

  const streets = ['preflop', 'flop', 'turn', 'river'];
  for (let si = 0; si < streets.length; si++) {
    st.street = streets[si];
    if (si > 0) {
      for (const p of players) p.streetBet = 0;
      st.currentBet = 0; st.lastRaiseSize = BIG_BLIND;
      st.acted.clear(); st.streetBetsCount = 0; st.lastStreetAggressor = -1;
      const deal = si === 1 ? 3 : 1;
      for (let i = 0; i < deal; i++) st.community.push(deck[deckIdx++]);
    }
    if (alive().length <= 1) break;
    if (canAct().length <= 1 && si > 0) {
      // 全下跑马：直接发完公共牌
      while (st.community.length < 5) st.community.push(deck[deckIdx++]);
      break;
    }
    bettingRound(si === 0 ? (bbSeat + 1) % 9 : sbSeat);
    if (alive().length <= 1) break;
    if (canAct().length <= 1) {
      while (st.community.length < 5) st.community.push(deck[deckIdx++]);
      break;
    }
  }

  // 结算
  const payouts = players.map(() => 0);
  if (alive().length === 1) {
    payouts[alive()[0].id] = totalPot();
  } else {
    for (const pot of Pots.computePots(players)) {
      let best = null;
      const scores = pot.eligible.map(id => {
        const ev = Cards.evaluateBestHand([...players[id].hole, ...st.community]);
        if (!best || Cards.compareScores(ev.score, best) > 0) best = ev.score;
        return { id, score: ev.score };
      });
      const winners = scores.filter(s => Cards.compareScores(s.score, best) === 0);
      const share = Math.floor(pot.amount / winners.length);
      let rest = pot.amount - share * winners.length;
      for (const w of winners) {
        payouts[w.id] += share + (rest > 0 ? 1 : 0);
        if (rest > 0) rest--;
      }
    }
  }
  players.forEach((p, i) => {
    const r = result[p.styleKey];
    r.hands++;
    r.profit += payouts[i] - p.totalBet;
    if (payouts[i] > p.totalBet) r.wins++;
  });
}

const t0 = Date.now();
for (let h = 0; h < HANDS; h++) playHand(h);
const secs = ((Date.now() - t0) / 1000).toFixed(1);

console.log(`模拟 ${HANDS} 手（9 人桌轮换原型，难度 ${DIFFICULTY}，种子 ${SEED}，耗时 ${secs}s）`);
console.log('原型        手数    盈亏(筹码)   bb/100   胜率');
for (const a of ARCHETYPES) {
  const r = result[a];
  const bb100 = r.hands ? (r.profit / BIG_BLIND) / r.hands * 100 : 0;
  console.log(
    a.padEnd(12) + String(r.hands).padStart(5) +
    String(r.profit).padStart(12) +
    bb100.toFixed(1).padStart(9) +
    (r.hands ? (r.wins / r.hands * 100).toFixed(1) + '%' : '-').padStart(8));
}
const totalProfit = ARCHETYPES.reduce((s, a) => s + result[a].profit, 0);
console.log(`总盈亏校验（应为 0）: ${totalProfit}`);
