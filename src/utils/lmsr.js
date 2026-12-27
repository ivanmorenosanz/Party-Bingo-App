/**
 * LMSR (Logarithmic Market Scoring Rule) + game mode helpers.
 *
 * Single source of truth lives in ../../shared/gameModes.js so the Node server
 * and the Vite frontend always agree on board geometry, game modes and pricing.
 * This module simply re-exports those helpers and adds UI formatters.
 */
export {
  LMSR_B,
  GAME_MODES,
  GAME_MODE_LIST,
  normalizeGameMode,
  getBoardLines,
  getDerivedMarketDefinitions,
  evaluateBoardState,
  lmsrCost,
  lmsrPrice,
  sharesForProbability,
  calculateBuyQuote,
  calculateSellQuote,
  estimateDerivedProbability,
} from '../../shared/gameModes.js';

/**
 * Format a coin amount with thousands separators (e.g. 1234 -> "1,234").
 * Coins are whole numbers; fractional inputs are rounded.
 */
export function formatCoins(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  return rounded.toLocaleString('en-US');
}

/**
 * Format a probability (0..1) as a rounded percentage ("0.58" -> "58%").
 * Values above 1 are treated as already-percentages only if they are not
 * plausibly fractional; LMSR prices always live in 0..1 so we clamp there.
 */
export function formatPct(prob) {
  const n = Number(prob);
  if (!Number.isFinite(n)) return '0%';
  const clamped = Math.min(1, Math.max(0, n));
  return `${Math.round(clamped * 100)}%`;
}

/**
 * Format a coin delta with an explicit sign ("+120", "-45", "0").
 */
export function formatSignedCoins(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  if (rounded > 0) return `+${rounded.toLocaleString('en-US')}`;
  if (rounded < 0) return `-${Math.abs(rounded).toLocaleString('en-US')}`;
  return '0';
}
