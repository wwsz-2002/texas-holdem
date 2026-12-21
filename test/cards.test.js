const { test } = require('node:test');
const assert = require('node:assert');
const { createDeck, shuffleDeck, compareScores, eval5Cards, evaluateBestHand, preflopStrength } =
  require('../src/engine/cards.js');

const C = (rank, suit) => ({ rank, suit });
// "As Kd Tc 2h" -> cards
const hand = s => s.split(' ').map(t => C(
  { T: 10, J: 11, Q: 12, K: 13, A: 14 }[t[0]] || Number(t[0]), t[1]));

test('牌组 52 张不重复', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(c => c.id)).size, 52);
});

test('洗牌不丢牌', () => {
  const deck = shuffleDeck(createDeck());
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map(c => c.id)).size, 52);
});

test('牌型类别从高到低', () => {
  const cases = [
    ['As Ks Qs Js Ts', 9], // 皇家同花顺
    ['9s 8s 7s 6s 5s', 8], // 同花顺
    ['As Ah Ad Ac Ks', 7], // 四条
    ['As Ah Ad Ks Kh', 6], // 葫芦
    ['As Js 8s 5s 2s', 5], // 同花
    ['9s 8h 7d 6c 5s', 4], // 顺子
    ['As Ah Ad Ks Qh', 3], // 三条
    ['As Ah Ks Kh Qd', 2], // 两对
    ['As Ah Ks Qh Jd', 1], // 一对
    ['As Kh Qd Jc 9s', 0], // 高牌
  ];
  for (const [s, cat] of cases) {
    assert.equal(eval5Cards(hand(s)).category, cat, s);
  }
});

test('A2345 是最小顺子（轮子）', () => {
  const wheel = eval5Cards(hand('As 2h 3d 4c 5s'));
  const sixHigh = eval5Cards(hand('6s 2h 3d 4c 5s'));
  assert.equal(wheel.category, 4);
  assert.ok(compareScores(wheel.score, sixHigh.score) < 0);
});

test('同牌型比踢脚', () => {
  const pairAK = eval5Cards(hand('As Ah Ks Qh Jd'));
  const pairAQ = eval5Cards(hand('As Ah Qs Jh 9d'));
  assert.ok(compareScores(pairAK.score, pairAQ.score) > 0);
});

test('完全相同牌力平局', () => {
  const a = eval5Cards(hand('As Ah Ks Qh Jd'));
  const b = eval5Cards(hand('Ad Ac Kd Qc Js'));
  assert.equal(compareScores(a.score, b.score), 0);
});

test('葫芦先比三条再比对子', () => {
  const aaaKK = eval5Cards(hand('As Ah Ad Ks Kh'));
  const kkkAA = eval5Cards(hand('Ks Kh Kd As Ah'));
  assert.ok(compareScores(aaaKK.score, kkkAA.score) > 0);
});

test('7 张选最优 5 张', () => {
  const r = evaluateBestHand(hand('As Ks Qs Js Ts 2h 3d'));
  assert.equal(r.category, 9);
  const r2 = evaluateBestHand(hand('As Ah Ad Ks Kh 2c 3d'));
  assert.equal(r2.category, 6);
});

test('翻牌前强度：AA > KK > 72o，同花 > 杂花', () => {
  const aa = preflopStrength(hand('As Ah'));
  const kk = preflopStrength(hand('Ks Kh'));
  const trash = preflopStrength(hand('7s 2h'));
  assert.ok(aa > kk && kk > trash);
  assert.ok(preflopStrength(hand('As Ks')) > preflopStrength(hand('As Kh')));
});
