import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
    TrendingUp,
    Radio,
    PlusCircle,
    Briefcase,
    Trophy,
    User,
    Search,
    Coins,
    Sun,
    Moon,
    LogIn,
    LogOut,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { useWallet } from '../../context/WalletContext';
import { usePositions } from '../../context/PositionsContext';
import ToastContainer from '../ui/ToastContainer';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const TOPUP_AMOUNT = 500;

/**
 * Defensive toast dispatcher — works whether `toast` is exposed as
 * `toast(type, message)`, `toast(message, type)` or `toast.{success,error,...}`.
 */
function emitToast(toast, type, message) {
    if (!toast) return;
    try {
        if (typeof toast[type] === 'function') {
            toast[type](message);
            return;
        }
        if (typeof toast === 'function') {
            toast(message, type);
            return;
        }
        if (typeof toast.addToast === 'function') {
            toast.addToast({ type, message });
        }
    } catch {
        // Toasting is best-effort and must never break navigation.
    }
}

function getInitials(name = '') {
    const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatCoins(value) {
    const n = Number(value);
    return (Number.isFinite(n) ? n : 0).toLocaleString('en-US');
}

/* -------------------------------------------------------------------------- */
/* Brand                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Crisp geometric 3×3 grid mark: flat brand blue with a single emerald
 * highlight cell (center). Pure SVG, no gradients or glows.
 */
function BrandMark({ className = 'h-[26px] w-[26px]' }) {
    return (
        <svg
            viewBox="0 0 28 28"
            className={`shrink-0 ${className}`}
            aria-hidden="true"
            focusable="false"
        >
            {Array.from({ length: 9 }).map((_, index) => {
                const col = index % 3;
                const row = Math.floor(index / 3);
                return (
                    <rect
                        key={index}
                        x={col * 10}
                        y={row * 10}
                        width="8"
                        height="8"
                        rx="1.5"
                        fill={index === 4 ? '#00C278' : '#2E5CFF'}
                    />
                );
            })}
        </svg>
    );
}

/**
 * `wordmarkClassName` lets the tablet top bar collapse to the glyph alone
 * (768–1023px) while the mobile bar and full desktop bar show the wordmark.
 */
function Brand({ wordmarkClassName = '' }) {
    return (
        <Link
            to="/"
            className="flex shrink-0 items-center gap-2 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            aria-label="PolyBingo home"
        >
            <BrandMark />
            <span
                className={`whitespace-nowrap text-[16.5px] font-semibold leading-none tracking-[-0.02em] text-[var(--text-primary)] ${wordmarkClassName}`}
            >
                PolyBingo
            </span>
        </Link>
    );
}

/* -------------------------------------------------------------------------- */
/* Navigation model                                                           */
/* -------------------------------------------------------------------------- */

const DESKTOP_NAV = [
    { to: '/', label: 'Markets', end: true },
    { to: '/rooms', label: 'Live Rooms' },
    { to: '/portfolio', label: 'Portfolio' },
    { to: '/leaderboard', label: 'Leaderboard' },
    { to: '/create', label: 'Create' },
];

// Mobile bottom bar: exactly 5 tabs — zero wrapping, zero overflow.
const MOBILE_NAV = [
    { to: '/', label: 'Markets', icon: TrendingUp, end: true },
    { to: '/rooms', label: 'Rooms', icon: Radio },
    { to: '/create', label: 'Create', icon: PlusCircle },
    { to: '/portfolio', label: 'Portfolio', icon: Briefcase, badge: 'positions' },
    { to: '/profile', label: 'Profile', icon: User },
];

/* -------------------------------------------------------------------------- */
/* Small shared pieces                                                        */
/* -------------------------------------------------------------------------- */

function CountBadge({ count, className = '' }) {
    if (!count || count <= 0) return null;
    return (
        <span
            className={`inline-flex items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold leading-none text-white tabular-nums ${className}`}
        >
            {count > 99 ? '99+' : count}
        </span>
    );
}

function ThemeToggle({ isDark, toggleTheme, compact = false }) {
    return (
        <button
            type="button"
            onClick={() => (typeof toggleTheme === 'function' ? toggleTheme() : null)}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className={`inline-flex shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                compact ? 'h-8 w-8' : 'h-[34px] w-[34px]'
            }`}
        >
            {isDark ? (
                <Sun size={compact ? 16 : 17} strokeWidth={1.9} aria-hidden="true" />
            ) : (
                <Moon size={compact ? 16 : 17} strokeWidth={1.9} aria-hidden="true" />
            )}
        </button>
    );
}

function PositionsButton({ count, onClick, compact = false, className = '' }) {
    return (
        <button
            type="button"
            onClick={onClick}
            title="Open positions"
            aria-label={`Open positions${count > 0 ? ` (${count} active)` : ''}`}
            className={`relative inline-flex shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${
                compact ? 'h-8 w-8' : 'h-[34px] w-[34px]'
            } ${className}`}
        >
            <Briefcase size={compact ? 16 : 17} strokeWidth={1.9} aria-hidden="true" />
            {count > 0 && (
                <CountBadge
                    count={count}
                    className="absolute -right-0.5 -top-0.5 h-4 min-w-[16px] px-1 ring-2 ring-[var(--bg-surface)]"
                />
            )}
        </button>
    );
}

function TopupButton({ onTopup, busy }) {
    return (
        <button
            type="button"
            onClick={onTopup}
            disabled={busy}
            title={`Claim +${TOPUP_AMOUNT} coins`}
            aria-label={`Claim ${TOPUP_AMOUNT} free coins`}
            className="inline-flex h-6 shrink-0 items-center justify-center rounded-md bg-[var(--yes-soft)] px-1.5 text-[11px] font-semibold text-[var(--yes)] tabular-nums transition-[filter] hover:brightness-110 disabled:opacity-50 lg:px-2"
        >
            +{TOPUP_AMOUNT}
        </button>
    );
}

/**
 * Polymarket-signature dual financial metric block:
 *   Portfolio (emerald, open positions value + cash) | Cash (coins) [+500]
 * Labels collapse below xl so the bar stays on a single line on tablets.
 */
function FinancialMetrics({ portfolioValue, coins, onTopup, topupBusy, onOpenPositions }) {
    return (
        <div className="hidden h-9 shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] md:inline-flex">
            <button
                type="button"
                onClick={onOpenPositions}
                title="Open portfolio & positions"
                className="flex h-full items-center gap-1.5 rounded-l-lg px-1.5 transition-colors hover:bg-[var(--bg-card-hover)] lg:gap-3 lg:px-2.5"
            >
                <span className="flex flex-col items-start leading-none">
                    <span className="hidden text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)] lg:block">
                        Portfolio
                    </span>
                    <span className="whitespace-nowrap text-[13px] font-semibold text-[var(--yes)] tabular-nums lg:mt-1">
                        {formatCoins(portfolioValue)}
                    </span>
                </span>
                <span className="h-5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
                <span className="flex flex-col items-start leading-none">
                    <span className="hidden text-[10px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)] lg:block">
                        Cash
                    </span>
                    <span className="whitespace-nowrap text-[13px] font-semibold text-[var(--text-primary)] tabular-nums lg:mt-1">
                        {formatCoins(coins)}
                    </span>
                </span>
            </button>
            <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)] lg:mx-1" aria-hidden="true" />
            <span className="pr-1 lg:pr-1.5">
                <TopupButton onTopup={onTopup} busy={topupBusy} />
            </span>
        </div>
    );
}

/** Compact cash pill used inside the mobile top bar. */
function MobileCashPill({ coins, onTopup, busy }) {
    return (
        <div className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <span className="inline-flex items-center gap-1 pl-2 pr-1.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                <Coins size={12} strokeWidth={2} className="text-[var(--gold)]" aria-hidden="true" />
                {formatCoins(coins)}
            </span>
            <span className="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />
            <button
                type="button"
                onClick={onTopup}
                disabled={busy}
                title={`Claim +${TOPUP_AMOUNT} coins`}
                aria-label={`Claim ${TOPUP_AMOUNT} free coins`}
                className="inline-flex h-full items-center rounded-r-lg px-2 text-[11px] font-semibold text-[var(--yes)] tabular-nums transition-colors hover:bg-[var(--yes-soft)] disabled:opacity-50"
            >
                +{TOPUP_AMOUNT}
            </button>
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* AppShell                                                                   */
/* -------------------------------------------------------------------------- */

export default function AppShell({
    children,
    onOpenPositions,
    searchQuery = '',
    onSearchChange,
    hideChrome = false,
}) {
    const navigate = useNavigate();
    const location = useLocation();
    const searchInputRef = useRef(null);

    const themeCtx = useTheme() || {};
    const { isDark, toggleTheme } = themeCtx;
    const toastCtx = useToast() || {};
    const { toast } = toastCtx;
    const auth = useAuth() || {};
    const { user, isAuthenticated, loginAsGuest, logout } = auth;
    const wallet = useWallet() || {};
    const { coins, topupCoins } = wallet;
    const positionsCtx = usePositions() || {};
    const { positions, activePositionsCount, summary } = positionsCtx;

    const [query, setQuery] = useState(searchQuery || '');
    const [topupBusy, setTopupBusy] = useState(false);
    const [authBusy, setAuthBusy] = useState(false);

    // Keep the input in sync when the parent controls searchQuery (e.g. /?q=...).
    useEffect(() => {
        setQuery(searchQuery || '');
    }, [searchQuery]);

    // Reflect `?q=` into the search box when navigating to a search URL.
    useEffect(() => {
        const params = new URLSearchParams(location.search || '');
        const q = params.get('q');
        if (q !== null) setQuery(q);
    }, [location.search]);

    // `/` focuses the market search input (Polymarket / Kalshi shortcut).
    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
            const target = event.target;
            const tag = target?.tagName ? String(target.tagName).toLowerCase() : '';
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
            if (!searchInputRef.current) return;
            event.preventDefault();
            searchInputRef.current.focus();
            searchInputRef.current.select?.();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    const derivedCount = Array.isArray(positions)
        ? positions.filter((p) => {
            const status = String(p?.status || '').toLowerCase();
            const settled = p?.settled === true || p?.settled === 1 || Boolean(p?.settled_at);
            const resolved = p?.resolved === true || p?.resolved === 1 || Boolean(p?.resolved_at);
            return !settled && !resolved && status !== 'settled' && status !== 'closed' && status !== 'resolved';
        }).length
        : 0;
    const positionsCount =
        Number.isFinite(Number(activePositionsCount)) && activePositionsCount !== null && activePositionsCount !== undefined
            ? Number(activePositionsCount)
            : derivedCount;

    const authenticated = Boolean(isAuthenticated || user);
    const username =
        user?.username ||
        user?.displayName ||
        user?.display_name ||
        user?.name ||
        (user?.email ? String(user.email).split('@')[0] : '') ||
        'Player';

    const coinBalance = Number.isFinite(Number(coins)) ? Number(coins) : 0;
    const openValue = Number(summary?.openValue) || 0;
    const portfolioValue = openValue + coinBalance;

    const handleSearchChange = (value) => {
        setQuery(value);
        if (typeof onSearchChange === 'function') onSearchChange(value);
    };

    const handleSearchSubmit = (event) => {
        event.preventDefault();
        const trimmed = query.trim();
        navigate(trimmed ? `/?q=${encodeURIComponent(trimmed)}` : '/');
        if (typeof onSearchChange === 'function') onSearchChange(trimmed);
        searchInputRef.current?.blur();
    };

    const handleTopup = useCallback(async () => {
        if (topupBusy) return;
        setTopupBusy(true);
        try {
            const result = typeof topupCoins === 'function' ? await topupCoins(TOPUP_AMOUNT) : null;
            if (result && result.success === false) {
                emitToast(toast, 'error', result.error || result.message || 'Could not add coins right now.');
            } else {
                emitToast(toast, 'success', `+${TOPUP_AMOUNT} coins added to your wallet`);
            }
        } catch (error) {
            emitToast(toast, 'error', error?.message || 'Could not add coins right now.');
        } finally {
            setTopupBusy(false);
        }
    }, [topupBusy, topupCoins, toast]);

    const handleGuest = async () => {
        if (authBusy || typeof loginAsGuest !== 'function') return;
        setAuthBusy(true);
        try {
            const result = await loginAsGuest();
            if (result && result.success === false) {
                emitToast(toast, 'error', result.error || result.message || 'Guest mode is unavailable right now.');
            } else {
                emitToast(toast, 'info', 'Playing as guest — your progress is stored on this device.');
                navigate('/');
            }
        } catch (error) {
            emitToast(toast, 'error', error?.message || 'Guest mode is unavailable right now.');
        } finally {
            setAuthBusy(false);
        }
    };

    const handleLogout = async () => {
        if (authBusy) return;
        setAuthBusy(true);
        try {
            if (typeof logout === 'function') await logout();
            emitToast(toast, 'info', 'Signed out. See you soon.');
            navigate('/welcome');
        } catch (error) {
            emitToast(toast, 'error', error?.message || 'Could not sign out.');
        } finally {
            setAuthBusy(false);
        }
    };

    /* ---------------------------------------------------------------------- */
    /* Chrome-less canvas (auth / welcome pages)                              */
    /* ---------------------------------------------------------------------- */
    if (hideChrome) {
        return (
            <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
                <main className="min-w-0 flex-1">
                    <div className="mx-auto w-full max-w-[1380px] px-4 py-5 sm:px-6">{children}</div>
                </main>
                <ToastContainer />
            </div>
        );
    }

    /* ---------------------------------------------------------------------- */
    /* Full AppShell — full-width top nav + mobile bottom tabs                */
    /* ---------------------------------------------------------------------- */
    return (
        <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
            {/* ===================== DESKTOP / TABLET TOP BAR ===================== */}
            <header className="sticky top-0 z-30 hidden h-[60px] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] md:block">
                <div className="mx-auto flex h-full max-w-[1380px] items-center justify-between gap-2 px-4 sm:px-6 lg:gap-4">
                    {/* Left cluster: brand + search + flat nav links */}
                    <div className="flex h-full min-w-0 items-center gap-3 lg:gap-5">
                        <Brand wordmarkClassName="hidden lg:inline" />

                        <form
                            onSubmit={handleSearchSubmit}
                            role="search"
                            className="relative hidden w-64 min-w-0 shrink xl:block xl:w-80"
                        >
                            <Search
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                            />
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={query}
                                onChange={(event) => handleSearchChange(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Escape') {
                                        event.currentTarget.blur();
                                    }
                                }}
                                placeholder="Search markets..."
                                aria-label="Search markets"
                                autoComplete="off"
                                spellCheck="false"
                                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-9 pr-9 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none"
                            />
                            {!query && (
                                <kbd
                                    aria-hidden="true"
                                    className="pointer-events-none absolute right-2 top-1/2 inline-flex h-5 min-w-[20px] -translate-y-1/2 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 text-[10px] font-medium leading-none text-[var(--text-muted)]"
                                >
                                    /
                                </kbd>
                            )}
                        </form>

                        <nav aria-label="Primary" className="hidden h-full items-stretch md:flex">
                            {DESKTOP_NAV.map(({ to, label, end }) => (
                                <NavLink
                                    key={`${to}-${label}`}
                                    to={to}
                                    end={end}
                                    className={({ isActive }) =>
                                        `relative flex h-full items-center whitespace-nowrap px-2 text-[13px] font-medium transition-colors xl:px-2.5 2xl:px-3 2xl:text-[13.5px] ${
                                            isActive
                                                ? 'text-[var(--text-primary)]'
                                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        }`
                                    }
                                >
                                    {({ isActive }) => (
                                        <>
                                            {label}
                                            {isActive && (
                                                <span
                                                    aria-hidden="true"
                                                    className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-[var(--accent)]"
                                                />
                                            )}
                                        </>
                                    )}
                                </NavLink>
                            ))}
                        </nav>
                    </div>

                    {/* Right cluster: financial metrics + actions + profile */}
                    <div className="flex shrink-0 items-center gap-1.5">
                        <FinancialMetrics
                            portfolioValue={portfolioValue}
                            coins={coinBalance}
                            onTopup={handleTopup}
                            topupBusy={topupBusy}
                            onOpenPositions={onOpenPositions}
                        />

                        <PositionsButton
                            count={positionsCount}
                            onClick={onOpenPositions}
                            className="hidden lg:inline-flex"
                        />

                        <ThemeToggle isDark={isDark} toggleTheme={toggleTheme} />

                        {authenticated ? (
                            <div className="flex items-center gap-0.5">
                                <Link
                                    to="/profile"
                                    title={`${username} — view profile`}
                                    className="inline-flex h-[34px] items-center gap-1.5 rounded-lg px-0.5 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)] lg:px-1"
                                >
                                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold leading-none text-[var(--accent)]">
                                        {getInitials(username)}
                                    </span>
                                    <span className="hidden max-w-[104px] truncate text-[13px] font-medium 2xl:inline">
                                        {username}
                                    </span>
                                </Link>
                                <button
                                    type="button"
                                    onClick={handleLogout}
                                    disabled={authBusy}
                                    title="Sign out"
                                    aria-label="Sign out"
                                    className="inline-flex h-[34px] w-[28px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-50 lg:w-[30px]"
                                >
                                    <LogOut size={15} strokeWidth={1.9} aria-hidden="true" />
                                </button>
                            </div>
                        ) : (
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={handleGuest}
                                    disabled={authBusy}
                                    className="hidden h-8 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)] disabled:opacity-50 lg:inline-flex"
                                >
                                    Guest
                                </button>
                                <Link
                                    to="/login"
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110"
                                >
                                    <LogIn size={14} strokeWidth={2.25} aria-hidden="true" />
                                    <span>Log In</span>
                                </Link>
                            </div>
                        )}
                    </div>
                </div>
            </header>

            {/* ===================== MOBILE COMPACT TOP BAR ===================== */}
            <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 md:hidden">
                <Brand />
                <div className="flex items-center gap-1">
                    <MobileCashPill coins={coinBalance} onTopup={handleTopup} busy={topupBusy} />
                    <PositionsButton count={positionsCount} onClick={onOpenPositions} compact />
                    <ThemeToggle isDark={isDark} toggleTheme={toggleTheme} compact />
                    {!authenticated && (
                        <Link
                            to="/login"
                            aria-label="Log in"
                            title="Log in"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                            <LogIn size={16} strokeWidth={1.9} aria-hidden="true" />
                        </Link>
                    )}
                </div>
            </header>

            {/* ============================ PAGE CONTENT ============================ */}
            <main className="min-w-0 flex-1">
                <div className="mx-auto w-full max-w-[1380px] px-4 pb-20 pt-5 sm:px-6 md:pb-8">{children}</div>
            </main>

            {/* ========================= MOBILE BOTTOM TABS ========================= */}
            <nav
                aria-label="Mobile navigation"
                className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] md:hidden"
                style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
            >
                <ul className="mx-auto grid h-14 max-w-md grid-cols-5">
                    {MOBILE_NAV.map(({ to, label, icon: Icon, end, badge }) => (
                        <li key={`${to}-${label}`} className="min-w-0">
                            <NavLink
                                to={to}
                                end={end}
                                className={({ isActive }) =>
                                    `relative flex h-full min-w-0 flex-col items-center justify-center gap-1 px-1 transition-colors ${
                                        isActive
                                            ? 'text-[var(--text-primary)]'
                                            : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                                    }`
                                }
                            >
                                {({ isActive }) => (
                                    <>
                                        {isActive && (
                                            <span
                                                aria-hidden="true"
                                                className="absolute inset-x-5 top-0 h-[2px] rounded-b-full bg-[var(--accent)]"
                                            />
                                        )}
                                        <span className="relative inline-flex">
                                            <Icon
                                                size={19}
                                                strokeWidth={isActive ? 2.25 : 1.9}
                                                aria-hidden="true"
                                                className={isActive ? 'text-[var(--accent)]' : ''}
                                            />
                                            {badge === 'positions' && positionsCount > 0 && (
                                                <CountBadge
                                                    count={positionsCount}
                                                    className="absolute -right-2 -top-1.5 h-4 min-w-[16px] px-1 ring-2 ring-[var(--bg-surface)]"
                                                />
                                            )}
                                        </span>
                                        <span
                                            className={`block max-w-full truncate whitespace-nowrap text-[10px] leading-none ${
                                                isActive ? 'font-semibold' : 'font-medium'
                                            }`}
                                        >
                                            {label}
                                        </span>
                                    </>
                                )}
                            </NavLink>
                        </li>
                    ))}
                </ul>
            </nav>

            <ToastContainer />
        </div>
    );
}
