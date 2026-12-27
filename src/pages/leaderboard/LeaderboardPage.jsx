import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, Trophy } from 'lucide-react';
import { leaderboardAPI } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import EmptyState from '../../components/ui/EmptyState';

const TIMEFRAMES = [
    { id: 'all_time', label: 'All Time' },
    { id: 'weekly', label: 'Weekly' },
    { id: 'daily', label: 'Daily' },
];

const PODIUM_TINT = {
    1: '#D97706',
    2: '#94A3B8',
    3: '#B45309',
};

const TH_CLASS =
    'whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]';

function fmtCoins(value, signed = false) {
    const n = Number(value);
    const safe = Number.isFinite(n) ? Math.round(n) : 0;
    const abs = Math.abs(safe).toLocaleString('en-US');
    if (!signed) return abs;
    if (safe > 0) return `+${abs}`;
    if (safe < 0) return `-${abs}`;
    return '0';
}

function fmtPercent(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0%';
    return `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
}

function pnlTone(value) {
    const n = Number(value) || 0;
    if (n > 0) return 'text-emerald-500';
    if (n < 0) return 'text-rose-500';
    return 'text-[var(--text-muted)]';
}

function getInitials(name = '') {
    const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function WinRateBar({ value }) {
    const pct = Math.min(100, Math.max(0, Number(value) || 0));
    return (
        <div className="flex min-w-[110px] items-center gap-2">
            <div
                className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--bg-elevated)]"
                role="presentation"
            >
                <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${pct}%` }}
                />
            </div>
            <span className="w-12 text-right text-[13px] font-medium text-[var(--text-primary)] tabular-nums">
                {fmtPercent(value)}
            </span>
        </div>
    );
}

function PodiumCard({ entry, isCurrentUser }) {
    const tint = PODIUM_TINT[entry.rank] || 'var(--border-subtle)';
    const profit = Number(entry.netProfit) || 0;

    return (
        <div
            className={`min-w-0 rounded-xl border bg-[var(--bg-card)] p-4 ${
                isCurrentUser ? 'bg-[var(--accent-soft)]' : ''
            }`}
            style={{ borderColor: tint }}
        >
            <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                    <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums"
                        style={{
                            color: tint,
                            borderColor: tint,
                            backgroundColor: 'color-mix(in srgb, ' + tint + ' 12%, transparent)',
                        }}
                    >
                        #{entry.rank}
                    </span>
                    <div className="min-w-0">
                        <Link
                            to={`/profile/${entry.userId}`}
                            className="block truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline"
                            title={entry.username}
                        >
                            {entry.username}
                        </Link>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            {isCurrentUser ? 'You' : `${fmtCoins(entry.totalPredictions)} predictions`}
                        </p>
                    </div>
                </div>
                <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    {entry.rank === 1 ? 'Gold' : entry.rank === 2 ? 'Silver' : 'Bronze'}
                </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Net Profit
                    </p>
                    <p className={`mt-1 truncate text-[15px] font-semibold tabular-nums ${pnlTone(profit)}`}>
                        {fmtCoins(profit, true)}
                    </p>
                </div>
                <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Win Rate
                    </p>
                    <p className="mt-1 truncate text-[15px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {fmtPercent(entry.winRate)}
                    </p>
                </div>
                <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Streak
                    </p>
                    <p className="mt-1 truncate text-[15px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {fmtCoins(entry.currentStreak)}
                    </p>
                </div>
            </div>
        </div>
    );
}

export default function LeaderboardPage() {
    const { user } = useAuth();
    const [timeframe, setTimeframe] = useState('all_time');
    const [entries, setEntries] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const loadLeaderboard = useCallback(async (tf, { silent = false } = {}) => {
        if (!silent) setLoading(true);
        setError('');
        try {
            const data = await leaderboardAPI.get(tf);
            setEntries(Array.isArray(data?.entries) ? data.entries : []);
        } catch (err) {
            setEntries([]);
            setError(err?.message || 'Failed to load leaderboard.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        leaderboardAPI
            .get(timeframe)
            .then((data) => {
                if (!cancelled) setEntries(Array.isArray(data?.entries) ? data.entries : []);
            })
            .catch((err) => {
                if (!cancelled) {
                    setEntries([]);
                    setError(err?.message || 'Failed to load leaderboard.');
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [timeframe]);

    const currentUserId = user?.id || null;
    const podium = entries.slice(0, 3);
    const activeTimeframe = TIMEFRAMES.find((t) => t.id === timeframe);

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                        Leaderboard
                    </h1>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                        Top traders ranked by profit, win rate, activity, and streaks.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => loadLeaderboard(timeframe, { silent: true })}
                    disabled={loading}
                    aria-label="Refresh leaderboard"
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50 sm:self-auto"
                >
                    <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
                    Refresh
                </button>
            </div>

            {/* Timeframe tabs */}
            <div
                className="flex items-center gap-5 overflow-x-auto border-b border-[var(--border-subtle)]"
                role="tablist"
                aria-label="Leaderboard timeframe"
            >
                {TIMEFRAMES.map((tf) => {
                    const selected = timeframe === tf.id;
                    return (
                        <button
                            key={tf.id}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            onClick={() => setTimeframe(tf.id)}
                            className={`-mb-px inline-flex shrink-0 items-center border-b-2 pb-2.5 pt-1 text-[13px] font-semibold transition-colors ${
                                selected
                                    ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                            }`}
                        >
                            {tf.label}
                        </button>
                    );
                })}
            </div>

            {error && (
                <div
                    role="alert"
                    className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-500"
                >
                    <span className="min-w-0 truncate">{error}</span>
                    <button
                        type="button"
                        onClick={() => loadLeaderboard(timeframe)}
                        className="shrink-0 text-xs font-semibold underline underline-offset-2"
                    >
                        Retry
                    </button>
                </div>
            )}

            {loading ? (
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-16 text-sm text-[var(--text-secondary)]">
                    <Loader2 size={16} className="mr-2 animate-spin" aria-hidden="true" />
                    Loading {activeTimeframe?.label || ''} rankings…
                </div>
            ) : entries.length === 0 ? (
                <EmptyState
                    icon={Trophy}
                    title="No ranked traders yet"
                    description={`No ${activeTimeframe?.label || ''} standings are available. Place predictions on open markets to appear on the board.`}
                    actionLabel="Explore Markets"
                    actionTo="/"
                />
            ) : (
                <>
                    {/* Top 3 podium cards */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        {podium.map((entry) => (
                            <PodiumCard
                                key={entry.userId || `${entry.rank}-${entry.username}`}
                                entry={entry}
                                isCurrentUser={Boolean(currentUserId) && entry.userId === currentUserId}
                            />
                        ))}
                    </div>

                    {/* Dense financial table */}
                    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[760px] border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                                        <th className={`${TH_CLASS} pl-4 text-left`}>Rank</th>
                                        <th className={`${TH_CLASS} text-left`}>Trader</th>
                                        <th className={`${TH_CLASS} text-left`}>Win Rate</th>
                                        <th className={`${TH_CLASS} text-right`}>W / L</th>
                                        <th className={`${TH_CLASS} text-right`}>Streak</th>
                                        <th className={`${TH_CLASS} text-right`}>Net Profit</th>
                                        <th className={`${TH_CLASS} pr-4 text-right`}>Score</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--border-subtle)]">
                                    {entries.map((entry) => {
                                        const isCurrentUser =
                                            Boolean(currentUserId) && entry.userId === currentUserId;
                                        const profit = Number(entry.netProfit) || 0;
                                        return (
                                            <tr
                                                key={entry.userId || `${entry.rank}-${entry.username}`}
                                                className={`transition-colors ${
                                                    isCurrentUser
                                                        ? 'bg-[var(--accent-soft)]'
                                                        : 'hover:bg-[var(--bg-card-hover)]'
                                                }`}
                                            >
                                                <td className="whitespace-nowrap px-4 py-3 text-[13px] font-semibold text-[var(--text-secondary)] tabular-nums">
                                                    #{entry.rank}
                                                </td>
                                                <td className="max-w-[220px] px-3 py-3">
                                                    <Link
                                                        to={`/profile/${entry.userId}`}
                                                        className="flex min-w-0 items-center gap-2.5"
                                                    >
                                                        <span
                                                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold leading-none ${
                                                                isCurrentUser
                                                                    ? 'bg-[var(--accent)] text-white'
                                                                    : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                                            }`}
                                                        >
                                                            {getInitials(entry.username)}
                                                        </span>
                                                        <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline">
                                                            {entry.username}
                                                        </span>
                                                        {isCurrentUser && (
                                                            <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wide text-[var(--accent)]">
                                                                You
                                                            </span>
                                                        )}
                                                    </Link>
                                                </td>
                                                <td className="px-3 py-3">
                                                    <WinRateBar value={entry.winRate} />
                                                </td>
                                                <td className="whitespace-nowrap px-3 py-3 text-right text-[13px] text-[var(--text-secondary)] tabular-nums">
                                                    <span className="text-emerald-500">{fmtCoins(entry.wins)}</span>
                                                    <span className="px-1 text-[var(--text-muted)]">/</span>
                                                    <span className="text-rose-500">{fmtCoins(entry.losses)}</span>
                                                </td>
                                                <td className="whitespace-nowrap px-3 py-3 text-right text-[13px] font-medium text-[var(--text-primary)] tabular-nums">
                                                    {fmtCoins(entry.currentStreak)}
                                                </td>
                                                <td
                                                    className={`whitespace-nowrap px-3 py-3 text-right text-[13px] font-semibold tabular-nums ${pnlTone(profit)}`}
                                                >
                                                    {fmtCoins(profit, true)}
                                                </td>
                                                <td className="whitespace-nowrap px-4 py-3 text-right text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {Number(entry.score || 0).toLocaleString('en-US', {
                                                        maximumFractionDigits: 2,
                                                    })}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
