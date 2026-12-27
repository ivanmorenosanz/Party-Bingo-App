import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowUpRight,
    Briefcase,
    Clock,
    Coins,
    History,
    Loader2,
    Plus,
    Receipt,
    RefreshCw,
    TrendingDown,
    TrendingUp,
    Wallet,
    X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { usePositions } from '../../context/PositionsContext';
import { useToast } from '../../context/ToastContext';
import { marketsAPI } from '../../api/client';
import GameModeBadge from '../../components/ui/GameModeBadge';
import StatTile from '../../components/ui/StatTile';
import EmptyState from '../../components/ui/EmptyState';

/* -------------------------------------------------------------------------- */
/* Formatting helpers (prices are 0..1 probabilities, values are whole coins)  */
/* -------------------------------------------------------------------------- */

function fmtNum(value, maxFractionDigits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString('en-US', { maximumFractionDigits: maxFractionDigits });
}

function fmtShares(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function fmtSigned(value) {
    const n = Math.round(Number(value) || 0);
    if (n > 0) return `+${fmtNum(n)}`;
    if (n < 0) return `-${fmtNum(Math.abs(n))}`;
    return '0';
}

function fmtCents(price) {
    const n = Number(price);
    if (!Number.isFinite(n)) return '—';
    return `${Math.round(n * 100)}¢`;
}

function fmtDateTime(timestamp) {
    if (!timestamp) return '—';
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}

function pnlTone(value) {
    const n = Number(value) || 0;
    if (n > 0) return 'text-emerald-500';
    if (n < 0) return 'text-rose-500';
    return 'text-[var(--text-muted)]';
}

/** Price of the side the user actually holds (server stores the YES price). */
function heldPrice(position) {
    const p = Number(position.currentPrice) || 0;
    return String(position.direction).toUpperCase() === 'NO' ? 1 - p : p;
}

/** Remaining cost basis for an open position (server: unrealized = value - basis). */
function costBasis(position) {
    return Math.max(0, (Number(position.currentValue) || 0) - (Number(position.unrealizedPnl) || 0));
}

function fmtPct(pnl, basis) {
    if (!basis || basis <= 0) return '0%';
    const pct = Math.round((pnl / basis) * 100);
    return `${pct > 0 ? '+' : ''}${pct}%`;
}

function positionTitle(position) {
    return position.bingoTitle || position.marketLabel || 'Market';
}

function contractLabel(position) {
    return position.marketLabel || position.code || 'Contract';
}

function extractProceeds(res) {
    const candidates = [
        res?.proceeds,
        res?.trade?.proceedsCoins,
        res?.quote?.proceedsCoins,
        res?.quote?.proceeds,
    ];
    for (const candidate of candidates) {
        const n = Number(candidate);
        if (Number.isFinite(n)) return n;
    }
    return 0;
}

function extractBalance(res) {
    const n = Number(res?.newBalance);
    return Number.isFinite(n) ? n : undefined;
}

function ledgerMeta(tx) {
    const description = String(tx?.description || '');
    const upper = description.toUpperCase();
    const amount = Math.abs(Number(tx?.amount) || 0);

    if (upper.startsWith('BUY')) {
        return { label: 'Buy', tone: 'sky', signed: -amount };
    }
    if (upper.startsWith('SELL')) {
        return { label: 'Sell', tone: 'emerald', signed: amount };
    }
    if (tx?.type === 'spend') {
        return { label: 'Spend', tone: 'rose', signed: -amount };
    }
    return { label: 'Credit', tone: 'emerald', signed: amount };
}

/* -------------------------------------------------------------------------- */
/* Small presentational pieces                                                */
/* -------------------------------------------------------------------------- */

function DirectionPill({ direction }) {
    const isYes = String(direction).toUpperCase() === 'YES';
    return (
        <span
            className={`inline-flex h-5 items-center rounded border px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide ${
                isYes
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
            }`}
        >
            {isYes ? 'YES' : 'NO'}
        </span>
    );
}

function ResultBadge({ position }) {
    if (position.status === 'won') {
        return (
            <span className="inline-flex h-6 items-center rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 text-[11px] font-bold uppercase leading-none tracking-wide text-emerald-500 tabular-nums">
                WON +{fmtNum(position.settledPayout)}
            </span>
        );
    }
    if (position.status === 'lost') {
        return (
            <span className="inline-flex h-6 items-center rounded-md border border-rose-500/30 bg-rose-500/10 px-2 text-[11px] font-bold uppercase leading-none tracking-wide text-rose-500">
                LOST
            </span>
        );
    }
    return (
        <span className="inline-flex h-6 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-bold uppercase leading-none tracking-wide text-[var(--text-muted)]">
            CLOSED
        </span>
    );
}

function LedgerTypePill({ meta }) {
    const toneClass =
        meta.tone === 'sky'
            ? 'border-sky-500/30 bg-sky-500/10 text-sky-500'
            : meta.tone === 'rose'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500';
    return (
        <span
            className={`inline-flex h-5 items-center rounded border px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide ${toneClass}`}
        >
            {meta.label}
        </span>
    );
}

function LedgerAmount({ meta }) {
    const toneClass =
        meta.signed > 0 ? 'text-emerald-500' : meta.signed < 0 ? 'text-rose-500' : 'text-[var(--text-muted)]';
    const text = `${meta.signed > 0 ? '+' : meta.signed < 0 ? '-' : ''}${fmtNum(Math.abs(meta.signed))}`;
    return <span className={`font-semibold tabular-nums ${toneClass}`}>{text}</span>;
}

const TH_CLASS =
    'whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]';
const TABLE_WRAPPER =
    'hidden overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] md:block';

/* -------------------------------------------------------------------------- */
/* Sell modal — real server quote + partial / full sell                       */
/* -------------------------------------------------------------------------- */

function SellModal({ position, userId, onClose, onSold }) {
    const maxShares = Number(position.netShares) || 0;
    const [sharesInput, setSharesInput] = useState(() => String(maxShares));
    const [quote, setQuote] = useState(null);
    const [quoteLoading, setQuoteLoading] = useState(false);
    const [quoteError, setQuoteError] = useState(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState(null);

    const parsedShares = Number(sharesInput);
    const validShares =
        Number.isFinite(parsedShares) && parsedShares > 0 && parsedShares <= maxShares + 1e-9;

    // Escape closes the modal (unless a sell request is in flight)
    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.key === 'Escape' && !submitting) onClose?.();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose, submitting]);

    // Lock page scroll while the modal is open
    useEffect(() => {
        const previous = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = previous;
        };
    }, []);

    // Live server quote (debounced) — LMSR sell pricing, no client-side estimates
    useEffect(() => {
        if (!validShares) {
            setQuote(null);
            setQuoteError(null);
            setQuoteLoading(false);
            return undefined;
        }
        let cancelled = false;
        setQuoteLoading(true);
        setQuoteError(null);
        const timer = setTimeout(async () => {
            try {
                const data = await marketsAPI.getPrice(position.marketId, {
                    direction: position.direction,
                    shares: parsedShares,
                    side: 'SELL',
                });
                if (!cancelled) {
                    setQuote(data);
                    setQuoteError(null);
                }
            } catch (err) {
                if (!cancelled) {
                    setQuote(null);
                    setQuoteError(err?.message || 'Quote unavailable');
                }
            } finally {
                if (!cancelled) setQuoteLoading(false);
            }
        }, 200);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [position.marketId, position.direction, parsedShares, validShares]);

    const setFraction = (fraction) => {
        const next =
            fraction >= 1
                ? maxShares
                : Math.min(maxShares, Math.max(1, Math.round(maxShares * fraction)));
        setSharesInput(String(next));
        setError(null);
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (submitting) return;
        if (!validShares) {
            setError(`Enter between 1 and ${fmtShares(maxShares)} shares.`);
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            const res = await marketsAPI.trade(position.marketId, {
                userId,
                direction: position.direction,
                side: 'SELL',
                shares: parsedShares,
            });
            await onSold(position, parsedShares, res);
        } catch (err) {
            setError(err?.message || 'Failed to sell position');
            setSubmitting(false);
        }
    };

    const quickButtons = [
        { label: '25%', fraction: 0.25 },
        { label: '50%', fraction: 0.5 },
        { label: '75%', fraction: 0.75 },
        { label: 'All', fraction: 1 },
    ];

    return (
        <div
            className="fixed inset-0 z-[120] flex items-end justify-center p-4 sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sell-modal-title"
        >
            <div
                className="absolute inset-0 animate-fade-in bg-black/50"
                onClick={() => !submitting && onClose?.()}
                aria-hidden="true"
            />

            <form
                onSubmit={handleSubmit}
                className="relative z-10 w-full max-w-sm animate-scale-in rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
                <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                    <h2
                        id="sell-modal-title"
                        className="text-sm font-semibold tracking-tight text-[var(--text-primary)]"
                    >
                        Sell position
                    </h2>
                    <button
                        type="button"
                        onClick={() => !submitting && onClose?.()}
                        aria-label="Close sell dialog"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    >
                        <X size={15} aria-hidden="true" />
                    </button>
                </header>

                <div className="space-y-3 px-4 py-4">
                    <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                            {positionTitle(position)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <DirectionPill direction={position.direction} />
                            <span className="truncate text-xs text-[var(--text-secondary)]">
                                {contractLabel(position)}
                            </span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-muted)] tabular-nums">
                            {fmtShares(maxShares)} shares available · Avg {fmtCents(position.avgEntryPrice)} ·
                            Now {fmtCents(heldPrice(position))}
                        </p>
                    </div>

                    <div>
                        <div className="flex items-center justify-between gap-2">
                            <label
                                htmlFor="sell-shares-input"
                                className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                            >
                                Shares to sell
                            </label>
                            <button
                                type="button"
                                onClick={() => setFraction(1)}
                                disabled={submitting}
                                className="text-[11px] font-semibold text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline disabled:opacity-50"
                            >
                                Max {fmtShares(maxShares)}
                            </button>
                        </div>
                        <input
                            id="sell-shares-input"
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            value={sharesInput}
                            onChange={(event) => {
                                setSharesInput(event.target.value.replace(/[^0-9.]/g, ''));
                                setError(null);
                            }}
                            disabled={submitting}
                            className="mt-1.5 h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-sm font-semibold text-[var(--text-primary)] tabular-nums outline-none transition-colors focus:border-[var(--text-muted)] disabled:opacity-60"
                            aria-invalid={!validShares && sharesInput !== ''}
                        />
                        <div className="mt-2 grid grid-cols-4 gap-1.5">
                            {quickButtons.map((btn) => (
                                <button
                                    key={btn.label}
                                    type="button"
                                    onClick={() => setFraction(btn.fraction)}
                                    disabled={submitting}
                                    className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                                >
                                    {btn.label}
                                </button>
                            ))}
                        </div>
                        {!validShares && sharesInput !== '' && (
                            <p className="mt-1.5 text-[11px] text-rose-500 tabular-nums">
                                Enter 1 to {fmtShares(maxShares)} shares.
                            </p>
                        )}
                    </div>

                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                            <span>Estimated proceeds</span>
                            {quoteLoading ? (
                                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                                    Quoting…
                                </span>
                            ) : quote ? (
                                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                                    {fmtNum(quote.proceedsCoins ?? quote.proceeds)} coins
                                </span>
                            ) : (
                                <span className="text-[var(--text-muted)]">—</span>
                            )}
                        </div>
                        {quote && !quoteLoading && (
                            <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                                Avg fill {fmtCents(quote.avgPrice ?? quote.pricePerShare)} per share ·{' '}
                                {fmtShares(parsedShares)} {position.direction} shares
                            </p>
                        )}
                        {quoteError && !quoteLoading && (
                            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                                Live quote unavailable. The server prices this order on submit.
                            </p>
                        )}
                    </div>

                    {error && (
                        <p
                            role="alert"
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500"
                        >
                            {error}
                        </p>
                    )}
                </div>

                <footer className="flex items-center gap-2 border-t border-[var(--border-subtle)] px-4 py-3">
                    <button
                        type="button"
                        onClick={() => !submitting && onClose?.()}
                        disabled={submitting}
                        className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={submitting || !validShares}
                        className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-500 text-[13px] font-semibold text-white transition-colors hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {submitting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                        {submitting ? 'Selling…' : `Sell ${position.direction}`}
                    </button>
                </footer>
            </form>
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* PortfolioPage — full financial dashboard                                   */
/* -------------------------------------------------------------------------- */

export default function PortfolioPage() {
    const { user } = useAuth();
    const {
        coins,
        transactions,
        loading: walletLoading,
        topupCoins,
        syncBalance,
        refreshWallet,
    } = useWallet();
    const { positions, summary, loading, error, refreshPositions } = usePositions();
    const { toast } = useToast();

    const [tab, setTab] = useState('active');
    const [topupBusy, setTopupBusy] = useState(false);
    const [sellTarget, setSellTarget] = useState(null);

    const active = positions.filter((p) => p.status === 'open' && Number(p.netShares) > 0);
    const settled = positions.filter((p) => p.status !== 'open');
    const ledger = Array.isArray(transactions) ? transactions : [];

    const openValue = Number(summary.openValue) || 0;
    const walletCoins = Number(coins) || 0;
    const portfolioValue = openValue + walletCoins;
    const unrealized = Number(summary.unrealizedPnl) || 0;
    const realized = Number(summary.realizedPnl) || 0;
    const winRate = Number(summary.winRate) || 0;
    const winRateText = winRate.toLocaleString('en-US', { maximumFractionDigits: 1 });

    const tabs = [
        { id: 'active', label: 'Active Positions', count: active.length },
        { id: 'settled', label: 'Settled History', count: settled.length },
        { id: 'ledger', label: 'Cash Ledger', count: ledger.length },
    ];

    const initialLoading = loading && positions.length === 0;

    const handleRefresh = useCallback(async () => {
        await Promise.all([refreshPositions(), refreshWallet()]);
    }, [refreshPositions, refreshWallet]);

    const handleDeposit = async () => {
        if (topupBusy) return;
        setTopupBusy(true);
        try {
            const res = await topupCoins();
            if (res?.success) {
                const added = Number(res.added ?? 500);
                toast.success(`+${fmtNum(added)} coins added to your wallet.`, 'Deposit complete');
            } else {
                toast.error(res?.error || 'Deposit could not be completed.', 'Deposit failed');
            }
        } catch (err) {
            toast.error(err?.message || 'Deposit could not be completed.', 'Deposit failed');
        } finally {
            setTopupBusy(false);
        }
    };

    const openSellModal = (position) => {
        setSellTarget(position);
    };

    const closeSellModal = useCallback(() => {
        setSellTarget(null);
    }, []);

    const handleSold = useCallback(
        async (position, qty, res) => {
            const proceeds = extractProceeds(res);
            syncBalance(extractBalance(res));
            setSellTarget(null);
            const remaining = Math.max(0, (Number(position.netShares) || 0) - Number(qty || 0));
            try {
                await Promise.all([refreshPositions(), refreshWallet()]);
            } catch {
                // Refresh failures surface through the context error states.
            }
            const suffix = remaining > 1e-9 ? ` ${fmtShares(remaining)} shares remain open.` : '';
            toast.success(
                `Sold ${fmtShares(qty)} ${position.direction} shares for ${fmtNum(proceeds)} coins.${suffix}`,
                'Position sold'
            );
        },
        [syncBalance, refreshPositions, refreshWallet, toast]
    );

    return (
        <div className="space-y-5">
            {/* ------------------------------- Header ------------------------------- */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                        Portfolio
                    </h1>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                        Server-settled positions, live mark-to-market value, and cash activity.
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <button
                        type="button"
                        onClick={handleDeposit}
                        disabled={topupBusy}
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {topupBusy ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                        ) : (
                            <Plus size={14} aria-hidden="true" />
                        )}
                        +500 Deposit
                    </button>
                    <Link
                        to="/"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--text-primary)] px-3.5 text-[13px] font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                    >
                        Explore Markets
                        <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                </div>
            </div>

            {/* ----------------------------- Error banner --------------------------- */}
            {error && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-500">
                    <span className="min-w-0 truncate">{error}</span>
                    <button
                        type="button"
                        onClick={handleRefresh}
                        className="shrink-0 text-xs font-semibold underline underline-offset-2"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* -------------------------------- KPIs -------------------------------- */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile
                    label="Portfolio Value"
                    value={`${fmtNum(portfolioValue)} coins`}
                    subtext="Cash + open positions"
                    icon={Wallet}
                    accent="sky"
                />
                <StatTile
                    label="Available Cash"
                    value={`${fmtNum(walletCoins)} coins`}
                    subtext="Ready to trade"
                    icon={Coins}
                    accent="amber"
                />
                <StatTile
                    label="Unrealized PnL"
                    value={
                        <span className={pnlTone(unrealized)}>{fmtSigned(unrealized)} coins</span>
                    }
                    subtext={`${active.length} active position${active.length === 1 ? '' : 's'}`}
                    icon={unrealized >= 0 ? TrendingUp : TrendingDown}
                    accent={unrealized >= 0 ? 'emerald' : 'rose'}
                />
                <StatTile
                    label="Realized PnL"
                    value={<span className={pnlTone(realized)}>{fmtSigned(realized)} coins</span>}
                    subtext={`Win rate: ${winRateText}%`}
                    icon={realized >= 0 ? TrendingUp : TrendingDown}
                    accent={realized >= 0 ? 'emerald' : 'rose'}
                />
            </div>

            {/* -------------------------------- Tabs -------------------------------- */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-5 overflow-x-auto" role="tablist" aria-label="Portfolio views">
                    {tabs.map((item) => {
                        const selected = tab === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => setTab(item.id)}
                                className={`-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-semibold transition-colors ${
                                    selected
                                        ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                        : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                                }`}
                            >
                                {item.label}
                                <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--text-secondary)] tabular-nums">
                                    {item.count}
                                </span>
                            </button>
                        );
                    })}
                </div>
                <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={loading || walletLoading}
                    aria-label="Refresh portfolio"
                    className="mb-1.5 inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                    <RefreshCw
                        size={13}
                        className={loading || walletLoading ? 'animate-spin' : ''}
                        aria-hidden="true"
                    />
                    Refresh
                </button>
            </div>

            {/* ----------------------------- Tab content ---------------------------- */}
            {initialLoading ? (
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-16 text-sm text-[var(--text-secondary)]">
                    <Loader2 size={16} className="mr-2 animate-spin" aria-hidden="true" />
                    Loading positions…
                </div>
            ) : tab === 'active' ? (
                active.length === 0 ? (
                    <EmptyState
                        icon={Briefcase}
                        title="No active positions"
                        description="Buy YES or NO shares on any open market to start building your portfolio."
                        actionLabel="Explore Markets"
                        actionTo="/"
                    />
                ) : (
                    <>
                        {/* Desktop table */}
                        <div className={TABLE_WRAPPER}>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[920px] border-collapse text-left">
                                    <thead>
                                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                                            <th className={`${TH_CLASS} pl-4 text-left`}>Market &amp; Contract</th>
                                            <th className={`${TH_CLASS} text-left`}>Mode</th>
                                            <th className={`${TH_CLASS} text-left`}>Side</th>
                                            <th className={`${TH_CLASS} text-right`}>Shares</th>
                                            <th className={`${TH_CLASS} text-right`}>Avg Price</th>
                                            <th className={`${TH_CLASS} text-right`}>Current</th>
                                            <th className={`${TH_CLASS} text-right`}>Value</th>
                                            <th className={`${TH_CLASS} text-right`}>PnL</th>
                                            <th className={`${TH_CLASS} pr-4 text-right`}>Action</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--border-subtle)]">
                                        {active.map((pos) => {
                                            const pnl = Number(pos.unrealizedPnl) || 0;
                                            const basis = costBasis(pos);
                                            return (
                                                <tr
                                                    key={pos.positionId}
                                                    className="transition-colors hover:bg-[var(--bg-card-hover)]"
                                                >
                                                    <td className="max-w-[260px] px-4 py-3">
                                                        {pos.bingoId ? (
                                                            <Link
                                                                to={`/community/${pos.bingoId}`}
                                                                className="block truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline"
                                                                title={positionTitle(pos)}
                                                            >
                                                                {positionTitle(pos)}
                                                            </Link>
                                                        ) : (
                                                            <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                                                {positionTitle(pos)}
                                                            </span>
                                                        )}
                                                        <p
                                                            className="mt-0.5 truncate text-xs text-[var(--text-secondary)]"
                                                            title={contractLabel(pos)}
                                                        >
                                                            {contractLabel(pos)}
                                                        </p>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <GameModeBadge mode={pos.gameMode} size="xs" />
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <DirectionPill direction={pos.direction} />
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] font-medium text-[var(--text-primary)] tabular-nums">
                                                        {fmtShares(pos.netShares)}
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] text-[var(--text-secondary)] tabular-nums">
                                                        {fmtCents(pos.avgEntryPrice)}
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] text-[var(--text-primary)] tabular-nums">
                                                        {fmtCents(heldPrice(pos))}
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
                                                        {fmtNum(pos.currentValue)}
                                                    </td>
                                                    <td
                                                        className={`px-3 py-3 text-right text-[13px] font-semibold tabular-nums ${pnlTone(pnl)}`}
                                                    >
                                                        <div>{fmtSigned(pnl)}</div>
                                                        <div className="text-[11px] font-medium opacity-80">
                                                            {fmtPct(pnl, basis)}
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-3 text-right">
                                                        <div className="inline-flex items-center justify-end gap-1.5">
                                                            <Link
                                                                to={`/community/${pos.bingoId}`}
                                                                className="inline-flex h-7 items-center rounded-md px-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                                                            >
                                                                View
                                                            </Link>
                                                            <button
                                                                type="button"
                                                                onClick={() => openSellModal(pos)}
                                                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-rose-500/50 hover:text-rose-500"
                                                            >
                                                                Sell
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Mobile stacked cards */}
                        <div className="space-y-2.5 md:hidden">
                            {active.map((pos) => {
                                const pnl = Number(pos.unrealizedPnl) || 0;
                                const basis = costBasis(pos);
                                return (
                                    <article
                                        key={pos.positionId}
                                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0 flex-1">
                                                <Link
                                                    to={`/community/${pos.bingoId}`}
                                                    className="line-clamp-2 text-[13px] font-semibold leading-5 text-[var(--text-primary)] hover:underline"
                                                >
                                                    {positionTitle(pos)}
                                                </Link>
                                                <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                                                    {contractLabel(pos)}
                                                </p>
                                            </div>
                                            <GameModeBadge mode={pos.gameMode} size="xs" />
                                        </div>

                                        <div className="mt-2 flex items-center gap-1.5">
                                            <DirectionPill direction={pos.direction} />
                                            <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                                                {fmtShares(pos.netShares)} shares
                                            </span>
                                        </div>

                                        <dl className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px]">
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">Avg · Now</dt>
                                                <dd className="mt-0.5 truncate font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtCents(pos.avgEntryPrice)} → {fmtCents(heldPrice(pos))}
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">Value</dt>
                                                <dd className="mt-0.5 truncate font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtNum(pos.currentValue)}
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">PnL</dt>
                                                <dd
                                                    className={`mt-0.5 truncate font-semibold tabular-nums ${pnlTone(pnl)}`}
                                                >
                                                    {fmtSigned(pnl)} ({fmtPct(pnl, basis)})
                                                </dd>
                                            </div>
                                        </dl>

                                        <div className="mt-3 flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => openSellModal(pos)}
                                                className="inline-flex h-9 flex-1 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-rose-500/50 hover:text-rose-500"
                                            >
                                                Sell
                                            </button>
                                            <Link
                                                to={`/community/${pos.bingoId}`}
                                                className="inline-flex h-9 flex-1 items-center justify-center rounded-lg bg-[var(--text-primary)] text-[13px] font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                                            >
                                                View
                                            </Link>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    </>
                )
            ) : tab === 'settled' ? (
                settled.length === 0 ? (
                    <EmptyState
                        icon={History}
                        title="No settled positions yet"
                        description="When a market resolves or you close a position, the final payout and realized PnL land here."
                        actionLabel="Explore Markets"
                        actionTo="/"
                    />
                ) : (
                    <>
                        {/* Desktop table */}
                        <div className={TABLE_WRAPPER}>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[920px] border-collapse text-left">
                                    <thead>
                                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                                            <th className={`${TH_CLASS} pl-4 text-left`}>Market &amp; Contract</th>
                                            <th className={`${TH_CLASS} text-left`}>Mode</th>
                                            <th className={`${TH_CLASS} text-left`}>Side</th>
                                            <th className={`${TH_CLASS} text-right`}>Shares</th>
                                            <th className={`${TH_CLASS} text-right`}>Avg Price</th>
                                            <th className={`${TH_CLASS} text-left`}>Result</th>
                                            <th className={`${TH_CLASS} text-right`}>Payout</th>
                                            <th className={`${TH_CLASS} text-right`}>Realized PnL</th>
                                            <th className={`${TH_CLASS} pr-4 text-right`}>Action</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--border-subtle)]">
                                        {settled.map((pos) => {
                                            const pnl = Number(pos.realizedPnl) || 0;
                                            const payout =
                                                pos.status === 'won'
                                                    ? Number(pos.settledPayout) || 0
                                                    : pos.status === 'closed'
                                                        ? Number(pos.realizedProceeds) || 0
                                                        : 0;
                                            return (
                                                <tr
                                                    key={pos.positionId}
                                                    className="transition-colors hover:bg-[var(--bg-card-hover)]"
                                                >
                                                    <td className="max-w-[260px] px-4 py-3">
                                                        <Link
                                                            to={`/community/${pos.bingoId}`}
                                                            className="block truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline"
                                                            title={positionTitle(pos)}
                                                        >
                                                            {positionTitle(pos)}
                                                        </Link>
                                                        <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                                                            {contractLabel(pos)}
                                                        </p>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <GameModeBadge mode={pos.gameMode} size="xs" />
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <DirectionPill direction={pos.direction} />
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] font-medium text-[var(--text-primary)] tabular-nums">
                                                        {fmtShares(
                                                            pos.status === 'closed'
                                                                ? pos.soldShares || pos.netShares
                                                                : pos.netShares
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] text-[var(--text-secondary)] tabular-nums">
                                                        {fmtCents(pos.avgEntryPrice)}
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <ResultBadge position={pos} />
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
                                                        {fmtNum(payout)}
                                                    </td>
                                                    <td
                                                        className={`px-3 py-3 text-right text-[13px] font-semibold tabular-nums ${pnlTone(pnl)}`}
                                                    >
                                                        {fmtSigned(pnl)}
                                                    </td>
                                                    <td className="px-4 py-3 text-right">
                                                        <Link
                                                            to={`/community/${pos.bingoId}`}
                                                            className="inline-flex h-7 items-center rounded-md px-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                                                        >
                                                            View
                                                        </Link>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Mobile stacked cards */}
                        <div className="space-y-2.5 md:hidden">
                            {settled.map((pos) => {
                                const pnl = Number(pos.realizedPnl) || 0;
                                const payout =
                                    pos.status === 'won'
                                        ? Number(pos.settledPayout) || 0
                                        : pos.status === 'closed'
                                            ? Number(pos.realizedProceeds) || 0
                                            : 0;
                                return (
                                    <article
                                        key={pos.positionId}
                                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0 flex-1">
                                                <Link
                                                    to={`/community/${pos.bingoId}`}
                                                    className="line-clamp-2 text-[13px] font-semibold leading-5 text-[var(--text-primary)] hover:underline"
                                                >
                                                    {positionTitle(pos)}
                                                </Link>
                                                <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                                                    {contractLabel(pos)}
                                                </p>
                                            </div>
                                            <GameModeBadge mode={pos.gameMode} size="xs" />
                                        </div>

                                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                            <DirectionPill direction={pos.direction} />
                                            <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                                                {fmtShares(
                                                    pos.status === 'closed'
                                                        ? pos.soldShares || pos.netShares
                                                        : pos.netShares
                                                )}{' '}
                                                shares
                                            </span>
                                            <ResultBadge position={pos} />
                                        </div>

                                        <dl className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px]">
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">Avg Price</dt>
                                                <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtCents(pos.avgEntryPrice)}
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">Payout</dt>
                                                <dd className="mt-0.5 font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtNum(payout)}
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-[var(--text-muted)]">Realized PnL</dt>
                                                <dd
                                                    className={`mt-0.5 truncate font-semibold tabular-nums ${pnlTone(pnl)}`}
                                                >
                                                    {fmtSigned(pnl)}
                                                </dd>
                                            </div>
                                        </dl>

                                        <Link
                                            to={`/community/${pos.bingoId}`}
                                            className="mt-3 inline-flex h-9 w-full items-center justify-center rounded-lg bg-[var(--text-primary)] text-[13px] font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                                        >
                                            View
                                        </Link>
                                    </article>
                                );
                            })}
                        </div>
                    </>
                )
            ) : ledger.length === 0 ? (
                <EmptyState
                    icon={Receipt}
                    title="No wallet activity yet"
                    description="Buys, sells, payouts, and deposits are recorded here straight from your server wallet."
                    actionLabel="Explore Markets"
                    actionTo="/"
                />
            ) : (
                <>
                    {/* Desktop ledger table */}
                    <div className={TABLE_WRAPPER}>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[720px] border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                                        <th className={`${TH_CLASS} pl-4 text-left`}>Type</th>
                                        <th className={`${TH_CLASS} text-left`}>Description</th>
                                        <th className={`${TH_CLASS} text-left`}>Date</th>
                                        <th className={`${TH_CLASS} pr-4 text-right`}>Amount</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border-subtle)]">
                                    {ledger.map((tx, index) => {
                                        const meta = ledgerMeta(tx);
                                        return (
                                            <tr
                                                key={tx.id || `${tx.timestamp || 'tx'}-${index}`}
                                                className="transition-colors hover:bg-[var(--bg-card-hover)]"
                                            >
                                                <td className="pl-4 pr-3 py-3">
                                                    <LedgerTypePill meta={meta} />
                                                </td>
                                                <td className="max-w-[420px] px-3 py-3">
                                                    <p
                                                        className="truncate text-[13px] text-[var(--text-primary)]"
                                                        title={tx.description || ''}
                                                    >
                                                        {tx.description || 'Wallet activity'}
                                                    </p>
                                                </td>
                                                <td className="whitespace-nowrap px-3 py-3 text-xs text-[var(--text-secondary)] tabular-nums">
                                                    <span className="inline-flex items-center gap-1">
                                                        <Clock size={12} aria-hidden="true" />
                                                        {fmtDateTime(tx.timestamp)}
                                                    </span>
                                                </td>
                                                <td className="pl-3 pr-4 py-3 text-right text-[13px] tabular-nums">
                                                    <LedgerAmount meta={meta} />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Mobile ledger cards */}
                    <div className="space-y-2 md:hidden">
                        {ledger.map((tx, index) => {
                            const meta = ledgerMeta(tx);
                            return (
                                <article
                                    key={tx.id || `${tx.timestamp || 'tx'}-${index}`}
                                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <p className="min-w-0 flex-1 text-[13px] font-medium leading-5 text-[var(--text-primary)]">
                                            {tx.description || 'Wallet activity'}
                                        </p>
                                        <span className="shrink-0 text-[13px] tabular-nums">
                                            <LedgerAmount meta={meta} />
                                        </span>
                                    </div>
                                    <div className="mt-2 flex items-center justify-between gap-2">
                                        <LedgerTypePill meta={meta} />
                                        <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                                            <Clock size={11} aria-hidden="true" />
                                            {fmtDateTime(tx.timestamp)}
                                        </span>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                </>
            )}

            {/* ------------------------------ Sell modal ---------------------------- */}
            {sellTarget && (
                <SellModal
                    position={sellTarget}
                    userId={user?.id}
                    onClose={closeSellModal}
                    onSold={handleSold}
                />
            )}
        </div>
    );
}
