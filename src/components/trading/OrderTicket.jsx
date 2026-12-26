import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import {
  LMSR_B,
  calculateBuyQuote,
  calculateSellQuote,
  evaluateBoardState,
  formatCoins,
  normalizeGameMode,
} from '../../utils/lmsr';
import { marketsAPI } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { usePositions } from '../../context/PositionsContext';
import { useToast } from '../../context/ToastContext';

/**
 * Polymarket / Kalshi style order slip (356px column, sticky on desktop).
 *
 * Props:
 *   bingo           — normalized bingo (gameMode, status, squares, boardState)
 *   market          — selected square or derived market (normalized)
 *   marketKind      — 'square' | 'row' | 'col' | 'diag' | 'two_lines' | 'full_board'
 *   onTradeSuccess  — (res.body) => void, called after a successful fill
 *   directionSignal — optional { marketId, direction: 'YES'|'NO', side, nonce }
 *                     used by the page / Lines & Odds table to preselect a side
 *
 * NEVER calls spendCoins(): the trade endpoint debits the wallet atomically and
 * returns the authoritative `newBalance`, which we apply with syncBalance().
 */

const PROGRESSIVE_BONUS_RATE = {
  row: 0.25,
  col: 0.25,
  diag: 0.25,
  two_lines: 0.5,
  full_board: 1.0,
};

const TONE_CLASSES = {
  positive: 'text-emerald-500',
  negative: 'text-rose-500',
  amber: 'text-amber-500',
};

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0));
const cents = (probability) => Math.round(clamp01(probability) * 100);

function fmtShares(value) {
  const n = Number(value) || 0;
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function contractBadge(marketKind, market) {
  switch (marketKind) {
    case 'square': {
      const pos = Number.isInteger(Number(market?.position)) ? Number(market.position) : 0;
      return `Square #${pos + 1}`;
    }
    case 'row':
      return market?.label || (market?.code ? `Row ${String(market.code).replace(/^R/i, '')}` : 'Row');
    case 'col':
      return market?.label || (market?.code ? `Column ${String(market.code).replace(/^C/i, '')}` : 'Column');
    case 'diag':
      return market?.label || (market?.code === 'D2' ? 'Anti Diagonal' : 'Main Diagonal');
    case 'two_lines':
      return market?.label || 'Any 2 Lines';
    case 'full_board':
      return 'Full Board';
    default:
      return market?.label || 'Contract';
  }
}

function progressiveBonusRate(gameMode, marketKind) {
  if (marketKind === 'square') return 0;
  if (normalizeGameMode(gameMode) !== 'progressive') return 0;
  return PROGRESSIVE_BONUS_RATE[marketKind] || 0;
}

/**
 * Resolve the final outcome (1 = YES/HIT, 0 = NO/MISS, null = still open).
 * Prefers the server outcome, then falls back to the live board geometry.
 */
function computeResolvedOutcome(bingo, market, marketKind) {
  const raw = market?.resolvedOutcome ?? market?.resolved_outcome;
  if (raw === 1 || raw === true) return 1;
  if (raw === 0 || raw === false) return 0;

  const mStatus = String(market?.status || '').toLowerCase();
  const bStatus = String(bingo?.status || '').toLowerCase();
  const bResolved = ['resolved', 'ended', 'finalized'].includes(bStatus);
  const mClosed = ['resolved', 'settled', 'closed'].includes(mStatus);

  let board = bingo?.boardState;
  if (!board || !Array.isArray(board.lineStates)) {
    board = bingo?.squares ? evaluateBoardState(bingo.squares, bingo?.gridSize || 3) : null;
  }

  if (marketKind === 'square') {
    const list = bingo?.squares || [];
    const sq =
      list.find((s) => s.id === market?.id) || list[Number(market?.position) || 0];
    const sqOutcome = sq?.resolvedOutcome ?? sq?.resolved_outcome;
    if (sqOutcome === 1 || sqOutcome === true) return 1;
    if (sqOutcome === 0 || sqOutcome === false) return 0;
    if (mClosed || bResolved) return 0;
    return null;
  }

  if (board) {
    if (marketKind === 'row' || marketKind === 'col' || marketKind === 'diag') {
      if ((board.completedLines || []).includes(market?.code)) return 1;
      if ((board.deadLines || []).includes(market?.code)) return 0;
    } else if (marketKind === 'two_lines') {
      if ((board.completedLineCount || 0) >= 2) return 1;
      if ((board.completedLineCount || 0) + (board.possibleLines?.length || 0) < 2) return 0;
    } else if (marketKind === 'full_board') {
      if (board.isFullBoard) return 1;
      if (board.isFullBoardDead) return 0;
    }
  }

  if (mClosed || bResolved) return 0;
  return null;
}

/** Largest whole share count whose LMSR buy quote fits in the budget. */
function estimateMaxAffordableShares(qYes, qNo, direction, budget, liquidity) {
  const cap = Math.max(0, Math.floor(Number(budget) || 0));
  if (cap <= 0) return 0;
  if (calculateBuyQuote(qYes, qNo, direction, 1, liquidity).costCoins > cap) return 0;

  const HARD_CAP = 100000;
  let lo = 1;
  let hi = 2;
  while (hi < HARD_CAP && calculateBuyQuote(qYes, qNo, direction, hi, liquidity).costCoins <= cap) {
    lo = hi;
    hi *= 2;
  }
  hi = Math.min(hi, HARD_CAP);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (calculateBuyQuote(qYes, qNo, direction, mid, liquidity).costCoins <= cap) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function signedCoins(value) {
  const rounded = Math.round(Number(value) || 0);
  if (rounded > 0) return `+${formatCoins(rounded)}`;
  if (rounded < 0) return `-${formatCoins(Math.abs(rounded))}`;
  return '0';
}

function signedPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0.0%';
  const sign = n > 0.0001 ? '+' : n < -0.0001 ? '-' : '';
  return `${sign}${Math.abs(n).toFixed(1)}%`;
}

export default function OrderTicket({
  bingo,
  market,
  marketKind = 'square',
  onTradeSuccess,
  directionSignal = null,
}) {
  const { user, loginAsGuest } = useAuth();
  const { coins, syncBalance } = useWallet();
  const { positions, refreshPositions } = usePositions();
  const { toast } = useToast();

  const [side, setSide] = useState('BUY');
  const [direction, setDirection] = useState('YES');
  const [qtyInput, setQtyInput] = useState('10');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const seenSignalRef = useRef(0);

  const marketId = market?.id;
  const isAuthenticated = Boolean(user?.id);

  // Fresh quantity + cleared errors whenever the selected contract changes
  useEffect(() => {
    setQtyInput('10');
    setErrorMsg('');
  }, [marketId]);

  // Apply external direction requests (Lines & Odds table / mobile quick bar)
  useEffect(() => {
    if (!directionSignal) return;
    const nonce = Number(directionSignal.nonce) || 0;
    if (nonce <= seenSignalRef.current) return;
    seenSignalRef.current = nonce;
    if (directionSignal.marketId && marketId && directionSignal.marketId !== marketId) return;
    if (directionSignal.direction) {
      setDirection(String(directionSignal.direction).toUpperCase() === 'NO' ? 'NO' : 'YES');
    }
    if (directionSignal.side) {
      setSide(String(directionSignal.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY');
    }
    setErrorMsg('');
  }, [directionSignal, marketId]);

  // Net shares held on this market, split by outcome + cost basis per share
  const holdings = useMemo(() => {
    const acc = {
      YES: 0,
      NO: 0,
      costByDir: { YES: 0, NO: 0 },
      entryByDir: { YES: 0, NO: 0 },
    };
    (Array.isArray(positions) ? positions : []).forEach((position) => {
      if (!position || position.marketId !== marketId) return;
      const net = Number(position.netShares);
      if (!Number.isFinite(net) || net <= 0) return;
      const dir = String(position.direction || position.side || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES';
      acc[dir] += net;
      const avg = Number(position.avgEntryPrice);
      const basis =
        Number.isFinite(avg) && avg > 0
          ? net * avg * 100
          : Number(position.totalInvested) > 0
            ? (Number(position.totalInvested) * net) / Math.max(1, Number(position.boughtShares) || net)
            : 0;
      acc.costByDir[dir] += basis;
      acc.entryByDir[dir] += basis;
    });
    return acc;
  }, [positions, marketId]);

  const yesPrice = clamp01(Number(market?.yesPrice ?? market?.currentPrice ?? 0.5));
  const noPrice = clamp01(Number(market?.noPrice ?? 1 - yesPrice));
  const yesCents = cents(yesPrice);
  const noCents = cents(noPrice);

  const outcome = useMemo(
    () => computeResolvedOutcome(bingo, market, marketKind),
    [bingo, market, marketKind]
  );
  const isResolved = outcome !== null;
  const hit = outcome === 1;

  const qty = Math.max(0, Math.floor(Number(qtyInput) || 0));
  const qYes = Number(market?.yesShares) || 0;
  const qNo = Number(market?.noShares) || 0;
  const liquidity = Number(market?.liquidity) || LMSR_B;

  const hasBonus = marketKind !== 'square' && progressiveBonusRate(bingo?.gameMode, marketKind) > 0;
  const bonusRate = hasBonus ? progressiveBonusRate(bingo?.gameMode, marketKind) : 0;
  const bonusPct = Math.round(bonusRate * 100);

  const quote = useMemo(() => {
    if (!market || qty <= 0 || isResolved) return null;
    return side === 'BUY'
      ? calculateBuyQuote(qYes, qNo, direction, qty, liquidity)
      : calculateSellQuote(qYes, qNo, direction, qty, liquidity);
  }, [market, qty, side, direction, isResolved, qYes, qNo, liquidity]);

  const available = holdings[direction] || 0;
  const enoughShares = side === 'BUY' || qty <= available + 1e-9;
  const affordable = side === 'SELL' || !isAuthenticated || !quote || quote.costCoins <= coins;
  const canSubmit = Boolean(market?.id) && qty >= 1 && Boolean(quote) && enoughShares && affordable;

  const dirWord = direction === 'YES' ? 'Yes' : 'No';
  const actionWord = side === 'BUY' ? 'Buy' : 'Sell';
  const coinsMoved = quote ? (side === 'BUY' ? quote.costCoins : quote.proceedsCoins) : 0;

  /* ---------------------------------------------------------------------- */
  /* Handlers                                                               */
  /* ---------------------------------------------------------------------- */

  const addShares = (delta) => {
    const current = Math.max(0, Math.floor(Number(qtyInput) || 0));
    let next = current + delta;
    if (side === 'SELL') {
      const cap = Math.max(0, Math.floor(available + 1e-9));
      next = Math.min(next, cap);
    } else {
      next = Math.min(next, 100000);
    }
    setQtyInput(next > 0 ? String(next) : '');
    setErrorMsg('');
  };

  const handleMax = () => {
    if (side === 'SELL') {
      const cap = Math.max(0, Math.floor(available + 1e-9));
      setQtyInput(cap > 0 ? String(cap) : '');
    } else {
      const budget = isAuthenticated ? Number(coins) || 0 : 1000;
      const max = estimateMaxAffordableShares(qYes, qNo, direction, budget, liquidity);
      setQtyInput(max > 0 ? String(max) : '');
    }
    setErrorMsg('');
  };

  const handleSubmit = async (event) => {
    event?.preventDefault?.();
    if (submitting || !canSubmit || isResolved) return;
    setErrorMsg('');
    setSubmitting(true);
    try {
      let uid = user?.id;
      if (!uid) {
        const guest = await loginAsGuest();
        uid = guest?.id;
        if (!uid) throw new Error('Could not start a guest session');
        toast.info('Continuing as guest with 1,000 coins', 'Guest session');
      }

      const res = await marketsAPI.trade(market.id, {
        userId: uid,
        direction,
        side,
        shares: qty,
      });

      // Authoritative balance from the trade endpoint — never spendCoins() here
      if (res?.newBalance !== undefined && res?.newBalance !== null) {
        syncBalance(res.newBalance);
      }
      if (typeof refreshPositions === 'function') {
        await refreshPositions();
      }

      const filledCoins =
        side === 'BUY'
          ? res?.quote?.costCoins ?? res?.trade?.costCoins ?? quote.costCoins
          : res?.quote?.proceedsCoins ?? res?.trade?.proceedsCoins ?? quote.proceedsCoins;
      const verb = side === 'BUY' ? 'Bought' : 'Sold';
      toast.success(
        `${verb} ${qty} ${direction} shares on ${contractBadge(marketKind, market)} for ${formatCoins(filledCoins)} coins`,
        'Order filled'
      );
      if (typeof onTradeSuccess === 'function') onTradeSuccess(res);
    } catch (err) {
      if (err?.data?.balance !== undefined && err?.data?.balance !== null) {
        syncBalance(err.data.balance);
      }
      const message =
        err?.message === 'OFFLINE'
          ? 'Network unavailable — check your connection and try again.'
          : err?.message || 'Order could not be placed.';
      setErrorMsg(message);
      toast.error(message, 'Order rejected');
    } finally {
      setSubmitting(false);
    }
  };

  /* ---------------------------------------------------------------------- */
  /* Empty / placeholder                                                    */
  /* ---------------------------------------------------------------------- */

  if (!market) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 lg:sticky lg:top-[76px]">
        <p className="text-[13px] font-semibold text-[var(--text-primary)]">Order Ticket</p>
        <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          Select a square, row, column, diagonal or the Full Board on the matrix to trade.
        </p>
      </div>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Derived display values                                                 */
  /* ---------------------------------------------------------------------- */

  const badge = contractBadge(marketKind, market);
  const headline =
    marketKind === 'square' ? market.description || badge : market.label || badge;
  const positionsList = Array.isArray(market.squarePositions) ? market.squarePositions : [];
  const subline =
    marketKind === 'square'
      ? null
      : marketKind === 'full_board'
        ? `All ${(Number(bingo?.gridSize) || 3) ** 2} squares must hit`
        : marketKind === 'two_lines'
          ? 'Any two completed lines'
          : positionsList.length > 0
            ? `Squares ${positionsList.map((p) => `#${Number(p) + 1}`).join(' · ')}`
            : null;

  const headerBlock = (
    <div className="border-b border-[var(--border-subtle)] px-4 pb-4 pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex h-6 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-primary)] tabular-nums">
          {badge}
        </span>
        {isResolved ? (
          <span
            className={`inline-flex h-6 items-center rounded-md border px-2 text-[10.5px] font-bold uppercase tracking-wide ${
              hit
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-500'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-500'
            }`}
          >
            {hit ? 'HIT' : 'MISS'}
          </span>
        ) : (
          <span className="text-[11px] font-medium text-[var(--text-muted)]">LMSR · Live odds</span>
        )}
      </div>

      <p className="mt-2.5 line-clamp-2 min-h-[36px] text-[13.5px] font-medium leading-[18px] text-[var(--text-primary)]">
        {headline}
      </p>
      <p className="mt-1 line-clamp-1 min-h-[16px] text-[11.5px] leading-4 text-[var(--text-muted)]">
        {subline || '\u00A0'}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2 text-[12.5px] font-semibold tabular-nums">
        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/[0.07] px-2 py-1.5 text-emerald-500">
          Yes {yesCents}¢
        </span>
        <span className="rounded-md border border-rose-500/30 bg-rose-500/[0.07] px-2 py-1.5 text-right text-rose-500">
          No {noCents}¢
        </span>
      </div>
    </div>
  );

  /* ---------------------------------------------------------------------- */
  /* Settled outcome card                                                   */
  /* ---------------------------------------------------------------------- */

  if (isResolved) {
    const winShares = hit ? holdings.YES : holdings.NO;
    const basePayout = Math.round(winShares * 100);
    const bonusCoins = hasBonus ? Math.round(basePayout * bonusRate) : 0;
    const totalPayout = basePayout + bonusCoins;
    const heldText =
      holdings.YES > 0 || holdings.NO > 0
        ? [
            holdings.YES > 0 ? `${fmtShares(holdings.YES)} YES` : null,
            holdings.NO > 0 ? `${fmtShares(holdings.NO)} NO` : null,
          ]
            .filter(Boolean)
            .join(' · ')
        : 'None';

    return (
      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] lg:sticky lg:top-[76px]">
        {headerBlock}
        <div className="p-4 sm:p-5">
          <div
            className={`rounded-lg border p-4 ${
              hit
                ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                : 'border-rose-500/40 bg-rose-500/[0.05]'
            }`}
          >
            <div className="flex items-center gap-2">
              {hit ? (
                <CheckCircle2 size={18} className="shrink-0 text-emerald-500" aria-hidden="true" />
              ) : (
                <XCircle size={18} className="shrink-0 text-rose-500" aria-hidden="true" />
              )}
              <p className={`text-[14px] font-semibold ${hit ? 'text-emerald-500' : 'text-rose-500'}`}>
                {hit ? 'HIT — YES settled' : 'MISS — NO settled'}
              </p>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              This contract settled{' '}
              <span className="font-semibold text-[var(--text-primary)]">{hit ? 'YES' : 'NO'}</span> at{' '}
              {hit ? '100¢' : '0¢'}. Trading is closed; every winning share paid 100 coins
              {hasBonus ? ` plus a ${bonusPct}% progressive bonus` : ''}.
            </p>
          </div>

          <dl className="mt-4 space-y-2 text-[12.5px] leading-[18px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-[var(--text-secondary)]">Your position</dt>
              <dd className="font-medium text-[var(--text-primary)] tabular-nums">{heldText}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-[var(--text-secondary)]">Settlement payout</dt>
              <dd
                className={`font-semibold tabular-nums ${
                  winShares > 0 ? 'text-emerald-500' : 'text-[var(--text-primary)]'
                }`}
              >
                {winShares > 0 ? `${formatCoins(totalPayout)} coins` : '0 coins'}
              </dd>
            </div>
            {winShares > 0 && hasBonus && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[var(--text-secondary)]">Progressive Bonus (+{bonusPct}%)</dt>
                <dd className="font-medium text-amber-500 tabular-nums">
                  +{formatCoins(bonusCoins)} coins
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Quote rows                                                             */
  /* ---------------------------------------------------------------------- */

  const rows = [];
  if (side === 'BUY') {
    const cost = quote?.costCoins ?? null;
    const payout = qty * 100;
    const bonusCoins = hasBonus ? Math.round(payout * bonusRate) : 0;
    const profit = quote ? payout - quote.costCoins + bonusCoins : null;
    const roi = quote && quote.costCoins > 0 && profit !== null ? (profit / quote.costCoins) * 100 : null;

    rows.push({ label: 'Avg price', value: quote ? `${(quote.avgPrice * 100).toFixed(1)}¢` : '—' });
    rows.push({
      label: 'Price impact',
      value: quote ? `+${(quote.priceImpact * 100).toFixed(1)}%` : '—',
    });
    rows.push({ label: 'Est. cost', value: cost !== null ? `${formatCoins(cost)} coins` : '—' });
    rows.push({
      label: `Payout if ${dirWord} wins`,
      value: qty > 0 ? `${formatCoins(payout)} coins` : '—',
    });
    if (hasBonus) {
      rows.push({
        label: `Progressive Bonus (+${bonusPct}%)`,
        value: qty > 0 ? `+${formatCoins(bonusCoins)} coins` : '—',
        tone: 'amber',
      });
    }
    rows.push({
      label: 'Potential return',
      value:
        profit !== null
          ? `${signedCoins(profit)} coins (${signedPct(roi)})`
          : '—',
      tone: profit !== null ? (profit >= 0 ? 'positive' : 'negative') : undefined,
    });
  } else {
    const proceeds = quote?.proceedsCoins ?? null;
    const hasEntry = holdings.entryByDir[direction] > 0 && holdings[direction] > 0;
    const avgEntry = hasEntry ? holdings.entryByDir[direction] / (holdings[direction] * 100) : 0;
    const basis = hasEntry && qty > 0 ? qty * avgEntry * 100 : 0;
    const realized = proceeds !== null && basis > 0 ? proceeds - basis : null;
    const roi = realized !== null && basis > 0 ? (realized / basis) * 100 : null;
    const bonusCoins = hasBonus ? Math.round(qty * 100 * bonusRate) : 0;

    rows.push({ label: 'Avg price', value: quote ? `${(quote.avgPrice * 100).toFixed(1)}¢` : '—' });
    rows.push({
      label: 'Price impact',
      value: quote ? `+${(quote.priceImpact * 100).toFixed(1)}%` : '—',
    });
    rows.push({
      label: 'Est. proceeds',
      value: proceeds !== null ? `${formatCoins(proceeds)} coins` : '—',
    });
    rows.push({
      label: 'Est. realized P/L',
      value:
        realized !== null
          ? `${signedCoins(realized)} coins (${signedPct(roi)})`
          : '—',
      tone: realized !== null ? (realized >= 0 ? 'positive' : 'negative') : undefined,
    });
    if (hasBonus) {
      rows.push({
        label: `Progressive Bonus (+${bonusPct}%)`,
        value: qty > 0 ? `+${formatCoins(bonusCoins)} coins` : '—',
        tone: 'amber',
      });
    }
    rows.push({
      label: 'Net to wallet',
      value: proceeds !== null ? `+${formatCoins(proceeds)} coins` : '—',
      tone: proceeds !== null ? 'positive' : undefined,
    });
  }

  /* ---------------------------------------------------------------------- */
  /* CTA state                                                              */
  /* ---------------------------------------------------------------------- */

  let ctaLabel = qty > 0 && quote ? `${actionWord} ${qty} ${dirWord} — ${formatCoins(coinsMoved)} coins` : `${actionWord} ${dirWord}`;
  let blockedHint = '';
  if (submitting) {
    ctaLabel = 'Placing order…';
  } else if (qty > 0 && quote && !affordable) {
    ctaLabel = `Insufficient balance — need ${formatCoins(quote.costCoins)} coins`;
    blockedHint = `Short by ${formatCoins(Math.max(0, quote.costCoins - coins))} coins.`;
  } else if (qty > 0 && quote && side === 'SELL' && !enoughShares) {
    ctaLabel = `Only ${fmtShares(available)} ${direction} shares available`;
    blockedHint = `You hold ${fmtShares(available)} ${direction} share${available === 1 ? '' : 's'} on this contract.`;
  }

  const ctaColor =
    side === 'BUY'
      ? direction === 'YES'
        ? '#00C278'
        : '#E64848'
      : direction === 'YES'
        ? '#E64848'
        : '#00C278';

  const hintText =
    errorMsg ||
    blockedHint ||
    (isAuthenticated
      ? `Wallet balance: ${formatCoins(coins)} coins`
      : 'Guest checkout — you will start with 1,000 coins');
  const hintIsError = Boolean(errorMsg || blockedHint);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] lg:sticky lg:top-[76px]">
      {headerBlock}

      {/* Buy | Sell underline tabs */}
      <div
        role="tablist"
        aria-label="Order side"
        className="flex items-center gap-5 border-b border-[var(--border-subtle)] px-4 sm:px-5"
      >
        {['BUY', 'SELL'].map((tab) => {
          const active = side === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSide(tab);
                setErrorMsg('');
              }}
              className={`relative h-10 text-[13px] font-semibold transition-colors ${
                active
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              {tab === 'BUY' ? 'Buy' : 'Sell'}
              {active && (
                <span
                  className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-[#2E5CFF]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
        <span className="ml-auto truncate text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
          {side === 'SELL'
            ? `Available ${fmtShares(holdings.YES)} YES · ${fmtShares(holdings.NO)} NO`
            : isAuthenticated
              ? `Balance ${formatCoins(coins)} coins`
              : 'Guest · 1,000 coins'}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 px-4 pb-4 pt-4 sm:px-5 sm:pb-5" noValidate>
        {/* Split outcome selector */}
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Outcome">
          <button
            type="button"
            aria-pressed={direction === 'YES'}
            onClick={() => {
              setDirection('YES');
              setErrorMsg('');
            }}
            className={`flex h-11 items-center justify-between rounded-lg border px-3 text-[13px] font-semibold tabular-nums transition-colors ${
              direction === 'YES'
                ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>Yes</span>
            <span>{yesCents}¢</span>
          </button>
          <button
            type="button"
            aria-pressed={direction === 'NO'}
            onClick={() => {
              setDirection('NO');
              setErrorMsg('');
            }}
            className={`flex h-11 items-center justify-between rounded-lg border px-3 text-[13px] font-semibold tabular-nums transition-colors ${
              direction === 'NO'
                ? 'border-rose-500 bg-rose-500/10 text-rose-500'
                : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span>No</span>
            <span>{noCents}¢</span>
          </button>
        </div>

        {/* Shares input + quick chips */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="ticket-shares"
              className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
            >
              Shares
            </label>
            <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
              1 share pays 100 coins
            </span>
          </div>
          <input
            id="ticket-shares"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={qtyInput}
            onChange={(event) => {
              setQtyInput(event.target.value.replace(/[^\d]/g, '').slice(0, 6));
              setErrorMsg('');
            }}
            onKeyDown={(event) => {
              if (['e', 'E', '+', '-', '.', ','].includes(event.key)) event.preventDefault();
            }}
            placeholder="0"
            className="mt-1.5 h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[16px] font-semibold text-[var(--text-primary)] tabular-nums outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[#2E5CFF] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <div className="mt-2 grid grid-cols-5 gap-1.5">
            {[5, 10, 25, 50].map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => addShares(step)}
                className="h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[12px] font-medium text-[var(--text-secondary)] tabular-nums transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                +{step}
              </button>
            ))}
            <button
              type="button"
              onClick={handleMax}
              className="h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
            >
              Max
            </button>
          </div>
        </div>

        {/* Live LMSR quote */}
        <dl className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3.5 text-[12px] leading-[18px]">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <dt className="truncate text-[var(--text-secondary)]">{row.label}</dt>
              <dd
                className={`shrink-0 font-medium tabular-nums ${
                  TONE_CLASSES[row.tone] || 'text-[var(--text-primary)]'
                }`}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>

        {/* Flat CTA + status line */}
        <div>
          <button
            type="submit"
            disabled={submitting || !canSubmit}
            style={{ backgroundColor: ctaColor }}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg px-4 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 active:opacity-80 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
            <span className="truncate tabular-nums">{ctaLabel}</span>
          </button>
          <p
            className={`mt-2 min-h-[16px] text-[11.5px] leading-4 ${
              hintIsError ? 'text-rose-500' : 'text-[var(--text-muted)]'
            }`}
            role={hintIsError ? 'alert' : undefined}
          >
            {hintText}
          </p>
        </div>
      </form>
    </div>
  );
}
