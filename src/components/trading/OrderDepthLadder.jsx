import { useMemo } from 'react';
import { LMSR_B, calculateBuyQuote, formatCoins } from '../../utils/lmsr';

/**
 * Kalshi-style AMM depth ladder.
 *
 * Props: { market } — selected square or derived market (normalized)
 *
 * Shows live simulated order tiers (5, 10, 25, 50, 100 shares) on both the
 * Buy YES and Buy NO sides using the exact LMSR math the server executes with:
 * Shares | Avg Fill ¢ | Total Cost | Impact, with subtle emerald / rose depth
 * bars behind each row.
 */

const TIERS = [5, 10, 25, 50, 100];

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0));

function buildTiers(market, direction) {
  const qYes = Number(market?.yesShares) || 0;
  const qNo = Number(market?.noShares) || 0;
  const liquidity = Number(market?.liquidity) || LMSR_B;
  return TIERS.map((shares) => {
    const quote = calculateBuyQuote(qYes, qNo, direction, shares, liquidity);
    return {
      shares,
      avgPrice: quote.avgPrice,
      cost: quote.costCoins,
      impact: quote.priceImpact,
    };
  });
}

function DepthSide({ title, tone, rows, bestCents }) {
  const isYes = tone === 'yes';
  const maxCost = Math.max(1, ...rows.map((row) => row.cost));
  const accentText = isYes ? 'text-emerald-500' : 'text-rose-500';
  const dot = isYes ? 'bg-emerald-500' : 'bg-rose-500';
  const barBg = isYes ? 'bg-emerald-500/[0.10]' : 'bg-rose-500/[0.10]';

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2.5">
        <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
          <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
          {title}
        </span>
        <span className={`text-[12px] font-semibold tabular-nums ${accentText}`}>
          {bestCents}¢ per share
        </span>
      </div>

      <div role="table" aria-label={`${title} simulated order tiers`} className="text-[12.5px]">
        <div
          role="row"
          className="grid grid-cols-[52px_minmax(0,1fr)_minmax(0,1fr)_60px] items-center gap-2 px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]"
        >
          <span role="columnheader">Shares</span>
          <span role="columnheader" className="text-right">
            Avg Fill ¢
          </span>
          <span role="columnheader" className="text-right">
            Total Cost
          </span>
          <span role="columnheader" className="text-right">
            Impact
          </span>
        </div>

        {rows.map((row) => {
          const width = Math.min(100, Math.max(3, (row.cost / maxCost) * 100));
          return (
            <div
              key={row.shares}
              role="row"
              className="relative grid grid-cols-[52px_minmax(0,1fr)_minmax(0,1fr)_60px] items-center gap-2 border-t border-[var(--border-subtle)]/70 px-3 py-2 tabular-nums"
            >
              <span
                className={`pointer-events-none absolute inset-y-0 left-0 ${barBg}`}
                style={{ width: `${width}%` }}
                aria-hidden="true"
              />
              <span role="cell" className="relative font-semibold text-[var(--text-primary)]">
                {row.shares}
              </span>
              <span role="cell" className="relative text-right font-medium text-[var(--text-primary)]">
                {(row.avgPrice * 100).toFixed(1)}¢
              </span>
              <span role="cell" className="relative text-right font-medium text-[var(--text-primary)]">
                {formatCoins(row.cost)}
              </span>
              <span role="cell" className="relative text-right text-[var(--text-secondary)]">
                +{(row.impact * 100).toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function OrderDepthLadder({ market }) {
  const rawOutcome = market?.resolvedOutcome ?? market?.resolved_outcome;
  const marketClosed = ['resolved', 'settled', 'closed'].includes(
    String(market?.status || '').toLowerCase()
  );
  const resolved = rawOutcome === 1 || rawOutcome === 0 || rawOutcome === true || rawOutcome === false || marketClosed;
  const hit = rawOutcome === 1 || rawOutcome === true;

  const rowsYes = useMemo(
    () => (market && !resolved ? buildTiers(market, 'YES') : []),
    [market, resolved]
  );
  const rowsNo = useMemo(
    () => (market && !resolved ? buildTiers(market, 'NO') : []),
    [market, resolved]
  );

  if (!market) {
    return (
      <div className="flex min-h-[560px] items-center justify-center p-6 text-center text-[13px] text-[var(--text-muted)]">
        Select a contract to view its order depth.
      </div>
    );
  }

  if (resolved) {
    return (
      <div className="flex min-h-[560px] flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="text-[14px] font-semibold text-[var(--text-primary)]">Order book closed</p>
        <p className="max-w-sm text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          This contract has settled{' '}
          <span className={`font-semibold ${hit ? 'text-emerald-500' : 'text-rose-500'}`}>
            {hit ? 'HIT (YES)' : 'MISS (NO)'}
          </span>{' '}
          at {hit ? '100¢' : '0¢'}. Depth quotes are only available while a market is open.
        </p>
      </div>
    );
  }

  const yesPrice = clamp01(Number(market.yesPrice ?? market.currentPrice ?? 0.5));
  const noPrice = clamp01(Number(market.noPrice ?? 1 - yesPrice));
  const yesCents = Math.round(yesPrice * 100);
  const noCents = Math.round(noPrice * 100);
  const liquidity = Number(market.liquidity) || LMSR_B;

  return (
    <div className="p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            AMM Depth Ladder
          </h3>
          <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
            Simulated LMSR fills for standard order sizes. Larger orders walk the price up as the book shifts.
          </p>
        </div>
        <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
          Liquidity B = {liquidity}
        </span>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <DepthSide title="Buy YES" tone="yes" rows={rowsYes} bestCents={yesCents} />
        <DepthSide title="Buy NO" tone="no" rows={rowsNo} bestCents={noCents} />
      </div>

      <p className="mt-4 text-[11.5px] leading-4 text-[var(--text-muted)]">
        Prices are quoted in cents per share and each winning share settles at 100 coins. Avg Fill is the
        all-in cost per share including price impact; Total Cost is the exact debit in coins.
      </p>
    </div>
  );
}
