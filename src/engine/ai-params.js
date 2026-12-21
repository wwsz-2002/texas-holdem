// AI 策略参数：机器人原型、难度配置、加注取整（纯逻辑，参数与 v1.4 一致）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PokerAiParams = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SMALL_BLIND = 50;

  function roundToChip(v) {
    return Math.max(SMALL_BLIND, Math.round(v / 50) * 50);
  }

  function clampRaise(target, minRaiseTo, maxTo) {
    const rounded = roundToChip(target);
    return Math.max(minRaiseTo, Math.min(maxTo, rounded));
  }

  function getArchetypeParams(styleKey) {
    switch (styleKey) {
      case 'tag': // 林稳：紧凶常规玩家 (Tight-Aggressive)
        return {
          openLoosen: -0.03, defendLoosen: -0.02, threeBetFreq: 0.72, light3Bet: 0.14,
          cbetFreq: 0.66, bluffFreq: 0.22, semiBluffFreq: 0.62, trapFreq: 0.16,
          stationBonus: 0.0, sizeMult: 1.0
        };
      case 'lag': // 阿狂：激进偷鸡 (Loose-Aggressive)
        return {
          openLoosen: 0.08, defendLoosen: 0.06, threeBetFreq: 0.88, light3Bet: 0.34,
          cbetFreq: 0.78, bluffFreq: 0.40, semiBluffFreq: 0.78, trapFreq: 0.10,
          stationBonus: 0.03, sizeMult: 1.12
        };
      case 'station': // 小棉：偏松粘性娱乐玩家 (still knows real value hands)
        return {
          openLoosen: 0.07, defendLoosen: 0.10, threeBetFreq: 0.30, light3Bet: 0.05,
          cbetFreq: 0.42, bluffFreq: 0.10, semiBluffFreq: 0.32, trapFreq: 0.22,
          stationBonus: 0.12, sizeMult: 0.88
        };
      case 'nit': // 阿石：超紧，只玩强牌
        return { openLoosen: -0.09, defendLoosen: -0.08, threeBetFreq: 0.55, light3Bet: 0.03,
          cbetFreq: 0.55, bluffFreq: 0.05, semiBluffFreq: 0.35, trapFreq: 0.10,
          stationBonus: -0.04, sizeMult: 0.95 };
      case 'maniac': // 闪电：疯狂加注，频繁诈唬
        return { openLoosen: 0.14, defendLoosen: 0.12, threeBetFreq: 0.95, light3Bet: 0.55,
          cbetFreq: 0.85, bluffFreq: 0.55, semiBluffFreq: 0.80, trapFreq: 0.05,
          stationBonus: 0.05, sizeMult: 1.25 };
      case 'trapper': // 小狐：慢打强牌，引诱下注
        return { openLoosen: -0.01, defendLoosen: 0.04, threeBetFreq: 0.45, light3Bet: 0.10,
          cbetFreq: 0.38, bluffFreq: 0.18, semiBluffFreq: 0.50, trapFreq: 0.55,
          stationBonus: 0.06, sizeMult: 0.90 };
      case 'power': // 大炮：下注尺寸大，极化范围
        return { openLoosen: 0.02, defendLoosen: -0.01, threeBetFreq: 0.80, light3Bet: 0.25,
          cbetFreq: 0.75, bluffFreq: 0.35, semiBluffFreq: 0.70, trapFreq: 0.08,
          stationBonus: -0.02, sizeMult: 1.45 };
      case 'random': // 随缘：参数居中但决策噪声大（见 eqNoiseBonus）
        return { openLoosen: 0.05, defendLoosen: 0.06, threeBetFreq: 0.60, light3Bet: 0.30,
          cbetFreq: 0.60, bluffFreq: 0.35, semiBluffFreq: 0.60, trapFreq: 0.20,
          stationBonus: 0.08, sizeMult: 1.05, eqNoiseBonus: 0.10 };
      case 'defender': // 铁壁：防守反击，跟注多、主动加注少
        return { openLoosen: -0.04, defendLoosen: 0.09, threeBetFreq: 0.35, light3Bet: 0.05,
          cbetFreq: 0.35, bluffFreq: 0.08, semiBluffFreq: 0.40, trapFreq: 0.35,
          stationBonus: 0.10, sizeMult: 0.85 };
      case 'balanced': // 老陈：平衡型 GTO 老狐狸 (Balanced / Trapper)
      default:
        return {
          openLoosen: 0.0, defendLoosen: 0.02, threeBetFreq: 0.68, light3Bet: 0.22,
          cbetFreq: 0.62, bluffFreq: 0.28, semiBluffFreq: 0.66, trapFreq: 0.30,
          stationBonus: 0.02, sizeMult: 1.0
        };
    }
  }

  const DIFF_CONFIG = {
    easy: {
      label: '休闲桌',
      desc: '轻松娱乐局 · 对手打法宽松，适合休闲体验',
      openLoosen: 0.10,
      defendLoosen: 0.14,
      threeBetScale: 0.45,
      bluffScale: 0.45,
      thinValScale: 0.45,
      trapScale: 0.35,
      stationExtra: 0.10,
      adaptScale: 0.0,
      mcLow: 90,
      mcHigh: 130,
      eqNoise: 0.11,
      missThinValProb: 0.45
    },
    medium: {
      label: '常规桌',
      desc: '均衡常规局 · 具备位置与底池赔率意识',
      openLoosen: 0.03,
      defendLoosen: 0.05,
      threeBetScale: 0.78,
      bluffScale: 0.78,
      thinValScale: 0.80,
      trapScale: 0.72,
      stationExtra: 0.03,
      adaptScale: 0.45,
      mcLow: 160,
      mcHigh: 240,
      eqNoise: 0.05,
      missThinValProb: 0.18
    },
    hard: {
      label: '高手桌',
      desc: '高强度对战 · 范围蒙特卡洛与动态读牌',
      openLoosen: 0.0,
      defendLoosen: 0.0,
      threeBetScale: 1.0,
      bluffScale: 1.0,
      thinValScale: 1.0,
      trapScale: 1.0,
      stationExtra: 0.0,
      adaptScale: 1.0,
      mcLow: 300,
      mcHigh: 520,
      eqNoise: 0.0,
      missThinValProb: 0.0
    }
  };
  return { SMALL_BLIND, roundToChip, clampRaise, getArchetypeParams, DIFF_CONFIG };
});
