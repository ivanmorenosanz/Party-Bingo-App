import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpen,
  ChevronRight,
  Clock,
  Gavel,
  Layers,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { normalizeBingo, useBingo } from '../../context/BingoContext';
import { usePositions } from '../../context/PositionsContext';
import { useGame } from '../../context/GameContext';
import {
  GAME_MODES,
  evaluateBoardState,
  formatCoins,
  normalizeGameMode,
} from '../../utils/lmsr';
import GameModeBadge from '../../components/ui/GameModeBadge';
import PriceChart from '../../components/charts/PriceChart';
import BingoMarketBoard from '../../components/trading/BingoMarketBoard';
import OrderTicket from '../../components/trading/OrderTicket';
import OrderDepthLadder from '../../components/trading/OrderDepthLadder';
import ResolveConsole from '../../components/trading/ResolveConsole';

/* -------------------------------------------------------------------------- */
/* Constants + helpers                                                        */
/* -------------------------------------------------------------------------- */

const RESOLVED_STATUSES = ['resolved', 'ended', 'finalized'];

const TYPE_ORDER = { row: 0, col: 1, diag: 2, two_lines: 3, full_board: 4 };

const PROGRESSIVE_BONUS_LABEL = {
  row: '+25%',
  col: '+25%',
  diag: '+25%',
  two_lines: '+50%',
  full_board: '+100%',
};

const STATUS_TEXT = {
  open: 'text-[var(--text-secondary)]',
  hit: 'text-emerald-500',
  miss: 'text-rose-500',
  dead: 'text-amber-500',
};

const STATUS_DOT = {
  open: 'bg-[var(--text-muted)]',
  hit: 'bg-emerald-500',
  miss: 'bg-rose-500',
  dead: 'bg-amber-500',
};

const TABS = [
  { id: 'lines', label: 'Lines & Odds', Icon: Layers },
  { id: 'depth', label: 'Order Depth', Icon: BarChart3 },
  { id: 'activity', label: 'Activity', Icon: Activity },
  { id: 'rules', label: 'Rules', Icon: BookOpen },
  { id: 'resolve', label: 'Resolve', Icon: Gavel },
];

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0));

function fmtShares(value) {
  const n = Number(value) || 0;
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function isBingoFinalized(status) {
  return RESOLVED_STATUSES.includes(String(status || '').toLowerCase());
}

function isOpenSquare(square) {
  if (!square) return false;
  const out = square.resolvedOutcome ?? square.resolved_outcome;
  if (out === 0 || out === 1 || out === false || out === true) return false;
  return !['resolved', 'settled', 'closed'].includes(String(square.status || '').toLowerCase());
}

function contractTitle(marketKind, market) {
  if (!market) return 'Contract';
  switch (marketKind) {
    case 'square': {
      const pos = Number.isInteger(Number(market.position)) ? Number(market.position) : 0;
      return `Square #${pos + 1}`;
    }
    case 'row':
      return market.label || (market.code ? `Row ${String(market.code).replace(/^R/i, '')}` : 'Row');
    case 'col':
      return market.label || (market.code ? `Column ${String(market.code).replace(/^C/i, '')}` : 'Column');
    case 'diag':
      return market.label || (market.code === 'D2' ? 'Anti Diagonal' : 'Main Diagonal');
    case 'two_lines':
      return market.label || 'Any 2 Lines';
    case 'full_board':
      return market.label || 'Full Board (Blackout)';
    default:
      return market.label || 'Contract';
  }
}

function contractSubtitle(marketKind, market, gridSize) {
  if (!market) return '';
  if (marketKind === 'square') {
    const pos = Number.isInteger(Number(market.position)) ? Number(market.position) : 0;
    return market.description || `Square #${pos + 1}`;
  }
  if (marketKind === 'full_board') {
    return `All ${gridSize * gridSize} squares must hit for YES (Blackout)`;
  }
  if (marketKind === 'two_lines') {
    return 'Any two completed rows, columns or diagonals';
  }
  const positions = Array.isArray(market.squarePositions) ? market.squarePositions : [];
  if (positions.length > 0) {
    return `Squares ${positions.map((p) => `#${Number(p) + 1}`).join(' · ')}`;
  }
  return market.label || '';
}

function shortCode(market) {
  const code = market?.code || '';
  if (code === 'FULL_BOARD') return 'FB';
  if (code === 'TWO_LINES') return '2L';
  return code || '—';
}

/** Resolve a `?contract=` token (id, code like R1 / FULL_BOARD, or sq-2 / #2). */
function findContract(bingo, token) {
  if (!bingo || !token) return null;
  const key = String(token).trim();
  const lower = key.toLowerCase();

  let square = (bingo.squares || []).find((s) => String(s.id || '').toLowerCase() === lower);
  if (!square) {
    const match = lower.match(/^(?:square|sq|#)?-?(\d+)$/);
    if (match) {
      const pos = Number(match[1]) - 1;
      square = (bingo.squares || []).find(
        (s, index) => (Number.isInteger(s.position) ? s.position : index) === pos
      );
    }
  }
  if (square) return { marketId: square.id, marketKind: 'square' };

  const derived = (bingo.derivedMarkets || []).find(
    (m) =>
      String(m.id || '').toLowerCase() === lower ||
      String(m.code || '').toLowerCase() === lower
  );
  if (derived) return { marketId: derived.id, marketKind: derived.marketType };
  return null;
}

function defaultSelection(bingo) {
  if (!bingo) return null;
  const openSquare = (bingo.squares || []).find(isOpenSquare);
  const square = openSquare || (bingo.squares || [])[0];
  if (square) return { marketId: square.id, marketKind: 'square' };
  const derived =
    (bingo.derivedMarkets || []).find((m) => m.marketType === 'full_board') ||
    (bingo.derivedMarkets || [])[0];
  return derived ? { marketId: derived.id, marketKind: derived.marketType } : null;
}

/** Outcome of a selected contract: 1 = YES/HIT, 0 = NO/MISS, null = open. */
function resolveContractOutcome(bingo, market, marketKind, board) {
  if (!market) return null;
  const raw = market.resolvedOutcome ?? market.resolved_outcome;
  if (raw === 1 || raw === true) return 1;
  if (raw === 0 || raw === false) return 0;

  const mClosed = ['resolved', 'settled', 'closed'].includes(String(market.status || '').toLowerCase());
  const bResolved = isBingoFinalized(bingo?.status);

  if (marketKind === 'square') {
    if (mClosed || bResolved) return 0;
    return null;
  }

  if (board) {
    if (marketKind === 'row' || marketKind === 'col' || marketKind === 'diag') {
      if ((board.completedLines || []).includes(market.code)) return 1;
      if ((board.deadLines || []).includes(market.code)) return 0;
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

function derivedStatusInfo(market, board) {
  const raw = market?.resolvedOutcome ?? market?.resolved_outcome;
  if (raw === 1 || raw === true) return { key: 'hit', label: 'HIT' };
  if (raw === 0 || raw === false) return { key: 'miss', label: 'MISS' };
  if (['resolved', 'settled', 'closed'].includes(String(market?.status || '').toLowerCase())) {
    return { key: 'miss', label: 'MISS' };
  }
  if (board) {
    if (market.marketType === 'full_board') {
      if (board.isFullBoard) return { key: 'hit', label: 'HIT' };
      if (board.isFullBoardDead) return { key: 'dead', label: 'DEAD' };
    } else if (market.marketType === 'two_lines') {
      if ((board.completedLineCount || 0) >= 2) return { key: 'hit', label: 'HIT' };
      if ((board.completedLineCount || 0) + (board.possibleLines?.length || 0) < 2) {
        return { key: 'dead', label: 'DEAD' };
      }
    } else {
      const lineState = (board.lineStates || []).find((line) => line.code === market.code);
      if (lineState?.state === 'completed') return { key: 'hit', label: 'HIT' };
      if (lineState?.state === 'dead') return { key: 'dead', label: 'DEAD' };
    }
  }
  return { key: 'open', label: 'Open' };
}

function formatRelativeTime(timestamp) {
  const ms = new Date(timestamp).getTime();
  if (!Number.isFinite(ms)) return '—';
  const diff = Math.max(0, Date.now() - ms);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function tradeCoins(trade, side) {
  if (!trade) return 0;
  if (side === 'SELL') {
    return (
      Number(trade.proceedsCoins ?? trade.payout ?? trade.costCoins ?? 0) || 0
    );
  }
  return Number(trade.costCoins ?? trade.cost_coins ?? 0) || 0;
}

/**
 * Immutably apply a live `market_update` (trade) payload to the local bingo:
 * patches the traded market's LMSR book, appends a price-history print, bumps
 * volume and prepends the trade to recentTrades. Board geometry is untouched.
 */
function applyTradeUpdate(prev, payload, viewerId) {
  if (!prev || !payload?.market) return prev;
  const incoming = payload.market;
  const marketId = incoming.id || payload.marketId;
  if (!marketId) return prev;

  const currentPrice = clamp01(
    Number(incoming.currentPrice ?? incoming.yesPrice ?? incoming.newPrice ?? 0.5)
  );
  const patch = {
    yesShares: Number(incoming.yesShares) || 0,
    noShares: Number(incoming.noShares) || 0,
    currentPrice,
    yesPrice: Number(incoming.yesPrice ?? currentPrice),
    noPrice: Number(incoming.noPrice ?? 1 - currentPrice),
    volume: Number(incoming.volume) || 0,
  };

  const isSquare =
    (prev.squares || []).some((s) => s.id === marketId) ||
    incoming.kind === 'square' ||
    payload.marketKind === 'square';

  const squares = isSquare
    ? (prev.squares || []).map((s) => (s.id === marketId ? { ...s, ...patch } : s))
    : prev.squares;
  const derivedMarkets = !isSquare
    ? (prev.derivedMarkets || []).map((m) => (m.id === marketId ? { ...m, ...patch } : m))
    : prev.derivedMarkets;

  const side = String(payload.side || payload.trade?.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  const shares = Number(payload.shares ?? payload.trade?.shares ?? payload.trade?.amount) || 0;
  const volumeDelta = side === 'SELL'
    ? Number(payload.quote?.proceedsCoins ?? payload.trade?.proceedsCoins ?? 0) || 0
    : Number(payload.quote?.costCoins ?? payload.trade?.costCoins ?? 0) || 0;

  const timestamp = payload.trade?.timestamp || new Date().toISOString();
  const priceHistory = {
    ...(prev.priceHistory || {}),
    [marketId]: [
      ...(prev.priceHistory?.[marketId] || []),
      { price: currentPrice, volume: shares, timestamp },
    ].slice(-240),
  };

  const sourceMarket = isSquare
    ? (prev.squares || []).find((s) => s.id === marketId)
    : (prev.derivedMarkets || []).find((m) => m.id === marketId);
  const marketLabel =
    incoming.label || sourceMarket?.description || sourceMarket?.label || incoming.description || 'Market';

  const existingTrades = Array.isArray(prev.recentTrades) ? prev.recentTrades : [];
  const explicitTraderCount = payload.traderCount ?? payload.bingo?.traderCount;
  let traderCount =
    explicitTraderCount !== null && explicitTraderCount !== undefined
      ? Number(explicitTraderCount) || 0
      : Number(prev.traderCount) || 0;
  let recentTrades = prev.recentTrades;
  if (payload.trade) {
    const incomingUserId = payload.trade.userId;
    const isNewTrader =
      incomingUserId !== null &&
      incomingUserId !== undefined &&
      incomingUserId !== '' &&
      !existingTrades.some(
        (t) =>
          t?.userId !== null &&
          t?.userId !== undefined &&
          String(t.userId) === String(incomingUserId)
      );
    if (isNewTrader && (explicitTraderCount === null || explicitTraderCount === undefined)) {
      traderCount = (Number(prev.traderCount) || 0) + 1;
    }
    const tradeRow = {
      id: payload.trade.id || `live-${marketId}-${timestamp}`,
      userId: payload.trade.userId,
      username: payload.trade.userId && viewerId && payload.trade.userId === viewerId ? 'You' : 'Trader',
      side,
      direction: String(payload.trade.direction || payload.direction || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES',
      shares,
      amount: shares,
      costCoins: tradeCoins(payload.trade, side),
      priceAtTrade: Number(payload.trade.priceAtTrade ?? payload.quote?.avgPrice ?? currentPrice) || currentPrice,
      marketLabel,
      timestamp,
      resolved: side === 'SELL',
    };
    recentTrades = [tradeRow, ...existingTrades].slice(0, 40);
  }

  return {
    ...prev,
    squares,
    derivedMarkets,
    totalVolume: (Number(prev.totalVolume) || 0) + volumeDelta,
    traderCount,
    priceHistory,
    recentTrades,
  };
}

function useCountdown(endsAt, status) {
  const finalized = isBingoFinalized(status);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!endsAt || finalized) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [endsAt, finalized]);

  if (finalized) return 'Settled';
  if (!endsAt) return 'No deadline';
  const diff = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(diff)) return 'No deadline';
  if (diff <= 0) return 'Ended';

  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  const seconds = Math.floor((diff % 60000) / 1000);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

/* -------------------------------------------------------------------------- */
/* Lines & Odds table                                                         */
/* -------------------------------------------------------------------------- */

function LinesOddsTable({ bingo, board, selectedMarketId, onPick }) {
  const isProgressive = normalizeGameMode(bingo?.gameMode) === 'progressive';

  const rows = useMemo(() => {
    const list = Array.isArray(bingo?.derivedMarkets) ? [...bingo.derivedMarkets] : [];
    return list.sort((a, b) => {
      const orderDiff = (TYPE_ORDER[a.marketType] ?? 9) - (TYPE_ORDER[b.marketType] ?? 9);
      if (orderDiff !== 0) return orderDiff;
      return String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true });
    });
  }, [bingo?.derivedMarkets]);

  if (rows.length === 0) {
    return (
      <div className="flex h-[560px] items-center justify-center p-6 text-center text-[13px] text-[var(--text-muted)]">
        No derived line markets are available for this board yet.
      </div>
    );
  }

  return (
    <div className="h-[560px] overflow-auto">
      <table className="w-full min-w-[760px] border-collapse text-left">
        <caption className="sr-only">
          Derived line contracts with live odds, status and quick trade actions
        </caption>
        <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)]">
          <tr className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <th scope="col" className="h-10 pl-4 pr-3 font-semibold sm:pl-5">
              Contract
            </th>
            <th scope="col" className="px-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Chance
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Yes ¢
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              No ¢
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Volume
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Bonus
            </th>
            <th scope="col" className="pl-3 pr-4 text-right font-semibold sm:pr-5">
              Trade
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((market) => {
            const price = clamp01(Number(market.currentPrice ?? market.yesPrice ?? 0.25));
            const pct = Math.round(price * 100);
            const noPct = 100 - pct;
            const status = derivedStatusInfo(market, board);
            const isSelected = market.id === selectedMarketId;
            const settled = status.key === 'hit' || status.key === 'miss';
            const bonus = isProgressive ? PROGRESSIVE_BONUS_LABEL[market.marketType] : null;
            return (
              <tr
                key={market.id}
                className={`h-11 border-t border-[var(--border-subtle)] text-[13px] transition-colors ${
                  isSelected ? 'bg-[#2E5CFF]/[0.06]' : 'hover:bg-[var(--bg-card-hover)]'
                }`}
              >
                <th scope="row" className="pl-4 pr-3 font-normal sm:pl-5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-5 min-w-[30px] items-center justify-center rounded border px-1.5 text-[10px] font-bold uppercase tabular-nums ${
                        isSelected
                          ? 'border-[#2E5CFF] bg-[#2E5CFF]/10 text-[#2E5CFF]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {shortCode(market)}
                    </span>
                    <span
                      className={`truncate text-[12.5px] font-medium ${
                        status.key === 'miss'
                          ? 'text-[var(--text-muted)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {market.label || market.code}
                    </span>
                  </div>
                </th>
                <td className="px-3">
                  <span
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium ${
                      STATUS_TEXT[status.key] || STATUS_TEXT.open
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status.key] || STATUS_DOT.open}`}
                      aria-hidden="true"
                    />
                    {status.label}
                  </span>
                </td>
                <td className="px-3 text-right font-semibold text-[var(--text-primary)] tabular-nums">
                  {pct}%
                </td>
                <td className="px-3 text-right font-medium text-emerald-500 tabular-nums">{pct}¢</td>
                <td className="px-3 text-right font-medium text-rose-500 tabular-nums">{noPct}¢</td>
                <td className="px-3 text-right text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                  {formatCoins(market.volume || 0)}
                </td>
                <td className="px-3 text-right tabular-nums">
                  {bonus ? (
                    <span className="inline-flex h-5 items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 text-[11px] font-semibold text-amber-500">
                      {bonus}
                    </span>
                  ) : (
                    <span className="text-[var(--text-muted)]">—</span>
                  )}
                </td>
                <td className="pl-3 pr-4 sm:pr-5">
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      disabled={settled}
                      onClick={() => onPick(market.id, 'YES')}
                      aria-label={`Trade Yes on ${market.label || market.code}`}
                      className="h-8 rounded-md border border-emerald-500/45 bg-emerald-500/10 px-2.5 text-[11.5px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      disabled={settled}
                      onClick={() => onPick(market.id, 'NO')}
                      aria-label={`Trade No on ${market.label || market.code}`}
                      className="h-8 rounded-md border border-rose-500/45 bg-rose-500/10 px-2.5 text-[11.5px] font-semibold text-rose-500 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      No
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity                                                                   */
/* -------------------------------------------------------------------------- */

function ActivityTable({ trades }) {
  const list = useMemo(() => {
    const arr = Array.isArray(trades) ? [...trades] : [];
    return arr.sort(
      (a, b) => new Date(b?.timestamp || 0).getTime() - new Date(a?.timestamp || 0).getTime()
    );
  }, [trades]);

  if (list.length === 0) {
    return (
      <div className="flex h-[560px] flex-col items-center justify-center gap-1.5 p-6 text-center">
        <Activity size={20} className="text-[var(--text-muted)]" aria-hidden="true" />
        <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">No trades yet</p>
        <p className="max-w-xs text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          Be the first to take a side. Filled orders appear here in real time.
        </p>
      </div>
    );
  }

  return (
    <div className="h-[560px] overflow-auto">
      <table className="w-full min-w-[700px] border-collapse text-left">
        <caption className="sr-only">Recent trades on this market</caption>
        <thead className="sticky top-0 z-10 bg-[var(--bg-elevated)]">
          <tr className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <th scope="col" className="h-10 pl-4 pr-3 font-semibold sm:pl-5">
              Time
            </th>
            <th scope="col" className="px-3 font-semibold">
              Trader
            </th>
            <th scope="col" className="px-3 font-semibold">
              Contract
            </th>
            <th scope="col" className="px-3 font-semibold">
              Side
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Shares
            </th>
            <th scope="col" className="px-3 text-right font-semibold">
              Price
            </th>
            <th scope="col" className="pl-3 pr-4 text-right font-semibold sm:pr-5">
              Coins
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((trade, index) => {
            const side =
              String(trade?.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
            const dir = String(trade?.direction || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES';
            const priceCents = Math.round(clamp01(Number(trade?.priceAtTrade) || 0) * 100);
            const coins = tradeCoins(trade, side);
            return (
              <tr
                key={trade?.id || `${trade?.timestamp || 't'}-${index}`}
                className="h-11 border-t border-[var(--border-subtle)] text-[12.5px]"
              >
                <td className="whitespace-nowrap pl-4 pr-3 text-[var(--text-muted)] tabular-nums sm:pl-5">
                  {formatRelativeTime(trade?.timestamp)}
                </td>
                <td className="max-w-[140px] truncate px-3 font-medium text-[var(--text-primary)]">
                  {trade?.username || 'Anonymous'}
                </td>
                <td className="max-w-[230px] truncate px-3 text-[var(--text-secondary)]">
                  {trade?.marketLabel || trade?.square_description || 'Market'}
                </td>
                <td className="whitespace-nowrap px-3 font-semibold">
                  <span className="text-[var(--text-secondary)]">{side === 'BUY' ? 'Buy' : 'Sell'}</span>{' '}
                  <span className={dir === 'YES' ? 'text-emerald-500' : 'text-rose-500'}>
                    {dir === 'YES' ? 'Yes' : 'No'}
                  </span>
                </td>
                <td className="px-3 text-right font-medium text-[var(--text-primary)] tabular-nums">
                  {fmtShares(trade?.shares ?? trade?.amount)}
                </td>
                <td className="px-3 text-right text-[var(--text-secondary)] tabular-nums">
                  {priceCents}¢
                </td>
                <td
                  className={`whitespace-nowrap pl-3 pr-4 text-right font-medium tabular-nums sm:pr-5 ${
                    side === 'SELL' ? 'text-emerald-500' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {side === 'SELL' ? '+' : '-'}
                  {formatCoins(coins)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Rules                                                                      */
/* -------------------------------------------------------------------------- */

function RulesPanel({ bingo }) {
  const mode = normalizeGameMode(bingo?.gameMode);
  const def = GAME_MODES[mode] || GAME_MODES.market_bingo;
  const isProgressive = mode === 'progressive';
  const tiers = Array.isArray(def.payoutTiers) ? def.payoutTiers : [];
  const gridSize = Number(bingo?.gridSize) || 3;
  const ends = bingo?.endsAt ? new Date(bingo.endsAt) : null;
  const endsText =
    ends && !Number.isNaN(ends.getTime())
      ? ends.toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : 'No deadline';

  return (
    <div className="space-y-5 p-4 sm:p-5">
      <div>
        <h3 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
          How {def.name} works
        </h3>
        <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {bingo?.description || def.description}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[var(--border-subtle)] p-4">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            Trading rules
          </h4>
          <ul className="mt-2.5 space-y-2">
            {(def.rules || []).map((rule) => (
              <li
                key={rule}
                className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]"
              >
                <span
                  className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <span>{rule}</span>
              </li>
            ))}
            <li className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              <span
                className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[var(--text-muted)]"
                aria-hidden="true"
              />
              <span>
                Prices come from an LMSR automated market maker. Every share settles at 100 coins
                if its contract resolves YES and 0 if it resolves NO.
              </span>
            </li>
          </ul>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--border-subtle)] p-4">
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
              Payout tiers
            </h4>
            <ul className="mt-2.5 space-y-2">
              {tiers.map((tier) => (
                <li
                  key={tier.label}
                  className="flex items-center justify-between gap-3 text-[12.5px]"
                >
                  <span className="text-[var(--text-secondary)]">{tier.label}</span>
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {tier.payout}
                  </span>
                </li>
              ))}
            </ul>
            {isProgressive && (
              <p className="mt-3 border-t border-[var(--border-subtle)] pt-3 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                Progressive line markets also pay a combo bonus on top of the 100 coins per winning
                share: rows, columns and diagonals{' '}
                <span className="font-semibold text-amber-500">+25%</span>, Any 2 Lines{' '}
                <span className="font-semibold text-amber-500">+50%</span>, Full Board{' '}
                <span className="font-semibold text-amber-500">+100%</span>.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-[var(--border-subtle)] p-4">
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
              Market details
            </h4>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px]">
              <div>
                <dt className="text-[var(--text-muted)]">Creator</dt>
                <dd className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                  {bingo?.creatorName || 'Unknown'}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Category</dt>
                <dd className="mt-0.5 truncate font-medium capitalize text-[var(--text-primary)]">
                  {bingo?.category || 'Community'}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Grid</dt>
                <dd className="mt-0.5 font-medium text-[var(--text-primary)] tabular-nums">
                  {gridSize}×{gridSize} · {gridSize * gridSize} squares
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Mode</dt>
                <dd className="mt-0.5 font-medium text-[var(--text-primary)]">{def.name}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Closes</dt>
                <dd className="mt-0.5 font-medium text-[var(--text-primary)] tabular-nums">
                  {endsText}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Settlement</dt>
                <dd className="mt-0.5 font-medium text-[var(--text-primary)]">
                  100 coins / winning share
                </dd>
              </div>
            </dl>
            {Array.isArray(bingo?.tags) && bingo.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-3">
                {bingo.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function BingoDetailPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const contractParam = searchParams.get('contract');

  const { user } = useAuth();
  const { refreshWallet } = useWallet();
  const { fetchBingoDetail } = useBingo();
  const { positions, refreshPositions } = usePositions();
  const { socket } = useGame() || {};

  const [bingo, setBingo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [selectedMarketId, setSelectedMarketId] = useState(null);
  const [tab, setTab] = useState('lines');
  const [directionSignal, setDirectionSignal] = useState(null);

  const ticketRef = useRef(null);
  const signalNonceRef = useRef(0);
  const initializedForRef = useRef(null);
  const seenTradeIdsRef = useRef(new Set());

  /* ------------------------------ Data loading ------------------------------ */

  useEffect(() => {
    let cancelled = false;
    initializedForRef.current = null;
    setSelectedMarketId(null);
    setLoading(true);
    setLoadError(null);

    (async () => {
      try {
        const data = await fetchBingoDetail(id);
        if (cancelled) return;
        if (!data) {
          setBingo(null);
          setLoadError('Market not found.');
        } else {
          setBingo(data);
        }
      } catch (err) {
        if (cancelled) return;
        setBingo(null);
        setLoadError(
          err?.message === 'OFFLINE'
            ? 'Network unavailable — could not load this market.'
            : err?.status === 404
              ? 'Market not found.'
              : err?.message || 'Could not load this market.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id, fetchBingoDetail]);

  /* --------------------------- Live market updates -------------------------- */

  const applyTradeOnce = useCallback(
    (payload) => {
      const tradeId = payload?.trade?.id;
      if (tradeId) {
        if (seenTradeIdsRef.current.has(tradeId)) return;
        seenTradeIdsRef.current.add(tradeId);
        if (seenTradeIdsRef.current.size > 400) {
          const oldest = seenTradeIdsRef.current.values().next().value;
          seenTradeIdsRef.current.delete(oldest);
        }
      }
      setBingo((prev) => applyTradeUpdate(prev, payload, user?.id));
    },
    [user?.id]
  );

  useEffect(() => {
    if (!socket || !id) return undefined;

    const join = () => socket.emit('join_market', { bingoId: id });
    const onMarketUpdate = (payload) => {
      if (!payload || (payload.bingoId && String(payload.bingoId) !== String(id))) return;
      if (payload.bingo) {
        const next = normalizeBingo(payload.bingo);
        if (next) setBingo(next);
        return;
      }
      if (payload.type === 'trade' && payload.market) {
        applyTradeOnce(payload);
      }
    };

    join();
    socket.on('connect', join);
    socket.on('market_update', onMarketUpdate);

    return () => {
      socket.off('market_update', onMarketUpdate);
      socket.off('connect', join);
      socket.emit('leave_market', { bingoId: id });
    };
  }, [socket, id, applyTradeOnce]);

  /* ---------------------------- Derived board data -------------------------- */

  const gridSize = Math.max(2, Math.floor(Number(bingo?.gridSize) || 3));
  const board = useMemo(
    () => evaluateBoardState(bingo?.squares || [], gridSize),
    [bingo?.squares, gridSize]
  );

  // Initial / URL-driven contract selection
  useEffect(() => {
    if (!bingo || String(bingo.id) !== String(id)) return;
    if (initializedForRef.current === bingo.id) return;
    initializedForRef.current = bingo.id;
    const fromParam = contractParam ? findContract(bingo, contractParam) : null;
    const fallback = defaultSelection(bingo);
    const chosen = fromParam || fallback;
    setSelectedMarketId(chosen?.marketId || null);
  }, [bingo, id, contractParam]);

  const selected = useMemo(() => {
    if (!bingo || !selectedMarketId) return null;
    const square = (bingo.squares || []).find((s) => s.id === selectedMarketId);
    if (square) return { market: square, marketKind: 'square' };
    const derived = (bingo.derivedMarkets || []).find(
      (m) => m.id === selectedMarketId || m.code === selectedMarketId
    );
    if (derived) return { market: derived, marketKind: derived.marketType };
    return null;
  }, [bingo, selectedMarketId]);

  // Self-heal selection if the selected contract vanished after a refresh
  useEffect(() => {
    if (!bingo || selected) return;
    const fallback = defaultSelection(bingo);
    if (fallback?.marketId) setSelectedMarketId(fallback.marketId);
  }, [bingo, selected]);

  const selectedMarket = selected?.market || null;
  const selectedKind = selected?.marketKind || 'square';
  const selectedOutcome = useMemo(
    () => resolveContractOutcome(bingo, selectedMarket, selectedKind, board),
    [bingo, selectedMarket, selectedKind, board]
  );

  const countdown = useCountdown(bingo?.endsAt, bingo?.status);
  const bingoFinalized = isBingoFinalized(bingo?.status);
  const modeDef = GAME_MODES[normalizeGameMode(bingo?.gameMode)] || GAME_MODES.market_bingo;

  /* -------------------------------- Handlers -------------------------------- */

  const scrollToTicket = useCallback(() => {
    const el = ticketRef.current;
    if (!el || typeof window === 'undefined') return;
    const top = el.getBoundingClientRect().top + window.scrollY - 72;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, []);

  const handleSelectMarket = useCallback(
    (marketId, options = {}) => {
      if (!marketId) return;
      setSelectedMarketId(marketId);
      if (options.direction) {
        signalNonceRef.current += 1;
        setDirectionSignal({
          marketId,
          direction: String(options.direction).toUpperCase() === 'NO' ? 'NO' : 'YES',
          side: options.side || 'BUY',
          nonce: signalNonceRef.current,
        });
      }
      if (options.scroll && typeof window !== 'undefined' && window.innerWidth < 1024) {
        window.setTimeout(scrollToTicket, 30);
      }
    },
    [scrollToTicket]
  );

  const handlePickFromTable = useCallback(
    (marketId, direction) => {
      handleSelectMarket(marketId, { direction, side: 'BUY', scroll: true });
    },
    [handleSelectMarket]
  );

  const handleQuickSide = useCallback(
    (direction) => {
      if (!selectedMarket?.id) return;
      handleSelectMarket(selectedMarket.id, { direction, side: 'BUY' });
      scrollToTicket();
    },
    [selectedMarket?.id, handleSelectMarket, scrollToTicket]
  );

  const handleTradeSuccess = useCallback(
    (res) => {
      if (res?.market) {
        applyTradeOnce({
          type: 'trade',
          market: res.market,
          quote: res.quote,
          trade: res.trade,
          side: res.trade?.side,
          direction: res.trade?.direction,
          shares: res.trade?.shares,
          marketKind: res.market?.marketKind || res.trade?.marketKind,
          marketId: res.market?.id,
          traderCount: res.bingo?.traderCount,
        });
      }
      if (typeof refreshPositions === 'function') refreshPositions();
    },
    [applyTradeOnce, refreshPositions]
  );

  const handleResolved = useCallback(
    (res) => {
      if (res?.bingo) {
        const next = normalizeBingo(res.bingo);
        if (next) setBingo(next);
      }
      if (typeof refreshPositions === 'function') refreshPositions();
      if (typeof refreshWallet === 'function') refreshWallet();
    },
    [refreshPositions, refreshWallet]
  );

  /* ------------------------------ Render states ----------------------------- */

  if (loading && !bingo) {
    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_356px]" aria-busy="true">
        <div className="space-y-6">
          <div className="h-[132px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]" />
          <div className="h-[296px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]" />
          <div className="h-[520px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]" />
        </div>
        <div className="h-[560px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]" />
      </div>
    );
  }

  if (!bingo) {
    return (
      <div className="mx-auto max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 text-center">
        <p className="text-[15px] font-semibold text-[var(--text-primary)]">
          {loadError || 'Market not found'}
        </p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          This market may have been removed, or the link is incorrect.
        </p>
        <Link
          to="/community"
          className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to markets
        </Link>
      </div>
    );
  }

  /* -------------------------------- Render ---------------------------------- */

  const history = selectedMarket ? bingo.priceHistory?.[selectedMarket.id] || [] : [];
  const selectedTitle = contractTitle(selectedKind, selectedMarket);
  const selectedSubtitle = contractSubtitle(selectedKind, selectedMarket, gridSize);
  const selectedPrice = clamp01(
    Number(selectedMarket?.currentPrice ?? selectedMarket?.yesPrice ?? 0.5)
  );
  const selectedPct = Math.round(selectedPrice * 100);
  const selectedNoPct = 100 - selectedPct;
  const isSelectedSettled = selectedOutcome !== null;
  const totalTrades = Array.isArray(bingo.recentTrades) ? bingo.recentTrades.length : 0;

  return (
    <div className="pb-24 lg:pb-0">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_356px] lg:grid-rows-[auto_auto_1fr]">
        {/* ------------------------------- Header ------------------------------- */}
        <header className="min-w-0 lg:col-start-1 lg:row-start-1">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]"
          >
            <Link
              to="/community"
              className="inline-flex items-center gap-1 transition-colors hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={13} aria-hidden="true" />
              Markets
            </Link>
            <ChevronRight size={12} aria-hidden="true" />
            <span className="truncate text-[var(--text-secondary)]">
              {bingo.category || 'Community'}
            </span>
          </nav>

          <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
            <h1 className="max-w-3xl text-[22px] font-semibold leading-tight tracking-tight text-[var(--text-primary)] sm:text-[26px]">
              {bingo.title}
            </h1>
            {bingoFinalized && (
              <span className="inline-flex h-7 shrink-0 items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-500">
                Settled
              </span>
            )}
          </div>

          {/* Inline stats */}
          <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-[12.5px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <BarChart3 size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
              <span className="text-[var(--text-muted)]">Volume</span>
              <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                {formatCoins(bingo.totalVolume)} coins
              </span>
            </span>
            <span className="hidden h-3.5 w-px bg-[var(--border-subtle)] sm:block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5">
              <Users size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
              <span className="text-[var(--text-muted)]">Traders</span>
              <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                {Number(bingo.traderCount) || 0}
              </span>
            </span>
            <span className="hidden h-3.5 w-px bg-[var(--border-subtle)] sm:block" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5">
              <Clock size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
              <span className="text-[var(--text-muted)]">Ends</span>
              <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                {countdown}
              </span>
            </span>
            <span className="hidden h-3.5 w-px bg-[var(--border-subtle)] sm:block" aria-hidden="true" />
            <GameModeBadge mode={bingo.gameMode} size="sm" />
            <span className="inline-flex h-6 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)] tabular-nums">
              {gridSize}×{gridSize}
            </span>
          </div>

          {bingo.description && (
            <p className="mt-3 line-clamp-2 max-w-3xl text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {bingo.description}
            </p>
          )}

          {/* Mode payout strip */}
          <div className="mt-4 flex flex-wrap items-stretch overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 px-4 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                <Layers size={15} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold leading-tight text-[var(--text-primary)]">
                  {modeDef.name}
                </span>
                <span className="mt-0.5 block truncate text-[11.5px] leading-tight text-[var(--text-muted)]">
                  {modeDef.tagline}
                </span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5 sm:border-l sm:border-t-0">
              {(modeDef.payoutTiers || []).map((tier) => (
                <span
                  key={tier.label}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] leading-none"
                >
                  <span className="text-[var(--text-muted)]">{tier.label}</span>
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {tier.payout}
                  </span>
                </span>
              ))}
            </div>
          </div>
        </header>

        {/* ------------------------ Chart + Contract Matrix --------------------- */}
        <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-start-2">
          <PriceChart
            history={history}
            currentPrice={selectedPrice}
            label={selectedTitle}
            subtitle={selectedSubtitle}
            status={isSelectedSettled ? 'resolved' : 'open'}
          />
          <BingoMarketBoard
            bingo={bingo}
            selectedMarketId={selectedMarketId}
            onSelectMarket={handleSelectMarket}
            positions={positions}
          />
        </div>

        {/* ---------------------------- Order Ticket ---------------------------- */}
        <aside
          ref={ticketRef}
          className="min-w-0 scroll-mt-20 lg:col-start-2 lg:row-span-3 lg:row-start-1"
        >
          {selectedMarket ? (
            <OrderTicket
              key={selectedMarket.id}
              bingo={bingo}
              market={selectedMarket}
              marketKind={selectedKind}
              onTradeSuccess={handleTradeSuccess}
              directionSignal={directionSignal}
            />
          ) : (
            <OrderTicket bingo={bingo} market={null} marketKind="square" />
          )}
        </aside>

        {/* -------------------- Docked underline tabs + panels ------------------ */}
        <section className="min-w-0 lg:col-start-1 lg:row-start-3">
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
            <div
              role="tablist"
              aria-label="Market details"
              className="flex items-center gap-0.5 overflow-x-auto border-b border-[var(--border-subtle)] px-2 sm:px-3"
            >
              {TABS.map(({ id: tabId, label, Icon }) => {
                const active = tab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    role="tab"
                    id={`tab-${tabId}`}
                    aria-selected={active}
                    aria-controls={`panel-${tabId}`}
                    onClick={() => setTab(tabId)}
                    className={`relative inline-flex h-11 shrink-0 items-center gap-1.5 px-3 text-[13px] transition-colors ${
                      active
                        ? 'font-semibold text-[var(--text-primary)]'
                        : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon
                      size={14}
                      strokeWidth={2.25}
                      aria-hidden="true"
                      className={active ? 'text-[#2E5CFF]' : ''}
                    />
                    {label}
                    {tabId === 'lines' && (
                      <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                        {bingo.derivedMarkets?.length || 0}
                      </span>
                    )}
                    {tabId === 'activity' && totalTrades > 0 && (
                      <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                        {totalTrades}
                      </span>
                    )}
                    {active && (
                      <span
                        className="absolute inset-x-2 -bottom-px h-[2px] bg-[#2E5CFF]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* All panels share a fixed 560px footprint so switching tabs never jumps */}
            <div
              id={`panel-${tab}`}
              role="tabpanel"
              aria-labelledby={`tab-${tab}`}
              className="min-h-[560px]"
            >
              {tab === 'lines' && (
                <LinesOddsTable
                  bingo={bingo}
                  board={board}
                  selectedMarketId={selectedMarketId}
                  onPick={handlePickFromTable}
                />
              )}

              {tab === 'depth' && (
                <div className="h-[560px] overflow-y-auto">
                  <OrderDepthLadder market={selectedMarket} />
                </div>
              )}

              {tab === 'activity' && <ActivityTable trades={bingo.recentTrades || []} />}

              {tab === 'rules' && (
                <div className="h-[560px] overflow-y-auto">
                  <RulesPanel bingo={bingo} />
                </div>
              )}

              {tab === 'resolve' && (
                <div className="h-[560px] overflow-y-auto">
                  <ResolveConsole bingo={bingo} onResolved={handleResolved} />
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* --------------------- Mobile sticky quick-trade bar ------------------- */}
      {selectedMarket && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 lg:hidden">
          <div className="mx-auto flex max-w-xl items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11.5px] font-semibold leading-tight text-[var(--text-primary)]">
                {selectedTitle}
              </p>
              <p className="mt-0.5 truncate text-[10.5px] leading-tight text-[var(--text-muted)] tabular-nums">
                {isSelectedSettled
                  ? `Settled ${selectedOutcome === 1 ? 'HIT' : 'MISS'} · ${selectedOutcome === 1 ? '100¢' : '0¢'}`
                  : `${selectedPct}% chance · Y ${selectedPct}¢ · N ${selectedNoPct}¢`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleQuickSide('YES')}
              disabled={isSelectedSettled}
              aria-label={`Buy Yes on ${selectedTitle}`}
              className="h-9 shrink-0 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-3 text-[12px] font-semibold text-emerald-500 tabular-nums transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Yes {selectedPct}¢
            </button>
            <button
              type="button"
              onClick={() => handleQuickSide('NO')}
              disabled={isSelectedSettled}
              aria-label={`Buy No on ${selectedTitle}`}
              className="h-9 shrink-0 rounded-lg border border-rose-500/50 bg-rose-500/10 px-3 text-[12px] font-semibold text-rose-500 tabular-nums transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              No {selectedNoPct}¢
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
