import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
    ArrowRight,
    Briefcase,
    Loader2,
    RefreshCw,
    X,
} from 'lucide-react';
import { usePositions } from '../../context/PositionsContext';
import { useWallet } from '../../context/WalletContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { marketsAPI } from '../../api/client';
import GameModeBadge from '../ui/GameModeBadge';
import EmptyState from '../ui/EmptyState';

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

function SettledBadge({ position }) {
    if (position.status === 'won') {
        return (
            <span className="inline-flex h-5 items-center rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide text-emerald-500 tabular-nums">
                WON +{fmtNum(position.settledPayout)}
            </span>
        );
    }
    if (position.status === 'lost') {
        return (
            <span className="inline-flex h-5 items-center rounded border border-rose-500/30 bg-rose-500/10 px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide text-rose-500">
                LOST
            </span>
        );
    }
    return (
        <span className="inline-flex h-5 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide text-[var(--text-muted)]">
            CLOSED
        </span>
    );
}

function SummaryMetric({ label, value, toneClass = 'text-[var(--text-primary)]' }) {
    return (
        <div className="min-w-0 px-3 py-2.5">
            <p className="truncate text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                {label}
            </p>
            <p className={`mt-1 truncate text-sm font-semibold leading-5 tabular-nums ${toneClass}`}>
                {value}
            </p>
        </div>
    );
}

function PositionCard({ position, selling, onSell, onNavigate }) {
    const isOpen = position.status === 'open' && Number(position.netShares) > 0;
    const pnl = Number(position.unrealizedPnl) || 0;
    const basis = costBasis(position);
    const title = positionTitle(position);
    const label = contractLabel(position);

    return (
        <article className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3">
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    {position.bingoId ? (
                        <Link
                            to={`/community/${position.bingoId}`}
                            onClick={onNavigate}
                            className="line-clamp-2 text-[13px] font-semibold leading-5 text-[var(--text-primary)] hover:underline"
                            title={title}
                        >
                            {title}
                        </Link>
                    ) : (
                        <p className="line-clamp-2 text-[13px] font-semibold leading-5 text-[var(--text-primary)]">
                            {title}
                        </p>
                    )}
                    <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]" title={label}>
                        {label}
                    </p>
                </div>
                <GameModeBadge mode={position.gameMode} size="xs" />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <DirectionPill direction={position.direction} />
                <span className="text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                    {fmtShares(position.netShares)} shares
                </span>
                {!isOpen && <SettledBadge position={position} />}
            </div>

            {isOpen ? (
                <>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                        <span>
                            Avg {fmtCents(position.avgEntryPrice)}
                            <span className="mx-1 text-[var(--text-muted)]">→</span>
                            Now {fmtCents(heldPrice(position))}
                        </span>
                        <span>
                            Value{' '}
                            <span className="font-semibold text-[var(--text-primary)]">
                                {fmtNum(position.currentValue)}
                            </span>
                        </span>
                        <span className={`font-semibold ${pnlTone(pnl)}`}>
                            PnL {fmtSigned(pnl)} ({fmtPct(pnl, basis)})
                        </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                        <span className="truncate text-[11px] text-[var(--text-muted)] tabular-nums">
                            Cost {fmtNum(Math.round(basis))} · Avg {fmtCents(position.avgEntryPrice)}
                        </span>
                        <button
                            type="button"
                            onClick={() => onSell(position)}
                            disabled={selling}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-rose-500/50 hover:text-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {selling && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                            {selling ? 'Selling…' : 'Sell'}
                        </button>
                    </div>
                </>
            ) : (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>Avg {fmtCents(position.avgEntryPrice)}</span>
                    {position.status === 'won' && (
                        <span>
                            Payout{' '}
                            <span className="font-semibold text-emerald-500">
                                {fmtNum(position.settledPayout)}
                            </span>
                        </span>
                    )}
                    {position.status === 'closed' && (
                        <span>
                            Sold for{' '}
                            <span className="font-semibold text-[var(--text-primary)]">
                                {fmtNum(position.realizedProceeds)}
                            </span>
                        </span>
                    )}
                    <span className={`font-semibold ${pnlTone(position.realizedPnl)}`}>
                        Realized {fmtSigned(position.realizedPnl)}
                    </span>
                </div>
            )}
        </article>
    );
}

/* -------------------------------------------------------------------------- */
/* PositionsPanel — slide-over portfolio drawer                               */
/* -------------------------------------------------------------------------- */

export default function PositionsPanel({ isOpen, onClose }) {
    const navigate = useNavigate();
    const { user } = useAuth();
    const { positions, summary, loading, error, refreshPositions } = usePositions();
    const { coins, syncBalance, refreshWallet } = useWallet();
    const { toast } = useToast();

    const [tab, setTab] = useState('active');
    const [sellingId, setSellingId] = useState(null);

    const active = positions.filter((p) => p.status === 'open' && Number(p.netShares) > 0);
    const settled = positions.filter((p) => p.status !== 'open');
    const visible = tab === 'active' ? active : settled;

    const openValue = Number(summary.openValue) || 0;
    const cash = Number(coins) || 0;
    const unrealized = Number(summary.unrealizedPnl) || 0;

    // Escape closes the drawer
    useEffect(() => {
        if (!isOpen) return undefined;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') onClose?.();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    // Lock page scroll while the drawer is open
    useEffect(() => {
        if (!isOpen) return undefined;
        const previous = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.body.style.overflow = previous;
        };
    }, [isOpen]);

    const handleRefresh = () => {
        refreshPositions();
    };

    const handleSell = async (position) => {
        if (!user?.id || sellingId) return;
        setSellingId(position.positionId);
        try {
            const res = await marketsAPI.trade(position.marketId, {
                userId: user.id,
                direction: position.direction,
                side: 'SELL',
                shares: position.netShares,
            });
            const proceeds = extractProceeds(res);
            syncBalance(extractBalance(res));
            await Promise.all([refreshPositions(), refreshWallet()]);
            toast.success(
                `Sold ${fmtShares(position.netShares)} ${position.direction} shares for ${fmtNum(proceeds)} coins.`,
                'Position closed'
            );
        } catch (err) {
            toast.error(err?.message || 'Could not sell this position.', 'Sell failed');
        } finally {
            setSellingId(null);
        }
    };

    const handleExplore = () => {
        onClose?.();
        navigate('/');
    };

    return (
        <div
            className={`fixed inset-0 z-[100] ${isOpen ? '' : 'pointer-events-none'}`}
            aria-hidden={!isOpen}
            {...(!isOpen ? { inert: '' } : {})}
        >
            {/* Backdrop */}
            <div
                onClick={onClose}
                className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${
                    isOpen ? 'opacity-100' : 'opacity-0'
                }`}
                aria-hidden="true"
            />

            {/* Panel */}
            <aside
                role="dialog"
                aria-modal="true"
                aria-label="Portfolio positions"
                className={`absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-transform duration-200 ease-out ${
                    isOpen ? 'translate-x-0' : 'translate-x-full'
                }`}
            >
                {/* Header */}
                <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                    <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                        Portfolio
                    </h2>
                    <div className="flex items-center gap-1">
                        <Link
                            to="/portfolio"
                            onClick={onClose}
                            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                            Open Full View
                            <ArrowRight size={13} aria-hidden="true" />
                        </Link>
                        <button
                            type="button"
                            onClick={handleRefresh}
                            disabled={loading}
                            aria-label="Refresh positions"
                            title="Refresh positions"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-50"
                        >
                            <RefreshCw
                                size={14}
                                className={loading ? 'animate-spin' : ''}
                                aria-hidden="true"
                            />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close portfolio panel"
                            title="Close"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                </header>

                {/* Summary strip */}
                <div className="mx-4 mt-4 grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                    <SummaryMetric label="Open Value" value={fmtNum(openValue)} />
                    <SummaryMetric label="Cash" value={fmtNum(cash)} />
                    <SummaryMetric
                        label="Unrealized PnL"
                        value={fmtSigned(unrealized)}
                        toneClass={pnlTone(unrealized)}
                    />
                </div>

                {/* Tabs */}
                <div
                    className="mt-4 flex items-center gap-5 border-b border-[var(--border-subtle)] px-4"
                    role="tablist"
                    aria-label="Position status"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'active'}
                        onClick={() => setTab('active')}
                        className={`-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-semibold transition-colors ${
                            tab === 'active'
                                ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                        }`}
                    >
                        Active (<span className="tabular-nums">{active.length}</span>)
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === 'settled'}
                        onClick={() => setTab('settled')}
                        className={`-mb-px inline-flex items-center gap-1.5 border-b-2 pb-2.5 pt-1 text-[13px] font-semibold transition-colors ${
                            tab === 'settled'
                                ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                        }`}
                    >
                        Settled (<span className="tabular-nums">{settled.length}</span>)
                    </button>
                </div>

                {/* List */}
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                    {error && (
                        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                            <span className="min-w-0 truncate">{error}</span>
                            <button
                                type="button"
                                onClick={handleRefresh}
                                className="shrink-0 font-semibold underline underline-offset-2"
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {loading && positions.length === 0 ? (
                        <div className="flex flex-col gap-2" aria-label="Loading positions">
                            {[0, 1, 2].map((index) => (
                                <div
                                    key={index}
                                    className="h-[116px] animate-pulse rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)]"
                                />
                            ))}
                        </div>
                    ) : visible.length === 0 ? (
                        tab === 'active' ? (
                            <EmptyState
                                icon={Briefcase}
                                title={positions.length === 0 ? 'No positions yet' : 'No active positions'}
                                description={
                                    positions.length === 0
                                        ? 'Buy YES or NO shares on any open market to start building your portfolio.'
                                        : 'All of your positions have settled. Check Settled for payouts and realized PnL.'
                                }
                                actionLabel="Explore Markets"
                                onAction={handleExplore}
                            />
                        ) : (
                            <EmptyState
                                icon={Briefcase}
                                title="No settled positions"
                                description="Resolved markets and closed trades will appear here with their final payout."
                                actionLabel="Explore Markets"
                                onAction={handleExplore}
                            />
                        )
                    ) : (
                        <div className="flex flex-col gap-2">
                            {visible.map((position) => (
                                <PositionCard
                                    key={position.positionId}
                                    position={position}
                                    selling={sellingId === position.positionId}
                                    onSell={handleSell}
                                    onNavigate={onClose}
                                />
                            ))}
                        </div>
                    )}
                </div>
            </aside>
        </div>
    );
}
