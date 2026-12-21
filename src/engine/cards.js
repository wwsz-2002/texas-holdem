// 牌组、洗牌、牌型评估、翻牌前强度（纯逻辑，无 DOM 依赖）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PokerCards = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SUITS = ['s', 'h', 'd', 'c'];
  const SUIT_SYMBOL = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const SUIT_COLOR = { s: 'black', h: 'red', d: 'red', c: 'black' };
  const RANK_LABEL = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
    10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
  };
  const HAND_NAMES = [
    '高牌', '一对', '两对', '三条', '顺子',
    '同花', '葫芦', '四条', '同花顺', '皇家同花顺'
  ];

  /* ==================== Deck & Shuffle ==================== */
  function createDeck() {
    const deck = [];
    for (const suit of SUITS) {
      for (let rank = 2; rank <= 14; rank++) {
        deck.push({ rank, suit, id: `${rank}${suit}` });
      }
    }
    return deck;
  }

  function shuffleDeck(deck) {
    const a = deck.slice();
    const cryptoObj = (typeof crypto !== 'undefined' ? crypto : null);
    for (let i = a.length - 1; i > 0; i--) {
      let j;
      if (cryptoObj && cryptoObj.getRandomValues) {
        const buf = new Uint32Array(1);
        cryptoObj.getRandomValues(buf);
        j = buf[0] % (i + 1);
      } else {
        j = Math.floor(Math.random() * (i + 1));
      }
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function cardText(c) {
    return `${SUIT_SYMBOL[c.suit]}${RANK_LABEL[c.rank]}`;
  }

  /* ==================== 7-Card Best-5 Hand Evaluator ==================== */
  function compareScores(a, b) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av !== bv) return av > bv ? 1 : -1;
    }
    return 0;
  }

  function findStraightHigh(ranksDescUnique) {
    if (ranksDescUnique.length < 5) return 0;
    const set = new Set(ranksDescUnique);
    for (let high = 14; high >= 5; high--) {
      if (high === 5) {
        if (set.has(14) && set.has(5) && set.has(4) && set.has(3) && set.has(2)) {
          return 5;
        }
      } else {
        let ok = true;
        for (let k = 0; k < 5; k++) {
          if (!set.has(high - k)) { ok = false; break; }
        }
        if (ok) return high;
      }
    }
    return 0;
  }

  function eval5Cards(cards) {
    const sorted = cards.slice().sort((a, b) => b.rank - a.rank);
    const ranks = sorted.map(c => c.rank);
    const isFlush = sorted.every(c => c.suit === sorted[0].suit);

    const uniqueRanks = [...new Set(ranks)];
    const straightHigh = findStraightHigh(uniqueRanks);

    const countMap = new Map();
    for (const r of ranks) countMap.set(r, (countMap.get(r) || 0) + 1);
    const groups = [...countMap.entries()]
      .map(([rank, count]) => ({ rank, count }))
      .sort((a, b) => (b.count - a.count) || (b.rank - a.rank));

    let category = 0;
    let tie = [];

    if (isFlush && straightHigh > 0) {
      category = straightHigh === 14 ? 9 : 8;
      tie = [straightHigh];
    } else if (groups[0].count === 4) {
      category = 7;
      tie = [groups[0].rank, groups[1].rank];
    } else if (groups[0].count === 3 && groups[1].count === 2) {
      category = 6;
      tie = [groups[0].rank, groups[1].rank];
    } else if (isFlush) {
      category = 5;
      tie = ranks.slice();
    } else if (straightHigh > 0) {
      category = 4;
      tie = [straightHigh];
    } else if (groups[0].count === 3) {
      category = 3;
      const kickers = groups.slice(1).map(g => g.rank).sort((a, b) => b - a);
      tie = [groups[0].rank, ...kickers];
    } else if (groups[0].count === 2 && groups[1].count === 2) {
      category = 2;
      const highPair = Math.max(groups[0].rank, groups[1].rank);
      const lowPair = Math.min(groups[0].rank, groups[1].rank);
      const kicker = groups[2].rank;
      tie = [highPair, lowPair, kicker];
    } else if (groups[0].count === 2) {
      category = 1;
      const kickers = groups.slice(1).map(g => g.rank).sort((a, b) => b - a);
      tie = [groups[0].rank, ...kickers];
    } else {
      category = 0;
      tie = ranks.slice();
    }

    return {
      category,
      score: [category, ...tie],
      cards: sorted
    };
  }

  function formatHandName(evalResult) {
    const [cat, t1, t2] = evalResult.score;
    const r1 = RANK_LABEL[t1] || '';
    const r2 = RANK_LABEL[t2] || '';
    switch (cat) {
      case 9: return '皇家同花顺';
      case 8: return t1 === 5 ? '同花顺 (A-5)' : `同花顺 (${r1}高)`;
      case 7: return `四条 ${r1}`;
      case 6: return `葫芦 (${r1}带${r2})`;
      case 5: return `同花 (${r1}高)`;
      case 4: return t1 === 5 ? '顺子 (A-5)' : `顺子 (${r1}高)`;
      case 3: return `三条 ${r1}`;
      case 2: return `两对 (${r1}和${r2})`;
      case 1: return `一对 ${r1}`;
      default: return `高牌 ${r1}`;
    }
  }

  function evaluateBestHand(cards) {
    if (cards.length < 5) {
      const sorted = cards.slice().sort((a, b) => b.rank - a.rank);
      if (cards.length === 2) {
        if (sorted[0].rank === sorted[1].rank) {
          return {
            category: 1,
            score: [1, sorted[0].rank],
            cards: sorted,
            name: `口袋对${RANK_LABEL[sorted[0].rank]}`
          };
        }
        const suited = sorted[0].suit === sorted[1].suit ? '同花' : '';
        const connected = Math.abs(sorted[0].rank - sorted[1].rank) === 1 ? '连张' : '';
        const desc = `${suited}${connected}`.trim();
        return {
          category: 0,
          score: [0, sorted[0].rank, sorted[1].rank],
          cards: sorted,
          name: desc ? `${desc} ${RANK_LABEL[sorted[0].rank]}${RANK_LABEL[sorted[1].rank]}` : `高牌 ${RANK_LABEL[sorted[0].rank]}${RANK_LABEL[sorted[1].rank]}`
        };
      }
      return {
        category: 0,
        score: [0, ...sorted.map(c => c.rank)],
        cards: sorted,
        name: `高牌 ${RANK_LABEL[sorted[0].rank]}`
      };
    }

    let best = null;
    const n = cards.length;
    for (let i = 0; i < n - 4; i++) {
      for (let j = i + 1; j < n - 3; j++) {
        for (let k = j + 1; k < n - 2; k++) {
          for (let l = k + 1; l < n - 1; l++) {
            for (let m = l + 1; m < n; m++) {
              const res = eval5Cards([cards[i], cards[j], cards[k], cards[l], cards[m]]);
              if (!best || compareScores(res.score, best.score) > 0) {
                best = res;
              }
            }
          }
        }
      }
    }
    best.name = formatHandName(best);
    return best;
  }

  /* ==================== Fast Integer Eval & AI Poker Analytics ==================== */
  const SUIT_TO_INT = { s: 0, h: 1, d: 2, c: 3 };
  const STRAIGHT_HIGH = new Int8Array(8192);
  (() => {
    // 13-bit mask: bit 0 = '2' ... bit 12 = 'A'
    for (let mask = 0; mask < 8192; mask++) {
      let high = -1;
      for (let h = 12; h >= 4; h--) {
        const pat = 0x1F << (h - 4);
        if ((mask & pat) === pat) { high = h; break; }
      }
      if (high === -1) {
        // Wheel A-2-3-4-5 => bits 12,0,1,2,3
        if ((mask & 0x100F) === 0x100F) high = 3; // rank index 3 => '5'
      }
      STRAIGHT_HIGH[mask] = high;
    }
  })();

  function toIntCard(c) {
    return ((c.rank - 2) << 2) | SUIT_TO_INT[c.suit];
  }

  // Reusable scratch buffers for zero-GC Monte Carlo evaluations
  const _mcRc = new Uint8Array(13);
  const _mcSc = new Uint8Array(4);
  const _mcSm = new Int32Array(4);

  function evalNFast(cards, len) {
    _mcRc.fill(0);
    _mcSc.fill(0);
    _mcSm[0] = _mcSm[1] = _mcSm[2] = _mcSm[3] = 0;
    let rankMask = 0;

    for (let i = 0; i < len; i++) {
      const c = cards[i];
      const r = c >> 2;
      const su = c & 3;
      _mcRc[r]++;
      _mcSc[su]++;
      const bit = 1 << r;
      _mcSm[su] |= bit;
      rankMask |= bit;
    }

    // Flush & Straight Flush check
    let flushSuit = -1;
    if (_mcSc[0] >= 5) flushSuit = 0;
    else if (_mcSc[1] >= 5) flushSuit = 1;
    else if (_mcSc[2] >= 5) flushSuit = 2;
    else if (_mcSc[3] >= 5) flushSuit = 3;

    if (flushSuit !== -1) {
      const fm = _mcSm[flushSuit];
      const sfHigh = STRAIGHT_HIGH[fm];
      if (sfHigh !== -1) {
        return ((sfHigh === 12 ? 9 : 8) << 24) | (sfHigh << 20);
      }
    }

    // Count quads / trips / pairs
    let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const cnt = _mcRc[r];
      if (cnt === 4) { quad = r; }
      else if (cnt === 3) {
        if (t1 === -1) t1 = r;
        else if (t2 === -1) t2 = r;
      } else if (cnt === 2) {
        if (p1 === -1) p1 = r;
        else if (p2 === -1) p2 = r;
      }
    }

    if (quad !== -1) {
      let kicker = -1;
      for (let r = 12; r >= 0; r--) {
        if (r !== quad && _mcRc[r] > 0) { kicker = r; break; }
      }
      return (7 << 24) | (quad << 20) | (kicker << 16);
    }

    if (t1 !== -1 && (t2 !== -1 || p1 !== -1)) {
      const pairRank = t2 > p1 ? t2 : p1;
      return (6 << 24) | (t1 << 20) | (pairRank << 16);
    }

    if (flushSuit !== -1) {
      const fm = _mcSm[flushSuit];
      let score = 5 << 24;
      let shift = 20;
      let picked = 0;
      for (let r = 12; r >= 0 && picked < 5; r--) {
        if ((fm & (1 << r)) !== 0) {
          score |= (r << shift);
          shift -= 4;
          picked++;
        }
      }
      return score;
    }

    const stHigh = STRAIGHT_HIGH[rankMask];
    if (stHigh !== -1) {
      return (4 << 24) | (stHigh << 20);
    }

    if (t1 !== -1) {
      let score = (3 << 24) | (t1 << 20);
      let shift = 16;
      let picked = 0;
      for (let r = 12; r >= 0 && picked < 2; r--) {
        if (r !== t1 && _mcRc[r] > 0) {
          score |= (r << shift);
          shift -= 4;
          picked++;
        }
      }
      return score;
    }

    if (p1 !== -1 && p2 !== -1) {
      let kicker = -1;
      for (let r = 12; r >= 0; r--) {
        if (r !== p1 && r !== p2 && _mcRc[r] > 0) { kicker = r; break; }
      }
      return (2 << 24) | (p1 << 20) | (p2 << 16) | (kicker << 12);
    }

    if (p1 !== -1) {
      let score = (1 << 24) | (p1 << 20);
      let shift = 16;
      let picked = 0;
      for (let r = 12; r >= 0 && picked < 3; r--) {
        if (r !== p1 && _mcRc[r] > 0) {
          score |= (r << shift);
          shift -= 4;
          picked++;
        }
      }
      return score;
    }

    // High card
    let score = 0;
    let shift = 20;
    let picked = 0;
    for (let r = 12; r >= 0 && picked < 5; r--) {
      if (_mcRc[r] > 0) {
        score |= (r << shift);
        shift -= 4;
        picked++;
      }
    }
    return score;
  }

  // GTO-calibrated canonical preflop strength (0.05 .. 1.00) for any two cards
  function preflopStrengthInts(c1, c2) {
    let r1 = (c1 >> 2) + 2;
    let r2 = (c2 >> 2) + 2;
    const suited = (c1 & 3) === (c2 & 3);
    if (r2 > r1) { const t = r1; r1 = r2; r2 = t; }
    const gap = r1 - r2;

    if (r1 === r2) {
      // AA=1.00, KK=0.96, QQ=0.92, JJ=0.87, TT=0.82, 99=0.77, 88=0.72, 77=0.67, 66=0.62, 55=0.58, 44=0.55, 33=0.52, 22=0.50
      if (r1 >= 10) return Math.min(1.0, 0.82 + (r1 - 10) * 0.045);
      if (r1 >= 6) return 0.62 + (r1 - 6) * 0.05;
      return 0.50 + (r1 - 2) * 0.026;
    }

    // Base Chen-inspired + GTO playability score
    let s = (r1 * 0.036 + r2 * 0.022) - 0.14;
    if (suited) s += 0.088;
    if (gap === 1) s += 0.058;
    else if (gap === 2) s += 0.034;
    else if (gap === 3) s += 0.012;
    else if (gap >= 5) s -= 0.045;
    // Wheel aces (A5s, A4s, A3s, A2s) & suited broadways bonus
    if (r1 === 14) {
      if (r2 >= 11) s += 0.075;
      else if (r2 === 10) s += 0.055;
      else if (suited && r2 <= 5) s += 0.055;
      else if (suited) s += 0.028;
    } else if (r1 === 13 && r2 >= 10) {
      s += suited ? 0.055 : 0.028;
    } else if (r1 === 12 && r2 >= 10 && suited) {
      s += 0.04;
    } else if (r1 === 11 && r2 === 10 && suited) {
      s += 0.045;
    }
    return Math.max(0.05, Math.min(0.95, s));
  }

  function preflopStrength(hole) {
    return preflopStrengthInts(toIntCard(hole[0]), toIntCard(hole[1]));
  }
  return { SUITS, SUIT_SYMBOL, SUIT_COLOR, RANK_LABEL, HAND_NAMES, createDeck, shuffleDeck, cardText, compareScores, eval5Cards, formatHandName, evaluateBestHand, toIntCard, evalNFast, preflopStrengthInts, preflopStrength };
});
