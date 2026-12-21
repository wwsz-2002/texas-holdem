// AI 决策：牌面分析、对手范围权重、蒙特卡洛权益、翻牌前/翻牌后决策（纯逻辑，无 DOM/state 依赖）
// 输入全部显式传入（ctx 对象），随机源可注入（ctx.rng / rngFn），便于测试与机器人互打模拟。
// 策略逻辑与参数与 v1.4 一致，未做改动。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./cards.js'), require('./ai-params.js'));
  } else {
    root.PokerAi = factory(root.PokerCards, root.PokerAiParams);
  }
})(typeof self !== 'undefined' ? self : this, function (Cards, AiParams) {
  'use strict';
  const { evaluateBestHand, toIntCard, evalNFast, preflopStrength, preflopStrengthInts } = Cards;
  const SUIT_TO_INT = { s: 0, h: 1, d: 2, c: 3 };
  const { clampRaise, getArchetypeParams, DIFF_CONFIG } = AiParams;
  const SMALL_BLIND = 50;
  const BIG_BLIND = 100;

  function seatPositionLabel(seatId, players, dealerSeat, sbSeat, bbSeat) {
    const inHand = players.filter(p => p.inHand).map(p => p.id);
    const count = inHand.length;
    if (count === 2) {
      return seatId === dealerSeat ? 'SB' : 'BB';
    }
    if (seatId === dealerSeat) return 'BTN';
    if (seatId === sbSeat) return 'SB';
    if (seatId === bbSeat) return 'BB';
    const dIdx = inHand.indexOf(dealerSeat);
    const sIdx = inHand.indexOf(seatId);
    const distFromBtn = (sIdx - dIdx + count) % count; // clockwise from BTN: 1=SB,2=BB,3=UTG,...
    const behindBtn = (dIdx - sIdx + count) % count;   // seats before BTN: 1=CO,2=MP/UTG
    if (behindBtn === 1) return 'CO';
    if (count >= 6 && behindBtn === 2) return 'MP';
    return 'UTG';
  }

  function opponentStat(st) {
    const h = Math.max(1, st.hands);
    const confidence = Math.min(1, st.hands / 16);
    const vpip = st.vpipHands / h;
    const pfr = st.pfrHands / h;
    const foldToBet = st.facedBet > 0 ? st.foldedToBet / st.facedBet : 0.42;
    const foldToCbet = st.facedCbet > 0 ? st.foldedToCbet / st.facedCbet : 0.44;
    const aggr = st.postflopCalls > 0
      ? (st.postflopBets + st.postflopRaises) / st.postflopCalls
      : (st.postflopBets + st.postflopRaises > 0 ? 2.5 : 1.0);
    return { vpip, pfr, foldToBet, foldToCbet, aggr, hands: st.hands, confidence };
  }


  // Board texture, outs, draw equity, and key blockers
  function analyzeBoardAndHand(hole, community) {
    const all = hole.concat(community);
    const boardRanks = community.map(c => c.rank).sort((a, b) => b - a);
    const boardTop = boardRanks[0] || 0;
    const boardSecond = boardRanks[1] || 0;

    // Board suit distribution
    const bSuitCounts = [0, 0, 0, 0];
    for (const c of community) bSuitCounts[SUIT_TO_INT[c.suit]]++;
    const maxBoardSuitCount = Math.max(...bSuitCounts);
    const dominantSuit = bSuitCounts.indexOf(maxBoardSuitCount);
    const isMonotone = maxBoardSuitCount >= 3 && community.length >= 3;
    const isTwoTone = maxBoardSuitCount === 2;
    const isRainbow = maxBoardSuitCount === 1;

    // Board pairing
    const bRankCount = new Map();
    for (const r of boardRanks) bRankCount.set(r, (bRankCount.get(r) || 0) + 1);
    const maxBoardPair = Math.max(...bRankCount.values());
    const isPaired = maxBoardPair >= 2;
    const isTripsBoard = maxBoardPair >= 3;

    // Board connectedness
    const uniqBoard = [...new Set(boardRanks)];
    if (uniqBoard.includes(14)) uniqBoard.push(1);
    let maxBoardInWindow = 0;
    for (let start = 1; start <= 10; start++) {
      let hits = 0;
      for (let k = 0; k < 5; k++) if (uniqBoard.includes(start + k)) hits++;
      if (hits > maxBoardInWindow) maxBoardInWindow = hits;
    }

    // Wetness score 0..1
    let wetness = 0.15;
    if (maxBoardSuitCount === 2) wetness += 0.25;
    else if (maxBoardSuitCount >= 3) wetness += 0.42;
    if (maxBoardInWindow === 3) wetness += 0.25;
    else if (maxBoardInWindow >= 4) wetness += 0.36;
    if (boardTop >= 11 && boardSecond >= 10) wetness += 0.12;
    if (isPaired) wetness -= 0.16;
    wetness = Math.max(0.05, Math.min(0.98, wetness));
    const isDynamic = wetness >= 0.52;

    // Hero evaluation
    const ev = evaluateBestHand(all);
    const cat = ev.category;
    const topR = ev.score[1] || 0;
    const kicker1 = ev.score[2] || 0;

    // Hero draw detection (only meaningful on flop/turn)
    let hasFlushDraw = false;
    let hasNutFlushDraw = false;
    let hasBackdoorFD = false;
    let hasOESD = false;
    let hasGutshot = false;
    let totalOuts = 0;

    if (community.length === 3 || community.length === 4) {
      const hSuitCounts = [0, 0, 0, 0];
      for (const c of all) hSuitCounts[SUIT_TO_INT[c.suit]]++;
      for (let su = 0; su < 4; su++) {
        const heroHasSuit = hole.some(c => SUIT_TO_INT[c.suit] === su);
        if (!heroHasSuit) continue;
        if (hSuitCounts[su] === 4) {
          hasFlushDraw = true;
          hasNutFlushDraw = hole.some(c => SUIT_TO_INT[c.suit] === su && c.rank === 14);
        } else if (community.length === 3 && hSuitCounts[su] === 3 && bSuitCounts[su] <= 2) {
          hasBackdoorFD = true;
        }
      }

      // Straight draw check
      const uniqAll = [...new Set(all.map(c => c.rank))];
      if (uniqAll.includes(14)) uniqAll.push(1);
      const allSet = new Set(uniqAll);
      let openEnded = false;
      let gutshot = false;
      let straightCompletions = new Set();
      for (let start = 1; start <= 10; start++) {
        let missing = [];
        for (let k = 0; k < 5; k++) {
          const r = start + k;
          if (!allSet.has(r)) missing.push(r === 1 ? 14 : r);
        }
        if (missing.length === 1) {
          straightCompletions.add(missing[0]);
        }
      }
      if (straightCompletions.size >= 2) openEnded = true;
      else if (straightCompletions.size === 1) gutshot = true;

      if (cat < 4) {
        hasOESD = openEnded;
        hasGutshot = !openEnded && gutshot;
      }

      if (cat < 5 && hasFlushDraw) totalOuts += 9;
      if (hasOESD) totalOuts += hasFlushDraw ? 6 : 8;
      else if (hasGutshot) totalOuts += hasFlushDraw ? 3 : 4;
      if (cat === 0 && hole.every(c => c.rank > boardTop)) totalOuts += 3; // partial overcard credit
    }

    const drawEquity = community.length === 3
      ? Math.min(0.55, totalOuts * 0.036 + (hasBackdoorFD ? 0.04 : 0))
      : (community.length === 4 ? Math.min(0.32, totalOuts * 0.022) : 0);

    // Blockers
    const blocksNutFlush = maxBoardSuitCount >= 3 && (
      hole.some(c => SUIT_TO_INT[c.suit] === dominantSuit && c.rank === 14) ||
      (community.some(c => SUIT_TO_INT[c.suit] === dominantSuit && c.rank === 14) &&
       hole.some(c => SUIT_TO_INT[c.suit] === dominantSuit && c.rank === 13))
    );
    const blocksFlush = maxBoardSuitCount >= 3 &&
      hole.some(c => SUIT_TO_INT[c.suit] === dominantSuit && c.rank >= 12);
    const blocksStraight = maxBoardInWindow >= 3 && hole.some(c =>
      boardRanks.some(br => Math.abs(c.rank - br) <= 2 && c.rank !== br)
    );
    const blocksTopPair = hole.some(c => c.rank === boardTop);

    // Hand tier classification relative to board
    let handTier = 'air';
    const holeMakesPair = hole[0].rank === hole[1].rank || hole.some(c => boardRanks.includes(c.rank));
    const isOverpair = hole[0].rank === hole[1].rank && hole[0].rank > boardTop;
    const isTopPair = cat === 1 && holeMakesPair && topR === boardTop;
    const goodKicker = kicker1 >= 11 || (hole[0].rank === boardTop && hole[1].rank >= 11) || (hole[1].rank === boardTop && hole[0].rank >= 11);

    if (cat >= 4 || (cat === 3 && !isTripsBoard)) {
      handTier = 'monster';
    } else if (cat === 3) {
      handTier = hole.some(c => bRankCount.get(c.rank) === 3) ? 'monster' : 'strong';
    } else if (cat === 2) {
      const boardTwoPair = [...bRankCount.values()].filter(v => v >= 2).length >= 2;
      handTier = boardTwoPair ? 'medium' : 'strong';
    } else if (isOverpair) {
      handTier = (maxBoardSuitCount >= 3 && !blocksFlush) ? 'medium' : 'strong';
    } else if (isTopPair) {
      handTier = goodKicker ? 'strong' : 'medium';
    } else if (cat === 1 && holeMakesPair) {
      handTier = topR >= boardSecond ? 'medium' : 'weak';
    } else if (cat === 0 && (hole.some(c => c.rank === 14) || (hasFlushDraw || hasOESD))) {
      handTier = 'weak';
    }

    return {
      ev, cat, wetness, isDynamic, isMonotone, isTwoTone, isRainbow,
      isPaired, isTripsBoard, maxBoardSuitCount, boardTop,
      hasFlushDraw, hasNutFlushDraw, hasBackdoorFD, hasOESD, hasGutshot,
      totalOuts, drawEquity,
      blocksNutFlush, blocksFlush, blocksStraight, blocksTopPair,
      handTier, isOverpair, isTopPair,
      hasStrongDraw: hasFlushDraw || hasOESD
    };
  }

  // Range weight for an opponent holding candidate cards (c1, c2) on current board
  function opponentHandWeight(opp, c1, c2, boardInts, boardLen) {
    const preS = preflopStrengthInts(c1, c2);
    const hp = opp.profile;
    const oppStyle = opp.styleKey;
    const stats = opponentStat(opp.stats);

    let w = 1.0;

    // 1. Preflop action narrowing
    if (hp.preflopAction === '4bet' || (hp.preflopAction === 'allin' && opp.street === 'preflop')) {
      w = preS >= 0.84 ? 1.0 : (preS >= 0.72 ? 0.32 : 0.06);
    } else if (hp.preflopAction === '3bet') {
      if (preS >= 0.78) w = 1.0;
      else if (preS >= 0.64) w = 0.55;
      else if (preS >= 0.50 && ((c1 & 3) === (c2 & 3))) w = 0.25; // polarized light 3-bet suiteds
      else w = 0.08;
    } else if (hp.preflopAction === 'open') {
      const thresh = oppStyle === 'tag' ? 0.54 : (oppStyle === 'lag' ? 0.38 : 0.46);
      if (preS >= thresh) w = 1.0;
      else if (preS >= thresh - 0.12) w = 0.38;
      else w = 0.10;
    } else if (hp.preflopAction === 'call') {
      // Flatting caps top monsters slightly (AA/KK often 3-bet)
      if (preS >= 0.90) w = oppStyle === 'station' ? 0.65 : 0.32;
      else if (preS >= 0.46) w = 1.0;
      else if (preS >= 0.34) w = oppStyle === 'station' ? 0.78 : 0.36;
      else w = oppStyle === 'station' ? 0.35 : 0.10;
    } else if (hp.preflopAction === 'limp') {
      if (preS >= 0.86) w = 0.20;
      else if (preS >= 0.35 && preS <= 0.76) w = 1.0;
      else w = 0.45;
    } else {
      w = oppStyle === 'tag' ? (preS >= 0.42 ? 1.0 : 0.35) : 0.85;
    }

    // 2. Postflop action narrowing (uses fast board evaluation)
    if (boardLen >= 3 && (hp.postflopBets > 0 || hp.postflopRaises > 0 || hp.postflopCalls > 0)) {
      const comb = [c1, c2, ...boardInts.slice(0, boardLen)];
      const sc = evalNFast(comb, boardLen + 2);
      const cat = sc >> 24;
      const bluffFactor = oppStyle === 'lag' ? 0.46 : (oppStyle === 'tag' ? 0.22 : (oppStyle === 'station' ? 0.18 : 0.32));
      const adjustedBluff = Math.min(0.75, bluffFactor + (stats.aggr > 1.8 && stats.confidence > 0.3 ? 0.14 : 0));

      if (hp.postflopRaises > 0) {
        // Raising range is strong + polarized bluffs/semi-bluffs
        if (cat >= 2) w *= 1.35;
        else if (cat === 1) w *= 0.68;
        else w *= (boardLen < 5 ? adjustedBluff * 0.95 : adjustedBluff * 0.55);
      } else if (hp.postflopBets >= 2) {
        // Multi-street barrel
        if (cat >= 2) w *= 1.3;
        else if (cat === 1) w *= 0.82;
        else w *= (boardLen < 5 ? adjustedBluff * 0.85 : adjustedBluff * 0.45);
      } else if (hp.postflopBets === 1) {
        if (cat >= 1) w *= 1.1;
        else w *= (adjustedBluff + 0.16);
      } else if (hp.postflopCalls > 0) {
        // Calling range has pairs, floats, draws; fewer pure trash hands
        if (cat >= 1) w *= 1.05;
        else w *= (boardLen < 5 ? 0.48 : 0.28);
      }
    }

    return Math.max(0.03, Math.min(1.5, w));
  }


  // Range-Weighted Adaptive Monte Carlo Equity Estimator (pure offline JS)
  function estimateEquityMC(heroHole, community, opps, iterations = 360, rngFn = Math.random) {
    if (!opps.length) return 1.0;

    const dead = new Uint8Array(52);
    const heroInts = [toIntCard(heroHole[0]), toIntCard(heroHole[1])];
    dead[heroInts[0]] = 1;
    dead[heroInts[1]] = 1;

    const boardInts = [];
    for (const c of community) {
      const ic = toIntCard(c);
      boardInts.push(ic);
      dead[ic] = 1;
    }

    const baseDeck = [];
    for (let i = 0; i < 52; i++) {
      if (!dead[i]) baseDeck.push(i);
    }

    const bLen = boardInts.length;
    const needBoard = 5 - bLen;
    const hero7 = new Int32Array(7);
    const opp7 = new Int32Array(7);
    hero7[0] = heroInts[0];
    hero7[1] = heroInts[1];
    for (let i = 0; i < bLen; i++) {
      hero7[2 + i] = boardInts[i];
      opp7[2 + i] = boardInts[i];
    }

    const usedBuf = new Uint8Array(52);
    let totalEq = 0;
    const deckLen = baseDeck.length;

    for (let it = 0; it < iterations; it++) {
      // Mark used cards in this rollout
      for (let i = 0; i < opps.length; i++) {
        // Clear only dynamically picked cards by tracking array
      }
      const picked = [];

      // Sample weighted opponent hands (with fast rejection sampling)
      const oppHands = [];
      let sampleFailed = false;

      for (let oi = 0; oi < opps.length; oi++) {
        const oppSeat = opps[oi];
        let c1 = -1, c2 = -1;
        for (let attempt = 0; attempt < 6; attempt++) {
          const i1 = (rngFn() * deckLen) | 0;
          let i2 = (rngFn() * deckLen) | 0;
          if (i1 === i2) continue;
          const a = baseDeck[i1];
          const b = baseDeck[i2];
          if (usedBuf[a] || usedBuf[b]) continue;
          const wt = opponentHandWeight(oppSeat, a, b, boardInts, bLen);
          if (rngFn() <= wt || attempt === 5) {
            c1 = a; c2 = b;
            break;
          }
        }
        if (c1 === -1) {
          // Fallback sequential free cards
          for (let k = 0; k < deckLen; k++) {
            const cand = baseDeck[k];
            if (!usedBuf[cand]) {
              if (c1 === -1) c1 = cand;
              else { c2 = cand; break; }
            }
          }
        }
        if (c1 === -1 || c2 === -1) { sampleFailed = true; break; }
        usedBuf[c1] = 1;
        usedBuf[c2] = 1;
        picked.push(c1, c2);
        oppHands.push(c1, c2);
      }

      if (!sampleFailed) {
        // Sample remaining community board cards
        for (let bi = 0; bi < needBoard; bi++) {
          let bc = -1;
          for (let attempt = 0; attempt < 8; attempt++) {
            const idx = (rngFn() * deckLen) | 0;
            const cand = baseDeck[idx];
            if (!usedBuf[cand]) { bc = cand; break; }
          }
          if (bc === -1) {
            for (let k = 0; k < deckLen; k++) {
              const cand = baseDeck[k];
              if (!usedBuf[cand]) { bc = cand; break; }
            }
          }
          usedBuf[bc] = 1;
          picked.push(bc);
          hero7[2 + bLen + bi] = bc;
          opp7[2 + bLen + bi] = bc;
        }

        const hScore = evalNFast(hero7, 7);
        let beaten = false;
        let ties = 0;

        for (let oi = 0; oi < opps.length; oi++) {
          opp7[0] = oppHands[oi * 2];
          opp7[1] = oppHands[oi * 2 + 1];
          const oScore = evalNFast(opp7, 7);
          if (oScore > hScore) { beaten = true; break; }
          if (oScore === hScore) ties++;
        }

        if (!beaten) {
          totalEq += ties === 0 ? 1.0 : (1.0 / (ties + 1));
        }
      }

      // Reset used marks
      for (let i = 0; i < picked.length; i++) usedBuf[picked[i]] = 0;
    }

    return Math.max(0.01, Math.min(0.99, totalEq / iterations));
  }

  function computeTableAdaptation(opps, dc) {
    if (dc.adaptScale <= 0) {
      return { bluffAdj: 0, trapAdj: 0, callDownAdj: 0, thinValueBonus: 0 };
    }
    // Aggregates silent session-only stats of active opponents in this pot
    let avgFoldToBet = 0.42, avgVpip = 0.34, avgAggr = 1.0, weightSum = 0;
    for (const opp of opps) {
      const st = opponentStat(opp.stats);
      const w = 0.25 + st.confidence * 0.75;
      avgFoldToBet += st.foldToBet * w;
      avgVpip += st.vpip * w;
      avgAggr += st.aggr * w;
      weightSum += w;
    }
    if (weightSum > 0) {
      avgFoldToBet /= weightSum;
      avgVpip /= weightSum;
      avgAggr /= weightSum;
    }
    // Positive bluffAdj -> opponents fold more, bluff slightly more
    // Negative bluffAdj -> opponents are sticky, bluff less & value bet thinner
    const bluffAdj = Math.max(-0.18, Math.min(0.18, (avgFoldToBet - 0.42) * 0.65));
    const trapAdj = Math.max(-0.08, Math.min(0.18, (avgAggr - 1.2) * 0.10));
    const callDownAdj = Math.max(-0.06, Math.min(0.08, (avgAggr - 1.3) * 0.05));
    const thinValueBonus = avgVpip > 0.44 ? 0.06 : 0.0;
    return {
      bluffAdj: bluffAdj * dc.adaptScale,
      trapAdj: trapAdj * dc.adaptScale,
      callDownAdj: callDownAdj * dc.adaptScale,
      thinValueBonus: thinValueBonus * dc.adaptScale
    };
  }

  function computePreflopDecision(ctx, p, arch, bounds, oppSeats, adapt) {
    const rngFn = ctx.rng || Math.random;
    const { toCall, maxTo, minRaiseTo, canCheck, canRaise } = bounds;
    const pot = Math.max(BIG_BLIND, ctx.pot);
    const pos = seatPositionLabel(p.id, ctx.players, ctx.dealerSeat, ctx.sbSeat, ctx.bbSeat);
    const effStack = Math.min(
      p.chips + p.streetBet,
      Math.max(...oppSeats.map(id => ctx.players[id].chips + ctx.players[id].streetBet), BIG_BLIND * 20)
    );
    const effBB = effStack / BIG_BLIND;
    const preS = preflopStrength(p.hole);
    const suited = p.hole[0].suit === p.hole[1].suit;
    const hi = Math.max(p.hole[0].rank, p.hole[1].rank);
    const lo = Math.min(p.hole[0].rank, p.hole[1].rank);
    const isPair = hi === lo;
    const isWheelAceSuited = suited && hi === 14 && lo <= 5;
    const isSuitedConn = suited && (hi - lo === 1) && lo >= 4;
    const rng = rngFn();

    // Base positional open threshold (higher = tighter)
    const posOpenMap = { UTG: 0.61, MP: 0.56, CO: 0.50, BTN: 0.42, SB: 0.45, BB: 0.45 };
    let openThresh = (posOpenMap[pos] ?? 0.52) - arch.openLoosen;

    // Deep-stack boost for implied-odds hands; short-stack tightens connectors
    if (effBB >= 55 && (isPair || isSuitedConn || isWheelAceSuited)) {
      openThresh -= 0.045;
    } else if (effBB <= 18 && isSuitedConn && hi <= 9) {
      openThresh += 0.06;
    }

    const limpers = ctx.players.filter(pl => pl.inHand && !pl.folded && pl.id !== p.id && ctx.handProfiles[pl.id].preflopAction === 'limp').length;

    // 1. Unraised pot (open-raise / limp / check BB option)
    if (ctx.preflopRaises === 0) {
      if (canCheck && pos === 'BB') {
        // BB option: raise strong hands or polarized bluffs, otherwise check
        const isoThresh = 0.70 - arch.openLoosen * 0.6;
        if (canRaise && (preS >= isoThresh || (isWheelAceSuited && rng < arch.light3Bet + adapt.bluffAdj))) {
          const raiseTo = clampRaise(BIG_BLIND * (3.0 + limpers * 0.9), minRaiseTo, maxTo);
          return { action: 'raise', amount: raiseTo };
        }
        return { action: 'check' };
      }

      // Short stack push-fold adjustment (< 14 BB)
      if (effBB <= 14 && canRaise && (preS >= 0.64 - arch.openLoosen * 0.5 || (isPair && hi >= 6))) {
        return { action: 'raise', amount: maxTo };
      }

      if (canRaise && preS >= openThresh) {
        // Standard open raise size: 2.2x-3.0x BB (+ limpers)
        const baseBB = (pos === 'BTN' || pos === 'CO') ? 2.5 : (pos === 'SB' ? 3.0 : 2.6);
        const mult = baseBB + limpers * 0.9 + (rng - 0.5) * 0.4;
        const target = clampRaise(BIG_BLIND * mult * arch.sizeMult, minRaiseTo, maxTo);
        // Occasional SB/BTN limp with speculative hand
        if (pos === 'SB' && limpers === 0 && preS < 0.60 && rng < 0.22 && toCall <= SMALL_BLIND) {
          return { action: 'call' };
        }
        return { action: 'raise', amount: target };
      }

      // Limp behind with speculative hands if cheap
      if (toCall <= BIG_BLIND && (limpers > 0 || pos === 'SB')) {
        const limpFloor = arch.styleKey === 'station' ? 0.30 : 0.40 - arch.openLoosen * 0.5;
        if (preS >= limpFloor || isPair || isSuitedConn || isWheelAceSuited) {
          if (p.styleKey === 'tag' && limpers === 0 && pos !== 'SB' && preS < 0.48) {
            return { action: 'fold' };
          }
          return { action: 'call' };
        }
      }

      return canCheck ? { action: 'check' } : { action: 'fold' };
    }

    // 2. Facing a Single Raise (open) -> Fold / Flat / 3-Bet
    if (ctx.preflopRaises === 1) {
      const potOdds = toCall / (pot + toCall);
      const isStealSpot = pos === 'BB' || pos === 'SB';
      const raiseSizeBB = ctx.currentBet / BIG_BLIND;
      const bigRaisePenalty = Math.max(0, (raiseSizeBB - 3.0) * 0.028);

      // Value 3-bet range
      const value3Bet = isPair && hi >= 11 || (hi === 14 && lo >= 13) || (hi === 14 && lo === 12 && suited);
      const edge3Bet = (isPair && hi >= 9) || (hi === 14 && lo >= 11) || (hi === 13 && lo === 12 && suited);
      const light3BetCand = isWheelAceSuited || isSuitedConn || (suited && hi === 13 && lo >= 8);

      if (canRaise && (value3Bet && rng < arch.threeBetFreq + 0.2)) {
        const mult = (pos === 'BTN' || pos === 'CO') ? 3.0 : 3.8;
        const target = clampRaise(ctx.currentBet * mult, minRaiseTo, maxTo);
        if (effBB <= 24 && (value3Bet || (isPair && hi >= 10))) return { action: 'raise', amount: maxTo };
        return { action: 'raise', amount: target };
      }

      if (canRaise && edge3Bet && rng < arch.threeBetFreq * 0.55) {
        const mult = (pos === 'BTN' || pos === 'CO') ? 3.0 : 3.7;
        return { action: 'raise', amount: clampRaise(ctx.currentBet * mult, minRaiseTo, maxTo) };
      }

      if (canRaise && light3BetCand && rng < (arch.light3Bet + Math.max(0, adapt.bluffAdj * 0.5)) && effBB >= 28) {
        const mult = (pos === 'BTN' || pos === 'CO') ? 3.0 : 3.6;
        return { action: 'raise', amount: clampRaise(ctx.currentBet * mult, minRaiseTo, maxTo) };
      }

      // Calling / defending range (BB defends wider vs steals)
      let callThresh = 0.54 - arch.defendLoosen + bigRaisePenalty;
      if (isStealSpot && pos === 'BB') callThresh -= 0.09; // BB defense vs steal
      if (effBB >= 50 && (isPair || isSuitedConn || isWheelAceSuited)) callThresh -= 0.05;
      if (potOdds <= 0.24) callThresh -= 0.05;

      // Never call off huge chunk of stack with weak hand
      if (toCall >= p.chips * 0.45 && preS < 0.72 && p.styleKey !== 'station') {
        return { action: 'fold' };
      }
      if (preS >= callThresh || (isStealSpot && pos === 'BB' && suited && toCall <= BIG_BLIND * 2.5 && preS >= 0.36)) {
        return { action: 'call' };
      }
      return { action: 'fold' };
    }

    // 3. Facing a 3-bet or 4-bet+ -> Narrow premium range
    const isFourBetSpot = ctx.preflopRaises >= 3;
    const jamHands = (isPair && hi >= 12) || (hi === 14 && lo === 13);
    const strongCallHands = (isPair && hi >= 9) || (hi === 14 && lo >= 12) || (suited && hi === 14 && lo === 11);

    if (canRaise && (jamHands && (isFourBetSpot || rng < 0.68 || effBB <= 40))) {
      const target = isFourBetSpot || effBB <= 45
        ? maxTo
        : clampRaise(ctx.currentBet * 2.35, minRaiseTo, maxTo);
      return { action: 'raise', amount: target };
    }
    if (!isFourBetSpot && canRaise && isWheelAceSuited && rng < arch.light3Bet * 0.35 && effBB >= 60) {
      return { action: 'raise', amount: clampRaise(ctx.currentBet * 2.3, minRaiseTo, maxTo) };
    }
    if (jamHands || (!isFourBetSpot && strongCallHands && toCall <= p.chips * 0.38)) {
      return { action: 'call' };
    }
    if (!isFourBetSpot && isPair && effBB >= 45 && toCall <= p.chips * 0.16) {
      return { action: 'call' }; // set-mining implied odds
    }
    if (toCall <= p.chips * 0.10 && preS >= 0.66) {
      return { action: 'call' };
    }
    return { action: 'fold' };
  }

  function computeAiDecision(ctx) {
    const rngFn = ctx.rng || Math.random;
    const p = ctx.player;
    const bounds = ctx.bounds;
    const { toCall, maxTo, minRaiseTo, canCheck, canRaise } = bounds;
    const pot = Math.max(BIG_BLIND, ctx.pot);
    const oppSeats = ctx.players
      .filter(pl => pl.inHand && !pl.folded && pl.id !== p.id)
      .map(pl => pl.id);

    if (oppSeats.length === 0) {
      return canCheck ? { action: 'check' } : { action: 'call' };
    }

    const dc = DIFF_CONFIG[ctx.difficulty] || DIFF_CONFIG.easy;
    const baseArch = getArchetypeParams(p.styleKey);
    const arch = {
      ...baseArch,
      openLoosen: baseArch.openLoosen + dc.openLoosen,
      defendLoosen: baseArch.defendLoosen + dc.defendLoosen,
      threeBetFreq: baseArch.threeBetFreq * dc.threeBetScale,
      light3Bet: baseArch.light3Bet * dc.bluffScale,
      cbetFreq: baseArch.cbetFreq * (ctx.difficulty === 'easy' ? 0.72 : (ctx.difficulty === 'medium' ? 0.88 : 1.0)),
      bluffFreq: baseArch.bluffFreq * dc.bluffScale,
      semiBluffFreq: baseArch.semiBluffFreq * dc.bluffScale,
      trapFreq: baseArch.trapFreq * dc.trapScale,
      stationBonus: baseArch.stationBonus + dc.stationExtra,
      eqNoiseBonus: baseArch.eqNoiseBonus || 0
    };
    const opps = oppSeats.map(id => ({ styleKey: ctx.players[id].styleKey, profile: ctx.handProfiles[id], stats: ctx.opponentStats[id], street: ctx.street }));
    const adapt = computeTableAdaptation(opps, dc);

    // Preflop: structured positional & stack-depth strategy
    if (ctx.street === 'preflop') {
      return computePreflopDecision(ctx, p, arch, bounds, oppSeats, adapt);
    }

    // Postflop: Board texture, draws, blockers + Weighted Range Monte Carlo Equity
    const info = analyzeBoardAndHand(p.hole, ctx.community);
    const potOdds = toCall / (pot + toCall);
    const mdf = pot / (pot + toCall); // Minimum Defense Frequency
    const rng = rngFn();
    const spr = Math.min(p.chips, Math.max(...oppSeats.map(id => ctx.players[id].chips), BIG_BLIND)) / pot;

    // Adaptive MC rollouts: deeper on big pots / river / facing large bets
    const isImportant = ctx.street === 'river' || ctx.preflopRaises >= 2 || toCall >= pot * 0.5 || toCall >= p.chips * 0.35;
    const iterations = isImportant ? dc.mcHigh : (canCheck ? dc.mcLow : Math.round((dc.mcLow + dc.mcHigh) * 0.5));
    let eq = estimateEquityMC(p.hole, ctx.community, opps, iterations, rngFn);
    const totalEqNoise = dc.eqNoise + (arch.eqNoiseBonus || 0);
    if (totalEqNoise > 0) {
      eq = Math.max(0.02, Math.min(0.98, eq + (rngFn() * 2 - 1) * totalEqNoise));
    }

    const isPFA = ctx.preflopAggressor === p.id;
    const pos = seatPositionLabel(p.id, ctx.players, ctx.dealerSeat, ctx.sbSeat, ctx.bbSeat);
    const isIP = pos === 'BTN' || pos === 'CO';
    const street = ctx.street;

    // ==================== FACING NO BET (CHECK / BET) ====================
    if (canCheck) {
      if (!canRaise) return { action: 'check' };

      // Dry vs wet board c-bet & value sizing
      const drySmallMult = (0.28 + rng * 0.08) * arch.sizeMult;
      const wetBigMult = (0.56 + rng * 0.18) * arch.sizeMult;
      const polMult = (0.78 + rng * 0.34) * arch.sizeMult;

      const baseBetMult = info.isDynamic ? wetBigMult : drySmallMult;

      // 1. Monster hands: value bet or slow-play/trap mix
      if (info.handTier === 'monster') {
        const trapChance = (info.isDynamic ? arch.trapFreq * 0.35 : arch.trapFreq) + adapt.trapAdj;
        if (street !== 'river' && rng < trapChance) {
          return { action: 'check' };
        }
        const sizeMult = street === 'river'
          ? (0.72 + rng * 0.42) * arch.sizeMult
          : (info.isDynamic ? wetBigMult : 0.48 + rng * 0.18);
        return { action: 'raise', amount: clampRaise(pot * sizeMult, minRaiseTo, maxTo) };
      }

      // 2. Strong hands (two pair, overpair, TPGK): value + protection
      if (info.handTier === 'strong' && eq >= 0.62) {
        const betFreq = 0.78 + (info.isDynamic ? 0.12 : -0.05) + (p.styleKey === 'station' ? -0.15 : 0);
        if (rng < betFreq) {
          const sizeMult = street === 'river'
            ? (0.52 + rng * 0.24) * arch.sizeMult
            : (info.isDynamic ? wetBigMult : 0.36 + rng * 0.18);
          return { action: 'raise', amount: clampRaise(pot * sizeMult, minRaiseTo, maxTo) };
        }
        return { action: 'check' };
      }

      // 3. Semi-bluffs with strong draws (FD / OESD)
      if (street !== 'river' && info.hasStrongDraw) {
        const semiFreq = arch.semiBluffFreq + (isPFA ? 0.12 : 0) + adapt.bluffAdj * 0.6;
        if (rng < semiFreq) {
          const sizeMult = info.hasNutFlushDraw ? (0.55 + rng * 0.2) : baseBetMult;
          return { action: 'raise', amount: clampRaise(pot * sizeMult, minRaiseTo, maxTo) };
        }
        return { action: 'check' };
      }

      // 4. Medium showdown value (weak top pair, second pair): thin value or check back
      if (info.handTier === 'medium') {
        const thinValThresh = street === 'river' ? (0.58 - adapt.thinValueBonus) : 0.56;
        const missThin = street === 'river' && dc.missThinValProb > 0 && rngFn() < dc.missThinValProb;
        if (!missThin && eq >= thinValThresh && rng < (0.34 * dc.thinValScale + adapt.thinValueBonus * 2 + (isIP ? 0.08 : -0.08))) {
          const sizeMult = street === 'river' ? 0.36 + rng * 0.12 : drySmallMult;
          return { action: 'raise', amount: clampRaise(pot * sizeMult, minRaiseTo, maxTo) };
        }
        return { action: 'check' }; // preserve showdown value
      }

      // 5. Continuation bet (flop) with PFA range advantage on dry boards
      if (street === 'flop' && isPFA && oppSeats.length <= 2) {
        const cbetProb = arch.cbetFreq + (info.isDynamic ? -0.14 : 0.14) + adapt.bluffAdj + (isIP ? 0.08 : -0.05);
        if (rng < cbetProb) {
          return { action: 'raise', amount: clampRaise(pot * baseBetMult, minRaiseTo, maxTo) };
        }
      }

      // 6. River polarized bluffs using key blockers (nut flush blocker / straight blocker)
      if (street === 'river' && info.handTier === 'air' && oppSeats.length <= 2) {
        const hasGoodBlocker = info.blocksNutFlush || (info.isMonotone && info.blocksFlush) || info.blocksStraight;
        const riverBluffProb = (hasGoodBlocker ? arch.bluffFreq * 1.35 : arch.bluffFreq * 0.45) + adapt.bluffAdj;
        if (rng < riverBluffProb && p.chips >= pot * 0.55) {
          return { action: 'raise', amount: clampRaise(pot * polMult, minRaiseTo, maxTo) };
        }
      }

      // 7. Turn delayed c-bet / probe / gutshot bluff
      if (street === 'turn' && info.handTier !== 'weak' && oppSeats.length === 1) {
        const turnBluffProb = (info.hasGutshot || info.blocksFlush ? arch.bluffFreq * 0.95 : arch.bluffFreq * 0.45) + adapt.bluffAdj;
        if (rng < turnBluffProb) {
          return { action: 'raise', amount: clampRaise(pot * (0.50 + rng * 0.2), minRaiseTo, maxTo) };
        }
      }

      return { action: 'check' };
    }

    // ==================== FACING A BET (FOLD / CALL / RAISE) ====================
    // Implied odds bonus on deep stacks when holding live draws
    const impliedBonus = (street !== 'river' && spr >= 1.5 && info.hasStrongDraw)
      ? 0.08
      : (street !== 'river' && spr >= 2.0 && info.hasGutshot ? 0.04 : 0);

    // Effective equity comparing MC equity + implied odds against pot odds
    const effEq = eq + impliedBonus + arch.stationBonus * 0.5 + adapt.callDownAdj;

    // 1. Value raise / check-raise with monsters
    if (canRaise && (info.handTier === 'monster' || eq >= 0.84)) {
      const trapChance = (street !== 'river' ? arch.trapFreq * 0.55 + adapt.trapAdj : 0.08);
      if (rng >= trapChance) {
        const raiseAmt = ctx.currentBet + Math.round(pot * (0.65 + rng * 0.45) * arch.sizeMult);
        if (spr <= 1.2 || raiseAmt >= maxTo * 0.8) {
          return { action: 'raise', amount: maxTo };
        }
        return { action: 'raise', amount: clampRaise(raiseAmt, minRaiseTo, maxTo) };
      }
      return { action: 'call' };
    }

    // 2. Semi-bluff raise with strong draws (especially IP/multi-equity or LAG)
    if (canRaise && street !== 'river' && info.hasStrongDraw && toCall <= pot * 0.65 && spr >= 1.3) {
      const srFreq = arch.semiBluffFreq * 0.42 + (info.hasNutFlushDraw ? 0.14 : 0) + adapt.bluffAdj * 0.5;
      if (rng < srFreq) {
        const raiseTo = ctx.currentBet + Math.round(pot * (0.68 + rng * 0.25) * arch.sizeMult);
        return { action: 'raise', amount: clampRaise(raiseTo, minRaiseTo, maxTo) };
      }
    }

    // 3. Polarized bluff-raise on river with nut blocker (rare, human-like)
    if (canRaise && street === 'river' && info.handTier === 'air' && info.blocksNutFlush && toCall <= pot * 0.7 && p.chips > toCall * 2.5) {
      if (rng < (arch.bluffFreq * 0.35 + Math.max(0, adapt.bluffAdj * 0.5))) {
        const raiseTo = ctx.currentBet + Math.round(pot * (0.85 + rng * 0.25));
        return { action: 'raise', amount: clampRaise(raiseTo, minRaiseTo, maxTo) };
      }
    }

    // 4. Pot odds & MDF-informed call vs fold
    const callEdge = effEq - potOdds;
    if (callEdge >= -0.015) {
      // Guard against calling off huge stack on river with bluff-catcher vs tight player
      if (street === 'river' && toCall >= p.chips * 0.6 && eq < 0.48 && p.styleKey !== 'station') {
        return { action: 'fold' };
      }
      return { action: 'call' };
    }

    // MDF defense against small c-bets (avoid overfolding vs tiny bets)
    if (toCall <= pot * 0.36 && (info.handTier !== 'air' || info.hasBackdoorFD || info.blocksFlush)) {
      const defendProb = Math.min(0.85, mdf * 0.72 + arch.stationBonus);
      if (rng < defendProb && eq >= potOdds * 0.72) {
        return { action: 'call' };
      }
    }

    // Calling station sticky mood on non-enormous bets with any pair/draw
    if (p.styleKey === 'station' && toCall <= pot * 0.65 && (info.cat >= 1 || info.hasFlushDraw || info.hasOESD)) {
      if (rng < 0.58) return { action: 'call' };
    }

    return { action: 'fold' };
  }

  return {
    seatPositionLabel, opponentStat, analyzeBoardAndHand, opponentHandWeight,
    estimateEquityMC, computeTableAdaptation, computePreflopDecision, computeAiDecision
  };
});
