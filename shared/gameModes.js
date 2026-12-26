/**
 * Shared game mode definitions, board geometry, board evaluation and LMSR math.
 *
 * Zero Node-only imports: this file is imported by both the Node server and the
 * Vite frontend, so keep it pure ESM / platform-neutral.
 */

export const LMSR_B = 100;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// ---------------------------------------------------------------------------
// Game modes
// ---------------------------------------------------------------------------

export const GAME_MODES = {
  market_bingo: {
    id: 'market_bingo',
    name: 'Market Bingo',
    shortName: 'Market',
    badge: 'LIVE ODDS',
    tagline: 'Trade every square like a prediction market',
    description:
      'Trade YES/NO on individual squares, rows, columns, diagonals and the Full Board with live LMSR odds.',
    rules: [
      'Every square is its own LMSR prediction market priced from 1¢ to 99¢.',
      'Buy YES or NO shares on squares, lines (rows, columns, diagonals) and the Full Board.',
      'Each winning share pays out 100 coins when its market resolves YES.',
      'Prices update instantly with every trade, so early entries get better odds.',
    ],
    payoutTiers: [{ label: 'Winning share', payout: '100 coins', share: 1 }],
    accent: 'blue',
    supportsMarket: true,
    supportsRoom: true,
  },
  first_to_line: {
    id: 'first_to_line',
    name: 'First to Line',
    shortName: 'Sprint',
    badge: 'SPRINT',
    tagline: 'First completed line wins the whole round',
    description:
      'Sprint mode: the first completed Row, Column, or Diagonal wins immediately and settles the round.',
    rules: [
      'Trades run on squares and lines with live LMSR odds.',
      'As soon as any Row, Column or Diagonal completes, the round ends immediately.',
      'Winners are settled on the spot — no waiting for the rest of the board.',
      'Call the first line correctly and claim 100 coins per winning share.',
    ],
    payoutTiers: [{ label: 'First line', payout: '100 coins / share', share: 1 }],
    accent: 'emerald',
    supportsMarket: true,
    supportsRoom: true,
  },
  progressive: {
    id: 'progressive',
    name: 'Progressive Bingo',
    shortName: 'Progressive',
    badge: 'JACKPOT',
    tagline: 'Escalating tiers from first line to full blackout',
    description:
      'Escalating payouts: 1 Line (1.5x / 25% pot), 2 Lines (2.5x / 30% pot), Full Board Blackout (5.0x / 45% pot). Live square hits settle milestones mid-game.',
    rules: [
      'Tier 1 — 1 Line: 1.5x multiplier, 25% of the prize pot.',
      'Tier 2 — 2 Lines: 2.5x multiplier, 30% of the prize pot.',
      'Tier 3 — Full Board Blackout: 5.0x multiplier, 45% of the prize pot.',
      'Live square hits settle milestones mid-game as soon as each tier is reached.',
    ],
    payoutTiers: [
      { label: '1 Line', payout: '1.5x', share: 0.25 },
      { label: '2 Lines', payout: '2.5x', share: 0.3 },
      { label: 'Full Board Blackout', payout: '5.0x', share: 0.45 },
    ],
    accent: 'amber',
    supportsMarket: true,
    supportsRoom: true,
  },
  crowd_shuffle: {
    id: 'crowd_shuffle',
    name: 'Crowd Shuffle',
    shortName: 'Shuffle',
    badge: 'PARTY',
    tagline: 'Build the board together, then shuffle and play',
    description:
      'Collaborative party pool: players submit tiles, the server shuffles boards, and First Line (35%) and Full Board (65%) both pay out.',
    rules: [
      'Players submit tiles to a shared party pool.',
      'The server shuffles submissions into each player board.',
      'First Line pays 35% of the pool; Full Board pays 65% of the pool.',
      'Both milestones pay out — perfect for big group rooms and 4x4 boards.',
    ],
    payoutTiers: [
      { label: 'First Line', payout: '35% pot', share: 0.35 },
      { label: 'Full Board', payout: '65% pot', share: 0.65 },
    ],
    accent: 'purple',
    supportsMarket: true,
    supportsRoom: true,
  },
};

export const GAME_MODE_LIST = Object.values(GAME_MODES);

export function normalizeGameMode(mode) {
  if (typeof mode === 'string') {
    const key = mode.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(GAME_MODES, key)) return key;
    if (key === 'classic' || key === 'blackout' || key === 'standard') {
      return 'progressive';
    }
  }
  return 'market_bingo';
}

// ---------------------------------------------------------------------------
// Board geometry
// ---------------------------------------------------------------------------

export function getBoardLines(gridSize = 3) {
  const n = Math.max(2, Math.floor(Number(gridSize) || 3));
  const lines = [];

  for (let r = 0; r < n; r += 1) {
    lines.push({
      code: `R${r + 1}`,
      marketType: 'row',
      label: `Row ${r + 1}`,
      positions: Array.from({ length: n }, (_, c) => r * n + c),
    });
  }

  for (let c = 0; c < n; c += 1) {
    lines.push({
      code: `C${c + 1}`,
      marketType: 'col',
      label: `Column ${c + 1}`,
      positions: Array.from({ length: n }, (_, r) => r * n + c),
    });
  }

  lines.push({
    code: 'D1',
    marketType: 'diag',
    label: 'Main Diagonal',
    positions: Array.from({ length: n }, (_, i) => i * n + i),
  });

  lines.push({
    code: 'D2',
    marketType: 'diag',
    label: 'Anti Diagonal',
    positions: Array.from({ length: n }, (_, i) => i * n + (n - 1 - i)),
  });

  return lines;
}

export function getDerivedMarketDefinitions(gridSize = 3, gameMode = 'market_bingo') {
  const mode = normalizeGameMode(gameMode);
  const n = Math.max(2, Math.floor(Number(gridSize) || 3));
  const lineMultiplier = mode === 'progressive' ? 1.5 : 1.0;

  const definitions = getBoardLines(n).map((line) => ({
    code: line.code,
    marketType: line.marketType,
    label: line.label,
    positions: [...line.positions],
    multiplier: lineMultiplier,
  }));

  if (mode === 'progressive') {
    definitions.push({
      code: 'TWO_LINES',
      marketType: 'two_lines',
      label: 'Any 2 Lines',
      positions: [],
      multiplier: 2.5,
    });
  }

  definitions.push({
    code: 'FULL_BOARD',
    marketType: 'full_board',
    label: 'Full Board (Blackout)',
    positions: Array.from({ length: n * n }, (_, i) => i),
    multiplier: mode === 'progressive' ? 5.0 : 1.0,
  });

  return definitions;
}

// ---------------------------------------------------------------------------
// Board evaluation
// ---------------------------------------------------------------------------

function getSquareOutcome(square) {
  const outcome = square?.resolved_outcome;
  if (outcome === 1 || outcome === true || square?.status === 'yes') return 'hit';
  if (outcome === 0 || outcome === false) return 'miss';
  return 'open';
}

export function evaluateBoardState(squares = [], gridSize = 3) {
  const n = Math.max(2, Math.floor(Number(gridSize) || 3));
  const total = n * n;
  const byPosition = new Map();

  (Array.isArray(squares) ? squares : []).forEach((square, index) => {
    if (!square) return;
    const pos = Number.isInteger(square.position) ? square.position : index;
    if (pos >= 0 && pos < total) byPosition.set(pos, square);
  });

  let hitCount = 0;
  let missCount = 0;
  let openCount = 0;

  for (let i = 0; i < total; i += 1) {
    const outcome = getSquareOutcome(byPosition.get(i));
    if (outcome === 'hit') hitCount += 1;
    else if (outcome === 'miss') missCount += 1;
    else openCount += 1;
  }

  const completedLines = [];
  const deadLines = [];
  const possibleLines = [];
  const lineStates = [];

  for (const line of getBoardLines(n)) {
    let hits = 0;
    let misses = 0;
    let open = 0;

    for (const pos of line.positions) {
      const outcome = getSquareOutcome(byPosition.get(pos));
      if (outcome === 'hit') hits += 1;
      else if (outcome === 'miss') misses += 1;
      else open += 1;
    }

    let state = 'possible';
    if (misses > 0) state = 'dead';
    else if (hits === line.positions.length) state = 'completed';
    else state = 'possible';

    const stateEntry = {
      code: line.code,
      marketType: line.marketType,
      label: line.label,
      positions: [...line.positions],
      state,
      hits,
      misses,
      open,
    };
    lineStates.push(stateEntry);

    if (state === 'completed') completedLines.push(line.code);
    else if (state === 'dead') deadLines.push(line.code);
    else possibleLines.push(line.code);
  }

  const isFullBoard = total > 0 && hitCount === total;
  const isFullBoardDead = missCount > 0;

  return {
    completedLines,
    deadLines,
    possibleLines,
    completedLineCount: completedLines.length,
    isFullBoard,
    isFullBoardDead,
    hitCount,
    missCount,
    openCount,
    lineStates,
  };
}

// ---------------------------------------------------------------------------
// LMSR market making (numerically stable)
// ---------------------------------------------------------------------------

export function lmsrCost(qYes, qNo, b = LMSR_B) {
  const liquidity = Math.max(1e-6, Number(b) || LMSR_B);
  const a = Number(qYes) / liquidity;
  const c = Number(qNo) / liquidity;
  const m = Math.max(a, c);
  if (!Number.isFinite(m)) return m;
  return liquidity * (m + Math.log(Math.exp(a - m) + Math.exp(c - m)));
}

export function lmsrPrice(qYes, qNo, b = LMSR_B) {
  const liquidity = Math.max(1e-6, Number(b) || LMSR_B);
  const diff = (Number(qYes) - Number(qNo)) / liquidity;
  let price;
  if (diff >= 0) {
    price = 1 / (1 + Math.exp(-diff));
  } else {
    const e = Math.exp(diff);
    price = e / (1 + e);
  }
  if (!Number.isFinite(price)) price = 0.5;
  return clamp(price, 0.01, 0.99);
}

export function sharesForProbability(prob, b = LMSR_B) {
  const liquidity = Math.max(1e-6, Number(b) || LMSR_B);
  const p = clamp(Number.isFinite(Number(prob)) ? Number(prob) : 0.5, 0.04, 0.96);
  const yesShares = p >= 0.5 ? liquidity * Math.log(p / (1 - p)) : 0;
  const noShares = p < 0.5 ? liquidity * Math.log((1 - p) / p) : 0;
  return { yesShares, noShares };
}

export function calculateBuyQuote(qYes, qNo, direction, shares, b = LMSR_B) {
  const liquidity = Math.max(1e-6, Number(b) || LMSR_B);
  const dir = String(direction || '').toUpperCase() === 'NO' ? 'NO' : 'YES';
  const qty = Math.max(0, Number(shares) || 0);
  const startYes = Number(qYes) || 0;
  const startNo = Number(qNo) || 0;

  const oldPrice = lmsrPrice(startYes, startNo, liquidity);
  const oldCost = lmsrCost(startYes, startNo, liquidity);
  const newYesShares = dir === 'YES' ? startYes + qty : startYes;
  const newNoShares = dir === 'NO' ? startNo + qty : startNo;
  const newCost = lmsrCost(newYesShares, newNoShares, liquidity);
  const newPrice = lmsrPrice(newYesShares, newNoShares, liquidity);

  const costCoins = Math.max(1, Math.ceil((newCost - oldCost) * 100));
  const maxPayout = qty * 100;
  const avgPrice = maxPayout > 0 ? costCoins / maxPayout : oldPrice;
  const profitIfWin = maxPayout - costCoins;
  const roiPercent = costCoins > 0 ? (profitIfWin / costCoins) * 100 : 0;
  const priceImpact = Math.abs(newPrice - oldPrice);

  return {
    costCoins,
    newYesShares,
    newNoShares,
    oldPrice,
    newPrice,
    avgPrice,
    maxPayout,
    profitIfWin,
    roiPercent,
    priceImpact,
  };
}

export function calculateSellQuote(qYes, qNo, direction, shares, b = LMSR_B) {
  const liquidity = Math.max(1e-6, Number(b) || LMSR_B);
  const dir = String(direction || '').toUpperCase() === 'NO' ? 'NO' : 'YES';
  const qty = Math.max(0, Number(shares) || 0);
  const startYes = Number(qYes) || 0;
  const startNo = Number(qNo) || 0;

  const oldPrice = lmsrPrice(startYes, startNo, liquidity);
  const oldCost = lmsrCost(startYes, startNo, liquidity);
  const newYesShares = dir === 'YES' ? Math.max(0, startYes - qty) : startYes;
  const newNoShares = dir === 'NO' ? Math.max(0, startNo - qty) : startNo;
  const newCost = lmsrCost(newYesShares, newNoShares, liquidity);
  const newPrice = lmsrPrice(newYesShares, newNoShares, liquidity);

  const proceedsCoins = Math.max(1, Math.floor((oldCost - newCost) * 100));
  const maxPayout = qty * 100;
  const avgPrice = maxPayout > 0 ? proceedsCoins / maxPayout : oldPrice;
  const priceImpact = Math.abs(newPrice - oldPrice);

  return {
    proceedsCoins,
    newYesShares,
    newNoShares,
    oldPrice,
    newPrice,
    avgPrice,
    priceImpact,
  };
}

// ---------------------------------------------------------------------------
// Derived market probability estimates
// ---------------------------------------------------------------------------

function probabilityAt(squareProbs, position) {
  let raw;
  if (Array.isArray(squareProbs)) {
    raw = squareProbs[position];
  } else if (squareProbs && typeof squareProbs === 'object') {
    raw = squareProbs[position] ?? squareProbs[String(position)];
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) return 0.5;
  return clamp(value, 0.01, 0.99);
}

function inferGridSize(squareProbs) {
  if (Array.isArray(squareProbs) && squareProbs.length > 0) {
    const root = Math.round(Math.sqrt(squareProbs.length));
    if (root * root === squareProbs.length) return root;
  }
  return 3;
}

export function estimateDerivedProbability(squareProbs, marketType, positions = []) {
  if (marketType === 'two_lines') {
    const gridSize = inferGridSize(squareProbs);
    const lines = getBoardLines(gridSize);
    const lineProbabilities = lines.map((line) => {
      const product = line.positions.reduce(
        (acc, pos) => acc * probabilityAt(squareProbs, pos),
        1
      );
      return clamp(product * 1.15, 0.01, 0.99);
    });
    const avgLineProb =
      lineProbabilities.reduce((acc, p) => acc + p, 0) / Math.max(1, lineProbabilities.length);
    return clamp(avgLineProb * 0.65, 0.05, 0.72);
  }

  if (marketType === 'full_board') {
    let positionsToUse = Array.isArray(positions) ? positions : [];
    if (positionsToUse.length === 0) {
      if (Array.isArray(squareProbs)) {
        positionsToUse = Array.from({ length: squareProbs.length }, (_, i) => i);
      } else if (squareProbs && typeof squareProbs === 'object') {
        positionsToUse = Object.keys(squareProbs).map((k) => Number(k));
      }
    }
    const product = positionsToUse.reduce(
      (acc, pos) => acc * probabilityAt(squareProbs, pos),
      1
    );
    return clamp(Math.pow(product, 0.65), 0.04, 0.55);
  }

  // Row / column / diagonal (default line behavior)
  const product = (Array.isArray(positions) ? positions : []).reduce(
    (acc, pos) => acc * probabilityAt(squareProbs, pos),
    1
  );
  return clamp(product * 1.15, 0.06, 0.88);
}
