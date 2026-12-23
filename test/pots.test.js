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

test('9 人多方全下：多层边池资格与总额守恒', () => {
  // 9 人桌：三人短码全下、两人中码、一人深码、其余弃牌/跟注
  const players = [
    P(0, 500),                    // 全下 500
    P(1, 1500),                   // 全下 1500
    P(2, 1500, { folded: true }), // 跟到 1500 后弃牌，筹码留池
    P(3, 4000),                   // 全下 4000
    P(4, 4000),
    P(5, 10000),                  // 深码跟满
    P(6, 100, { folded: true }),  // 只下了盲注就弃
    P(7, 0),                      // 未入池
    P(8, 500, { folded: true }),  // 跟 500 后弃牌
  ];
  const pots = computePots(players);
  const totalBet = players.reduce((sum, x) => sum + x.totalBet, 0);
  assert.equal(pots.reduce((sum, x) => sum + x.amount, 0), totalBet);
  // 主池（0-500 两层同资格合并）：8 人贡献首 100 + 7 人贡献 100-500 = 800+2800
  assert.deepEqual(pots[0], { amount: 3600, eligible: [0, 1, 3, 4, 5] });
  // 500-1500 层：5 人 × 1000（含跟到 1500 后弃牌者）
  assert.deepEqual(pots[1], { amount: 5000, eligible: [1, 3, 4, 5] });
  // 1500-4000 层：3 人 × 2500
  assert.deepEqual(pots[2], { amount: 7500, eligible: [3, 4, 5] });
  // 4000-10000 层：只有深码一人，等于退回未跟部分
  assert.deepEqual(pots[3], { amount: 6000, eligible: [5] });
  assert.equal(pots.length, 4);
});
