// 底池/边池计算（纯逻辑）：players 为 [{id,totalBet,inHand,folded}]
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PokerPots = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function computePots(players) {
    const contributors = players.filter(p => p.totalBet > 0);
    const levels = [...new Set(contributors.map(p => p.totalBet))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const level of levels) {
      let amount = 0;
      for (const p of contributors) {
        if (p.totalBet > prev) {
          amount += Math.min(p.totalBet, level) - prev;
        }
      }
      const eligible = players
        .filter(p => p.inHand && !p.folded && p.totalBet >= level)
        .map(p => p.id);
      if (amount > 0) {
        if (pots.length > 0 && eligible.length === pots[pots.length - 1].eligible.length &&
            eligible.every((id, i) => id === pots[pots.length - 1].eligible[i])) {
          pots[pots.length - 1].amount += amount;
        } else {
          pots.push({ amount, eligible });
        }
      }
      prev = level;
    }
    return pots;
  }
  return { computePots };
});
