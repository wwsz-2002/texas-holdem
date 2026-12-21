const { test } = require('node:test');
const assert = require('node:assert');
const { computePots } = require('../src/engine/pots.js');

const P = (id, totalBet, extra = {}) => ({ id, totalBet, inHand: true, folded: false, ...extra });

test('无人下注没有底池', () => {
  assert.deepEqual(computePots([P(0, 0), P(1, 0)]), []);
});

test('两人等额下注一个底池', () => {
  assert.deepEqual(computePots([P(0, 100), P(1, 100)]),
    [{ amount: 200, eligible: [0, 1] }]);
});

test('全下短码产生边池', () => {
  // 0 全下 100，1、2 各跟到 300
  const pots = computePots([P(0, 100), P(1, 300), P(2, 300)]);
  assert.deepEqual(pots, [
    { amount: 300, eligible: [0, 1, 2] },
    { amount: 400, eligible: [1, 2] },
  ]);
});

test('弃牌者的筹码留在池里但无资格赢', () => {
  const pots = computePots([P(0, 100), P(1, 100, { folded: true }), P(2, 100)]);
  assert.deepEqual(pots, [{ amount: 300, eligible: [0, 2] }]);
});

test('多层边池金额总和等于总下注', () => {
  const players = [P(0, 50), P(1, 200), P(2, 200, { folded: true }), P(3, 500)];
  const pots = computePots(players);
  assert.equal(pots.reduce((s, p) => s + p.amount, 0), 950);
  // 最高层只有 3 号有资格
  assert.deepEqual(pots[pots.length - 1].eligible, [3]);
});

test('相同资格的相邻层合并', () => {
  const pots = computePots([P(0, 100), P(1, 300)]);
  assert.equal(pots.length, 2);
  assert.deepEqual(pots[0], { amount: 200, eligible: [0, 1] });
  assert.deepEqual(pots[1], { amount: 200, eligible: [1] });
});
