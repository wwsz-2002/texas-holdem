const { test } = require('node:test');
const assert = require('node:assert');
const { roundToChip, clampRaise, getArchetypeParams, DIFF_CONFIG } =
  require('../src/engine/ai-params.js');

test('roundToChip 取整到 50 且不低于小盲', () => {
  assert.equal(roundToChip(137), 150);
  assert.equal(roundToChip(124), 100);
  assert.equal(roundToChip(10), 50);
});

test('clampRaise 夹在最小加注与全下之间', () => {
  assert.equal(clampRaise(137, 100, 1000), 150);
  assert.equal(clampRaise(50, 200, 1000), 200);
  assert.equal(clampRaise(5000, 200, 1000), 1000);
});

test('每个机器人原型参数齐全且各不相同', () => {
  const keys = ['tag', 'lag', 'station', 'nit', 'maniac', 'trapper', 'power', 'random', 'defender', 'balanced'];
  const seen = new Set();
  for (const k of keys) {
    const p = getArchetypeParams(k);
    for (const f of ['openLoosen', 'defendLoosen', 'threeBetFreq', 'bluffFreq', 'sizeMult']) {
      assert.equal(typeof p[f], 'number', `${k}.${f}`);
    }
    seen.add(JSON.stringify(p));
  }
  assert.equal(seen.size, keys.length);
});

test('未知原型回落 balanced', () => {
  assert.deepEqual(getArchetypeParams('不存在'), getArchetypeParams('balanced'));
});

test('打法特征：疯狂比超紧松、跟注站粘性最高', () => {
  assert.ok(getArchetypeParams('maniac').openLoosen > getArchetypeParams('nit').openLoosen);
  assert.ok(getArchetypeParams('station').stationBonus >= getArchetypeParams('tag').stationBonus);
  assert.ok(getArchetypeParams('power').sizeMult > getArchetypeParams('balanced').sizeMult);
});

test('三档难度配置齐全，难度越高噪声越小', () => {
  assert.deepEqual(Object.keys(DIFF_CONFIG).sort(), ['easy', 'hard', 'medium']);
  assert.ok(DIFF_CONFIG.easy.eqNoise > DIFF_CONFIG.medium.eqNoise);
  assert.ok(DIFF_CONFIG.medium.eqNoise > DIFF_CONFIG.hard.eqNoise);
});
