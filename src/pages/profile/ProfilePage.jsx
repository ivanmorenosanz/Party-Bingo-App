import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
    AlertCircle,
    Briefcase,
    Check,
    ChevronRight,
    Coins,
    Loader2,
    LogIn,
    LogOut,
    Moon,
    Pencil,
    Sun,
    UserPlus,
    Wallet,
    X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { usePositions } from '../../context/PositionsContext';
import { useBingo } from '../../context/BingoContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { usersAPI } from '../../api/client';
import StatTile from '../../components/ui/StatTile';
import EmptyState from '../../components/ui/EmptyState';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function getInitials(name = '') {
    const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function fmtNum(value, maxFractionDigits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString('en-US', { maximumFractionDigits: maxFractionDigits });
}

function fmtSigned(value) {
    const n = Math.round(Number(value) || 0);
    if (n > 0) return `+${fmtNum(n)}`;
    if (n < 0) return `-${fmtNum(Math.abs(n))}`;
    return '0';
}

function fmtDate(value) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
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

function isResolvedStatus(status) {
    return ['resolved', 'settled', 'closed', 'ended', 'finalized'].includes(
        String(status || '').toLowerCase()
    );
}

const STATUS_STYLES = {
    open: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500',
    resolved: 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]',
};

function StatusBadge({ status }) {
    const key = String(status || 'open').toLowerCase();
    const cls = STATUS_STYLES[key] || STATUS_STYLES.resolved;
    return (
        <span
            className={`inline-flex h-5 items-center rounded border px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide ${cls}`}
        >
            {isResolvedStatus(status) ? 'Resolved' : key}
        </span>
    );
}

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

/* -------------------------------------------------------------------------- */
/* Signed-out / not-found states                                              */
/* -------------------------------------------------------------------------- */

function SignedOutCard({ onGuest, guestBusy, error }) {
    return (
        <div className="mx-auto w-full max-w-md py-6">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-7">
                <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Wallet size={20} strokeWidth={1.9} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                        <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                            Your Profile
                        </h1>
                        <p className="text-xs text-[var(--text-muted)]">
                            Sign in to view your portfolio, positions, and ledger
                        </p>
                    </div>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="mt-5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-500"
                    >
                        <AlertCircle size={14} className="mt-px shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <div className="mt-6 space-y-2.5">
                    <Link
                        to="/login"
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110"
                    >
                        <LogIn size={14} aria-hidden="true" />
                        Log In
                    </Link>
                    <Link
                        to="/signup"
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]"
                    >
                        <UserPlus size={14} aria-hidden="true" />
                        Create Account
                    </Link>
                    <button
                        type="button"
                        onClick={onGuest}
                        disabled={guestBusy}
                        className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <Coins size={14} aria-hidden="true" />
                        {guestBusy ? 'Starting guest session…' : 'Continue as Guest (1,000 coins)'}
                    </button>
                </div>

                <div className="mt-5 border-t border-[var(--border-subtle)] pt-4 text-center">
                    <Link
                        to="/"
                        className="text-[13px] font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
                    >
                        Browse markets without an account
                    </Link>
                </div>
            </div>
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* ProfilePage                                                                */
/* -------------------------------------------------------------------------- */

export default function ProfilePage() {
    const { userId } = useParams();
    const navigate = useNavigate();
    const { user: currentUser, loginAsGuest, logout, updateProfile } = useAuth();
    const { coins, transactions } = useWallet();
    const { positions, summary } = usePositions();
    const { bingos } = useBingo();
    const { isDark, toggleTheme } = useTheme();
    const { toast } = useToast();

    const isOwnProfile = !userId || userId === currentUser?.id;

    const [profileUser, setProfileUser] = useState(null);
    const [loadingProfile, setLoadingProfile] = useState(false);
    const [profileError, setProfileError] = useState('');

    const [tab, setTab] = useState('markets');
    const [editingUsername, setEditingUsername] = useState(false);
    const [usernameInput, setUsernameInput] = useState('');
    const [usernameError, setUsernameError] = useState('');
    const [savingUsername, setSavingUsername] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const [guestBusy, setGuestBusy] = useState(false);
    const [guestError, setGuestError] = useState('');

    /* -------------------------- Load public profile ------------------------- */
    useEffect(() => {
        if (!userId || userId === currentUser?.id) {
            setProfileUser(null);
            setProfileError('');
            setLoadingProfile(false);
            return undefined;
        }
        let cancelled = false;
        setLoadingProfile(true);
        setProfileError('');
        usersAPI
            .getById(userId)
            .then((fetched) => {
                if (!cancelled) setProfileUser(fetched);
            })
            .catch((err) => {
                if (!cancelled) {
                    setProfileUser(null);
                    setProfileError(err?.message || 'User not found');
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingProfile(false);
            });
        return () => {
            cancelled = true;
        };
    }, [userId, currentUser?.id]);

    // Reset inline edit state when switching profiles
    useEffect(() => {
        setEditingUsername(false);
        setUsernameInput('');
        setUsernameError('');
        setTab('markets');
    }, [userId]);

    const user = isOwnProfile ? currentUser : profileUser;

    const createdMarkets = useMemo(() => {
        if (!user?.id) return [];
        return bingos
            .filter((b) => b.creatorId === user.id)
            .slice()
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    }, [bingos, user?.id]);

    const activePositions = useMemo(() => {
        if (!isOwnProfile) return [];
        return positions.filter((p) => p.status === 'open' && Number(p.netShares) > 0);
    }, [isOwnProfile, positions]);

    const ledger = useMemo(() => {
        if (!isOwnProfile || !Array.isArray(transactions)) return [];
        return transactions.slice(0, 40);
    }, [isOwnProfile, transactions]);

    const handleGuest = useCallback(async () => {
        if (guestBusy) return;
        setGuestBusy(true);
        setGuestError('');
        try {
            await loginAsGuest();
            navigate('/');
        } catch (err) {
            setGuestError(err?.message || 'Guest mode is unavailable right now.');
        } finally {
            setGuestBusy(false);
        }
    }, [guestBusy, loginAsGuest, navigate]);

    const handleSignOut = async () => {
        if (signingOut) return;
        setSigningOut(true);
        try {
            await logout();
            toast.info('Signed out. See you soon.');
            navigate('/');
        } catch (err) {
            toast.error(err?.message || 'Could not sign out.');
        } finally {
            setSigningOut(false);
        }
    };

    const startEditUsername = () => {
        setUsernameInput(user?.username || '');
        setUsernameError('');
        setEditingUsername(true);
    };

    const cancelEditUsername = () => {
        setEditingUsername(false);
        setUsernameError('');
    };

    const handleSaveUsername = async (event) => {
        event.preventDefault();
        if (savingUsername) return;
        const trimmed = usernameInput.trim();
        if (trimmed.length < 3) {
            setUsernameError('Username must be at least 3 characters.');
            return;
        }
        if (trimmed === (user?.username || '')) {
            setEditingUsername(false);
            return;
        }
        setSavingUsername(true);
        setUsernameError('');
        try {
            await updateProfile({ username: trimmed });
            toast.success('Your username has been updated.', 'Profile saved');
            setEditingUsername(false);
        } catch (err) {
            const msg = err?.message || 'Could not update username.';
            setUsernameError(msg);
            toast.error(msg, 'Update failed');
        } finally {
            setSavingUsername(false);
        }
    };

    /* ---------------------------- Signed-out gate --------------------------- */
    if (isOwnProfile && !currentUser) {
        return <SignedOutCard onGuest={handleGuest} guestBusy={guestBusy} error={guestError} />;
    }

    /* ------------------------------ Loading state --------------------------- */
    if (!isOwnProfile && loadingProfile && !profileUser) {
        return (
            <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-16 text-sm text-[var(--text-secondary)]">
                <Loader2 size={16} className="mr-2 animate-spin" aria-hidden="true" />
                Loading profile…
            </div>
        );
    }

    /* ----------------------------- Not found state -------------------------- */
    if (!user) {
        return (
            <div className="mx-auto w-full max-w-md py-6">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center">
                    <h1 className="text-lg font-semibold text-[var(--text-primary)]">Trader not found</h1>
                    <p className="mt-1.5 text-[13px] text-[var(--text-secondary)]">
                        {profileError || 'This profile does not exist or is no longer available.'}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                        <Link
                            to="/leaderboard"
                            className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
                        >
                            View Leaderboard
                        </Link>
                        <Link
                            to="/"
                            className="inline-flex h-9 items-center justify-center rounded-lg bg-[var(--text-primary)] px-3.5 text-[13px] font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                        >
                            Explore Markets
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    /* ------------------------------- Derived data --------------------------- */
    const isGuest = Boolean(user.isGuest);
    const memberSince = fmtDate(user.createdAt);

    const cashBalance = isOwnProfile ? Number(coins) || 0 : Number(user.coins) || 0;
    const openValue = isOwnProfile ? Number(summary.openValue) || 0 : null;
    const unrealizedPnl = isOwnProfile ? Number(summary.unrealizedPnl) || 0 : null;
    const winRate = isOwnProfile ? Number(summary.winRate) || 0 : null;

    const tabs = [
        { id: 'markets', label: 'Created Markets', count: createdMarkets.length },
        { id: 'positions', label: 'Active Positions', count: activePositions.length },
        { id: 'ledger', label: 'Account Ledger', count: ledger.length },
    ];

    return (
        <div className="space-y-5">
            {/* ------------------------------ Trader header ------------------------- */}
            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3.5">
                        <span
                            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--accent-soft)] text-[17px] font-semibold tracking-tight text-[var(--accent)]"
                            aria-hidden="true"
                        >
                            {getInitials(user.username)}
                        </span>

                        <div className="min-w-0 flex-1">
                            {editingUsername ? (
                                <form onSubmit={handleSaveUsername} className="space-y-2">
                                    <label
                                        htmlFor="profile-username"
                                        className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                                    >
                                        Username
                                    </label>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <input
                                            id="profile-username"
                                            type="text"
                                            value={usernameInput}
                                            onChange={(e) => {
                                                setUsernameInput(e.target.value);
                                                setUsernameError('');
                                            }}
                                            disabled={savingUsername}
                                            autoComplete="username"
                                            maxLength={32}
                                            className="h-9 w-full max-w-[220px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-sm font-semibold text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--accent)] disabled:opacity-60"
                                        />
                                        <button
                                            type="submit"
                                            disabled={savingUsername}
                                            className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-white transition-[filter] hover:brightness-110 disabled:opacity-50"
                                        >
                                            {savingUsername ? (
                                                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                            ) : (
                                                <Check size={13} aria-hidden="true" />
                                            )}
                                            Save
                                        </button>
                                        <button
                                            type="button"
                                            onClick={cancelEditUsername}
                                            disabled={savingUsername}
                                            aria-label="Cancel username edit"
                                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                                        >
                                            <X size={14} aria-hidden="true" />
                                        </button>
                                    </div>
                                    {usernameError && (
                                        <p role="alert" className="text-xs text-rose-500">
                                            {usernameError}
                                        </p>
                                    )}
                                </form>
                            ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                    <h1 className="truncate text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                                        {user.username}
                                    </h1>
                                    <span
                                        className={`inline-flex h-5 items-center rounded border px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide ${
                                            isGuest
                                                ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                                                : 'border-[var(--border-subtle)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                        }`}
                                    >
                                        {isGuest ? 'Guest' : 'Account'}
                                    </span>
                                    {isOwnProfile && (
                                        <button
                                            type="button"
                                            onClick={startEditUsername}
                                            title="Edit username"
                                            aria-label="Edit username"
                                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                                        >
                                            <Pencil size={13} aria-hidden="true" />
                                        </button>
                                    )}
                                </div>
                            )}

                            <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                                {memberSince
                                    ? `Member since ${memberSince}`
                                    : isOwnProfile
                                        ? 'PolyBingo trader'
                                        : 'Trader profile'}
                                {isOwnProfile && (
                                    <span className="ml-2 font-mono text-[11px] text-[var(--text-muted)]">
                                        ID {String(user.id || '').slice(0, 8)}
                                    </span>
                                )}
                            </p>
                        </div>
                    </div>

                    {isOwnProfile && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    if (typeof toggleTheme === 'function') toggleTheme();
                                }}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                            >
                                {isDark ? (
                                    <Sun size={14} aria-hidden="true" />
                                ) : (
                                    <Moon size={14} aria-hidden="true" />
                                )}
                                {isDark ? 'Light mode' : 'Dark mode'}
                            </button>
                            <button
                                type="button"
                                onClick={handleSignOut}
                                disabled={signingOut}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 text-[13px] font-semibold text-rose-500 transition-colors hover:bg-rose-500/15 disabled:opacity-50"
                            >
                                <LogOut size={14} aria-hidden="true" />
                                {signingOut ? 'Signing out…' : 'Sign Out'}
                            </button>
                        </div>
                    )}
                </div>
            </section>

            {/* --------------------------------- KPIs ------------------------------- */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile
                    label="Cash Balance"
                    value={`${fmtNum(cashBalance)} coins`}
                    subtext={isOwnProfile ? 'Ready to trade' : 'Trader wallet'}
                    icon={Coins}
                    accent="amber"
                />
                <StatTile
                    label="Open Value"
                    value={openValue === null ? '—' : `${fmtNum(openValue)} coins`}
                    subtext={
                        isOwnProfile
                            ? `${activePositions.length} active position${activePositions.length === 1 ? '' : 's'}`
                            : 'Private to trader'
                    }
                    icon={Briefcase}
                    accent="sky"
                />
                <StatTile
                    label="Unrealized PnL"
                    value={
                        unrealizedPnl === null ? (
                            '—'
                        ) : (
                            <span className={pnlTone(unrealizedPnl)}>
                                {fmtSigned(unrealizedPnl)} coins
                            </span>
                        )
                    }
                    subtext={isOwnProfile ? 'Mark-to-market' : 'Private to trader'}
                    icon={Wallet}
                    accent={
                        unrealizedPnl === null || unrealizedPnl >= 0 ? 'emerald' : 'rose'
                    }
                />
                <StatTile
                    label="Win Rate"
                    value={winRate === null ? '—' : `${fmtNum(winRate, 1)}%`}
                    subtext={isOwnProfile ? 'Settled positions' : 'Private to trader'}
                    icon={Check}
                    accent="emerald"
                />
            </div>

            {/* --------------------------------- Tabs ------------------------------- */}
            <div
                className="flex items-center gap-5 overflow-x-auto border-b border-[var(--border-subtle)]"
                role="tablist"
                aria-label="Profile sections"
            >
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

            {/* ----------------------------- Tab: Created Markets ------------------- */}
            {tab === 'markets' &&
                (createdMarkets.length === 0 ? (
                    <EmptyState
                        icon={Briefcase}
                        title="No markets created"
                        description={
                            isOwnProfile
                                ? 'Build a 3×3 prediction market board and it will appear here.'
                                : 'This trader has not created any markets yet.'
                        }
                        actionLabel={isOwnProfile ? 'Create Market' : undefined}
                        actionTo={isOwnProfile ? '/create' : undefined}
                    />
                ) : (
                    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <ul className="divide-y divide-[var(--border-subtle)]">
                            {createdMarkets.map((market) => {
                                const resolved = isResolvedStatus(market.status);
                                return (
                                    <li
                                        key={market.id}
                                        className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-[var(--bg-card-hover)] sm:flex-row sm:items-center sm:justify-between"
                                    >
                                        <div className="min-w-0">
                                            <Link
                                                to={`/market/${market.id}`}
                                                className="block truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline"
                                                title={market.title}
                                            >
                                                {market.title}
                                            </Link>
                                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                                                <StatusBadge status={market.status} />
                                                <span className="capitalize">{market.category}</span>
                                                <span aria-hidden="true">·</span>
                                                <span className="tabular-nums">
                                                    {fmtNum(market.traderCount)} traders
                                                </span>
                                                {market.createdAt && (
                                                    <>
                                                        <span aria-hidden="true">·</span>
                                                        <span>{fmtDate(market.createdAt)}</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5">
                                            <Link
                                                to={`/market/${market.id}`}
                                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
                                            >
                                                Open
                                                <ChevronRight size={12} aria-hidden="true" />
                                            </Link>
                                            {!resolved && isOwnProfile && (
                                                <Link
                                                    to={`/market/${market.id}`}
                                                    className="inline-flex h-7 items-center rounded-md bg-[var(--text-primary)] px-2.5 text-xs font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                                                    title="Open market to resolve squares"
                                                >
                                                    Resolve
                                                </Link>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}

            {/* ----------------------------- Tab: Active Positions ------------------ */}
            {tab === 'positions' &&
                (activePositions.length === 0 ? (
                    <EmptyState
                        icon={Briefcase}
                        title="No active positions"
                        description={
                            isOwnProfile
                                ? 'Buy YES or NO shares on any open market to start building your portfolio.'
                                : 'Positions are only visible on your own profile.'
                        }
                        actionLabel="Explore Markets"
                        actionTo="/"
                    />
                ) : (
                    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <ul className="divide-y divide-[var(--border-subtle)]">
                            {activePositions.map((pos) => {
                                const pnl = Number(pos.unrealizedPnl) || 0;
                                return (
                                    <li
                                        key={pos.positionId || `${pos.marketId}-${pos.direction}`}
                                        className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-[var(--bg-card-hover)] sm:flex-row sm:items-center sm:justify-between"
                                    >
                                        <div className="min-w-0">
                                            <Link
                                                to={`/market/${pos.bingoId}`}
                                                className="block truncate text-[13px] font-semibold text-[var(--text-primary)] hover:underline"
                                                title={pos.bingoTitle || 'Market'}
                                            >
                                                {pos.bingoTitle || pos.marketLabel || 'Market'}
                                            </Link>
                                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                                                <DirectionPill direction={pos.direction} />
                                                <span className="truncate">
                                                    {pos.squareDescription || pos.marketLabel || 'Contract'}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-4 text-right text-xs">
                                            <div>
                                                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                                    Shares
                                                </p>
                                                <p className="mt-0.5 font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtNum(pos.netShares, 2)}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                                    Value
                                                </p>
                                                <p className="mt-0.5 font-semibold text-[var(--text-primary)] tabular-nums">
                                                    {fmtNum(pos.currentValue)}
                                                </p>
                                            </div>
                                            <div className="min-w-[56px]">
                                                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                                    PnL
                                                </p>
                                                <p
                                                    className={`mt-0.5 font-semibold tabular-nums ${pnlTone(pnl)}`}
                                                >
                                                    {fmtSigned(pnl)}
                                                </p>
                                            </div>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}

            {/* ----------------------------- Tab: Account Ledger -------------------- */}
            {tab === 'ledger' &&
                (!isOwnProfile ? (
                    <EmptyState
                        icon={Coins}
                        title="Ledger is private"
                        description="Account transactions are only visible to the account owner."
                    />
                ) : ledger.length === 0 ? (
                    <EmptyState
                        icon={Coins}
                        title="No account activity yet"
                        description="Deposits, trades, and rewards will appear in your ledger."
                        actionLabel="Explore Markets"
                        actionTo="/"
                    />
                ) : (
                    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <div className="hidden grid-cols-[1fr_auto_auto] gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)] sm:grid">
                            <span>Description</span>
                            <span className="text-right">Date</span>
                            <span className="w-24 text-right">Amount</span>
                        </div>
                        <ul className="divide-y divide-[var(--border-subtle)]">
                            {ledger.map((tx) => {
                                const isSpend = tx.type === 'spend' || Number(tx.amount) < 0;
                                const amount = Math.abs(Number(tx.amount) || 0);
                                return (
                                    <li
                                        key={tx.id}
                                        className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-card-hover)] sm:grid sm:grid-cols-[1fr_auto_auto]"
                                    >
                                        <div className="min-w-0">
                                            <p className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                                {tx.description || (isSpend ? 'Spend' : 'Credit')}
                                            </p>
                                            <p className="mt-0.5 text-[11px] text-[var(--text-muted)] sm:hidden">
                                                {fmtDateTime(tx.timestamp)}
                                            </p>
                                        </div>
                                        <span className="hidden whitespace-nowrap text-xs text-[var(--text-muted)] tabular-nums sm:block">
                                            {fmtDateTime(tx.timestamp)}
                                        </span>
                                        <span
                                            className={`w-24 shrink-0 text-right text-[13px] font-semibold tabular-nums ${
                                                isSpend ? 'text-rose-500' : 'text-emerald-500'
                                            }`}
                                        >
                                            {isSpend ? '-' : '+'}
                                            {fmtNum(amount)}
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                ))}
        </div>
    );
}
