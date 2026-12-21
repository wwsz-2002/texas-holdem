const { test } = require('node:test');
const assert = require('node:assert');
const ai = require('../src/engine/ai.js');

const C = (rank, suit) => ({ rank, suit });
const hand = s => s.split(' ').map(t => C(
  { T: 10, J: 11, Q: 12, K: 13, A: 14 }[t[0]] || Number(t[0]), t[1]));

// 固定种子随机源，测试可复现
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const blankProfile = () => ({
  preflopAction: 'none', vpip: false, pfr: false,
  postflopBets: 0, postflopRaises: 0, postflopCalls: 0, facedBetThisHand: false
});
const blankStats = () => ({
  hands: 0, vpipHands: 0, pfrHands: 0, threeBetHands: 0,
  postflopBets: 0, postflopRaises: 0, postflopCalls: 0,
  facedBet: 0, foldedToBet: 0, facedCbet: 0, foldedToCbet: 0
});

// 组装 computeAiDecision 的 ctx：5 人桌，hero 在 seat 0
function makeCtx({ hole, styleKey = 'balanced', street = 'preflop', community = [],
  currentBet = 100, streetBet = 0, chips = 10000, pot = 150, preflopRaises = 0,
  difficulty = 'hard', seed = 42, dealerSeat = 0 }) {
  const players = [0, 1, 2, 3, 4].map(id => ({
    id, styleKey: id === 0 ? styleKey : 'balanced',
    chips, streetBet: id === 0 ? streetBet : 0, hole: id === 0 ? hole : [],
    inHand: true, folded: false, allIn: false
  }));
  const toCall = Math.max(0, currentBet - streetBet);
  return {
    player: players[0], players, community, street, currentBet,
    preflopRaises, preflopAggressor: -1,
    handProfiles: players.map(blankProfile),
    opponentStats: players.map(blankStats),
    difficulty, dealerSeat, sbSeat: 1, bbSeat: 2, pot,
    bounds: {
      toCall, maxTo: streetBet + chips,
      minRaiseTo: Math.min(streetBet + chips, currentBet + 100),
      canCheck: toCall === 0, canCall: toCall > 0, canRaise: chips > toCall
    },
    rng: mulberry32(seed)
  };
}

test('翻牌前 AA 在 BTN 未被加注时开池加注', () => {
  const d = ai.computeAiDecision(makeCtx({ hole: hand('As Ah') }));
  assert.equal(d.action, 'raise');
  assert.ok(d.amount > 100);
});

test('翻牌前弱牌面对加注弃牌', () => {
  // UTG（dealer=2 时 seat0 为 UTG），72o 面对一次加注
  const d = ai.computeAiDecision(makeCtx({
    hole: hand('7c 2d'), dealerSeat: 2, currentBet: 300, pot: 450, preflopRaises: 1
  }));
  assert.equal(d.action, 'fold');
});

test('翻牌后坚果面对下注不弃牌', () => {
  // AA 在 A72 面：三条 A，面对下注应加注或跟注慢打，绝不弃
  for (let seed = 1; seed <= 10; seed++) {
    const d = ai.computeAiDecision(makeCtx({
      hole: hand('As Ah'), street: 'flop', community: hand('Ad 7c 2s'),
      currentBet: 300, pot: 600, seed
    }));
    assert.notEqual(d.action, 'fold', `seed=${seed}`);
  }
});

test('河牌空气面对大注弃牌', () => {
  const d = ai.computeAiDecision(makeCtx({
    hole: hand('3c 2d'), street: 'river', community: hand('As Kd Qh Js 9c'),
    currentBet: 800, pot: 1000
  }));
  assert.equal(d.action, 'fold');
});

test('跟注站比超紧玩家更爱跟注', () => {
  // 中等牌力面对小注：统计 40 个种子下 station 与 nit 的跟注/加注次数
  const count = styleKey => {
    let n = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const d = ai.computeAiDecision(makeCtx({
        hole: hand('9s 8s'), styleKey, street: 'flop',
        community: hand('9d Kc 4h'), currentBet: 200, pot: 600, seed
      }));
      if (d.action !== 'fold') n++;
    }
    return n;
  };
  assert.ok(count('station') >= count('nit'),
    `station=${count('station')} nit=${count('nit')}`);
});

test('蒙特卡洛权益：AA 领先、72o 落后、河牌坚果接近 1', () => {
  const opp = [{ styleKey: 'balanced', profile: blankProfile(), stats: blankStats(), street: 'preflop' }];
  const eqAA = ai.estimateEquityMC(hand('As Ah'), [], opp, 800, mulberry32(7));
  const eq72 = ai.estimateEquityMC(hand('7c 2d'), [], opp, 800, mulberry32(7));
  assert.ok(eqAA > 0.75, `AA eq=${eqAA}`);
  assert.ok(eq72 < 0.42, `72o eq=${eq72}`);
  const eqNuts = ai.estimateEquityMC(hand('As Ks'), hand('Qs Js Ts 2d 3c'),
    [{ ...opp[0], street: 'river' }], 200, mulberry32(7));
  assert.ok(eqNuts > 0.98, `nuts eq=${eqNuts}`);
});

test('牌面分析：三条判 monster，空气判 air', () => {
  assert.equal(ai.analyzeBoardAndHand(hand('As Ah'), hand('Ad 7c 2s')).handTier, 'monster');
  assert.equal(ai.analyzeBoardAndHand(hand('3c 2d'), hand('As Kd Qh')).handTier, 'air');
});

test('位置标签：5 人桌 BTN/SB/BB/UTG/CO', () => {
  const players = [0, 1, 2, 3, 4].map(id => ({ id, inHand: true }));
  assert.equal(ai.seatPositionLabel(0, players, 0, 1, 2), 'BTN');
  assert.equal(ai.seatPositionLabel(1, players, 0, 1, 2), 'SB');
  assert.equal(ai.seatPositionLabel(2, players, 0, 1, 2), 'BB');
  assert.equal(ai.seatPositionLabel(3, players, 0, 1, 2), 'UTG');
  assert.equal(ai.seatPositionLabel(4, players, 0, 1, 2), 'CO');
});

test('决策可复现：同一种子两次结果一致', () => {
  const opts = {
    hole: hand('Qs Js'), street: 'flop', community: hand('Ts 9d 2c'),
    currentBet: 250, pot: 500, seed: 99
  };
  assert.deepEqual(ai.computeAiDecision(makeCtx(opts)), ai.computeAiDecision(makeCtx(opts)));
});
