import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
    ArrowRight,
    Bitcoin,
    CalendarDays,
    ChevronDown,
    Clapperboard,
    CloudOff,
    Cpu,
    Radio,
    Search,
    SearchX,
    Trophy,
    Users,
} from 'lucide-react';

import { useBingo } from '../../context/BingoContext';
import { roomsAPI } from '../../api/client';
import GameModeBadge, { resolveGameMode } from '../../components/ui/GameModeBadge';
import SkeletonCard from '../../components/ui/SkeletonCard';
import EmptyState from '../../components/ui/EmptyState';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const CATEGORY_TABS = [
    { key: 'all', label: 'All' },
    { key: 'tech', label: 'Tech & AI' },
    { key: 'crypto', label: 'Crypto' },
    { key: 'sports', label: 'Sports' },
    { key: 'pop', label: 'Pop Culture' },
    { key: 'events', label: 'Events' },
];

const CATEGORY_META = {
    tech: { label: 'Tech & AI', Icon: Cpu, tint: '#2E5CFF' },
    crypto: { label: 'Crypto', Icon: Bitcoin, tint: '#D97706' },
    sports: { label: 'Sports', Icon: Trophy, tint: '#059669' },
    pop: { label: 'Pop Culture', Icon: Clapperboard, tint: '#DB2777' },
    events: { label: 'Events', Icon: CalendarDays, tint: '#0891B2' },
};

const CATEGORY_RULES = [
    { key: 'crypto', pattern: /(crypto|bitcoin|\bbtc\b|ethereum|\beth\b|defi|token|blockchain|stablecoin|solana|finance|macro)/i },
    { key: 'tech', pattern: /(tech|\bai\b|artificial intelligence|machine learning|software|science|openai|robot)/i },
    { key: 'sports', pattern: /(sport|football|soccer|\bnba\b|\bnfl\b|basketball|tennis|baseball|hockey|champions|matchday|knockout)/i },
    { key: 'pop', pattern: /(pop.?culture|entertainment|music|award|movie|film|\btv\b|television|celebrity|reality|concert)/i },
];

const STATUS_TABS = [
    { key: 'active', label: 'Active' },
    { key: 'resolved', label: 'Resolved' },
    { key: 'all', label: 'All' },
];

const SORT_OPTIONS = [
    { value: 'volume', label: 'Top Volume' },
    { value: 'ending', label: 'Ending Soon' },
    { value: 'newest', label: 'Newest' },
];

const MODE_TABS = [
    { key: 'all', label: 'All Modes' },
    { key: 'market_bingo', label: 'Market Bingo' },
    { key: 'first_to_line', label: 'First to Line' },
    { key: 'progressive', label: 'Progressive' },
    { key: 'crowd_shuffle', label: 'Crowd Shuffle' },
];

const MODE_RULES = {
    market_bingo: 'Every square, line, and the Full Board trade as separate Yes/No markets',
    first_to_line: 'First completed Row, Column, or Diagonal settles the round instantly',
    progressive: '1 Line +25% · 2 Lines +50% · Full Board +100% bonus on live milestones',
    crowd_shuffle: 'Crowd-submitted tiles shuffled per player · First Line 35% · Full Board 65%',
};

const SETTLED_STATUSES = new Set(['resolved', 'settled', 'ended', 'cancelled', 'closed', 'void']);

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function parseOutcome(value) {
    if (value === null || value === undefined) return null;
    if (value === 1 || value === true) return 'hit';
    if (value === 0 || value === false) return 'miss';
    const v = String(value).trim().toUpperCase();
    if (['1', 'YES', 'TRUE', 'HIT', 'Y'].includes(v)) return 'hit';
    if (['0', 'NO', 'FALSE', 'MISS', 'N'].includes(v)) return 'miss';
    return null;
}

function clampProbability(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0.5;
    return Math.min(1, Math.max(0, n));
}

function getSquareProbability(square) {
    const outcome = parseOutcome(square?.resolvedOutcome ?? square?.resolved_outcome);
    if (outcome === 'hit') return 1;
    if (outcome === 'miss') return 0;
    return clampProbability(square?.currentPrice ?? square?.current_price ?? square?.yesPrice);
}

function getDerivedProbability(market) {
    const outcome = parseOutcome(market?.resolvedOutcome ?? market?.resolved_outcome);
    if (outcome === 'hit') return 1;
    if (outcome === 'miss') return 0;
    return clampProbability(market?.currentPrice ?? market?.current_price ?? market?.yesPrice);
}

function getMarketState(bingo, now) {
    const status = String(bingo?.status || 'open').toLowerCase();
    if (SETTLED_STATUSES.has(status) || bingo?.resolvedAt) return 'settled';
    if (status === 'pending_result' || status === 'pending' || status === 'ending') return 'pending';
    const ends = bingo?.endsAt ? new Date(bingo.endsAt).getTime() : NaN;
    if (Number.isFinite(ends) && ends <= now) return 'pending';
    return 'live';
}

function formatTimeLeft(endsAt, now) {
    if (!endsAt) return null;
    const end = new Date(endsAt).getTime();
    if (!Number.isFinite(end)) return null;
    const diff = end - now;
    if (diff <= 0) return null;
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const minutes = Math.floor((diff % 3600000) / 60000);
    if (days > 0) return `${days}d left`;
    if (hours > 0) return `${hours}h left`;
    return `${Math.max(1, minutes)}m left`;
}

function formatVolume(value) {
    const n = Number(value) || 0;
    if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(Math.round(n));
}

function resolveCategoryKey(bingo) {
    const haystack = [
        bingo?.category,
        ...(Array.isArray(bingo?.tags) ? bingo.tags : []),
        bingo?.title,
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

    for (const rule of CATEGORY_RULES) {
        if (rule.pattern.test(haystack)) return rule.key;
    }
    return 'events';
}

/**
 * Pick the three featured outcomes shown on a market card:
 *   1. Leading square (highest probability, then volume)
 *   2. Best line market (R1, C1, D1, ...)
 *   3. Full Board (Blackout)
 * Falls back to the next-best squares when derived markets are absent.
 */
function buildPreviewRows(bingo) {
    const squares = Array.isArray(bingo?.squares) ? bingo.squares : [];
    const derived = Array.isArray(bingo?.derivedMarkets) ? bingo.derivedMarkets : [];
    const rows = [];

    const sortedSquares = [...squares].sort(
        (a, b) =>
            getSquareProbability(b) - getSquareProbability(a) ||
            (Number(b.volume) || 0) - (Number(a.volume) || 0)
    );

    const topSquare = sortedSquares[0];
    if (topSquare) {
        const label = topSquare.description || 'Top outcome';
        rows.push({
            key: `square-${topSquare.id ?? topSquare.position ?? 0}`,
            label,
            fullLabel: label,
            probability: getSquareProbability(topSquare),
        });
    }

    const lineMarkets = derived.filter((market) =>
        ['row', 'col', 'diag', 'two_lines'].includes(String(market?.marketType ?? market?.market_type ?? '').toLowerCase())
    );
    const bestLine = [...lineMarkets].sort((a, b) => getDerivedProbability(b) - getDerivedProbability(a))[0];
    if (bestLine) {
        const code = bestLine.code || 'LINE';
        rows.push({
            key: `line-${bestLine.id ?? code}`,
            label: `Best line · ${code}`,
            fullLabel: bestLine.label || `Best line ${code}`,
            probability: getDerivedProbability(bestLine),
        });
    }

    const fullBoard = derived.find((market) => {
        const type = String(market?.marketType ?? market?.market_type ?? '').toLowerCase();
        const label = String(market?.label || '').toLowerCase();
        return type === 'full_board' || label.includes('full board') || String(market?.code || '').toUpperCase() === 'FULL_BOARD';
    });
    if (fullBoard) {
        rows.push({
            key: `board-${fullBoard.id ?? 'full'}`,
            label: 'Full Board',
            fullLabel: fullBoard.label || 'Full Board (Blackout)',
            probability: getDerivedProbability(fullBoard),
        });
    }

    // Derived markets missing? Fill remaining slots with the next-best squares.
    for (let i = 1; i < sortedSquares.length && rows.length < 3; i += 1) {
        const square = sortedSquares[i];
        const label = square.description || `Square ${i + 1}`;
        rows.push({
            key: `square-${square.id ?? square.position ?? i}`,
            label,
            fullLabel: label,
            probability: getSquareProbability(square),
        });
    }

    return rows.slice(0, 3);
}

/* -------------------------------------------------------------------------- */
/* Card sub-components                                                        */
/* -------------------------------------------------------------------------- */

/** Compact 3×3 / 4×4 probability heat-grid. Flat tints, tabular numerals. */
function ProbabilityMatrix({ bingo }) {
    const gridSize = Math.max(2, Math.floor(Number(bingo?.gridSize) || 3));
    const total = gridSize * gridSize;
    const squares = Array.isArray(bingo?.squares) ? bingo.squares : [];
    const dense = gridSize >= 4;

    const byPosition = new Map();
    squares.forEach((square, index) => {
        const pos = Number.isInteger(square?.position) ? square.position : index;
        if (pos >= 0 && pos < total) byPosition.set(pos, square);
    });

    return (
        <div
            aria-hidden="true"
            className="grid w-[96px] shrink-0 gap-1"
            style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
        >
            {Array.from({ length: total }).map((_, pos) => {
                const square = byPosition.get(pos);
                const sizeClass = dense ? 'text-[9px]' : 'text-[10.5px]';

                if (!square) {
                    return (
                        <span
                            key={pos}
                            className={`flex aspect-square items-center justify-center rounded-[5px] bg-[var(--bg-elevated)] font-semibold text-[var(--text-muted)] tabular-nums ${sizeClass}`}
                        >
                            —
                        </span>
                    );
                }

                const outcome = parseOutcome(square.resolvedOutcome ?? square.resolved_outcome);
                const probability = getSquareProbability(square);
                const pct = Math.round(probability * 100);

                let style;
                if (outcome === 'hit') {
                    style = { backgroundColor: 'var(--yes-soft)', color: 'var(--yes)' };
                } else if (outcome === 'miss') {
                    style = { backgroundColor: 'var(--no-soft)', color: 'var(--no)' };
                } else {
                    style = {
                        backgroundColor: `color-mix(in srgb, var(--yes) ${Math.round(7 + probability * 22)}%, var(--bg-elevated))`,
                        color: 'var(--text-primary)',
                    };
                }

                return (
                    <span
                        key={pos}
                        style={style}
                        className={`flex aspect-square items-center justify-center rounded-[5px] font-semibold tabular-nums ${sizeClass} ${
                            outcome === 'miss' ? 'line-through decoration-[length:1px]' : ''
                        }`}
                    >
                        {pct}%
                    </span>
                );
            })}
        </div>
    );
}

function MarketCard({ bingo, now }) {
    const gridSize = Math.max(2, Math.floor(Number(bingo?.gridSize) || 3));
    const categoryKey = resolveCategoryKey(bingo);
    const meta = CATEGORY_META[categoryKey] || CATEGORY_META.events;
    const CategoryIcon = meta.Icon;

    const state = getMarketState(bingo, now);
    const countdown = state === 'live' ? formatTimeLeft(bingo.endsAt, now) : null;
    const rows = buildPreviewRows(bingo);

    return (
        <Link
            to={`/community/${bingo.id}`}
            className="group flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] transition-colors hover:border-[var(--border-strong)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
            {/* Header: category monogram + 2-line title + game mode badge */}
            <div className="flex items-start gap-3 px-3 pb-3 pt-3.5 sm:px-4 sm:pt-4">
                <span
                    aria-hidden="true"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                    style={{
                        backgroundColor: `color-mix(in srgb, ${meta.tint} 15%, transparent)`,
                        color: `color-mix(in srgb, ${meta.tint} 80%, var(--text-primary))`,
                    }}
                >
                    <CategoryIcon size={17} strokeWidth={2} />
                </span>

                <div className="min-w-0 flex-1">
                    <h3
                        title={bingo.title}
                        className="line-clamp-2 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-[var(--text-primary)]"
                    >
                        {bingo.title}
                    </h3>
                    <div className="mt-2 flex min-w-0 items-center gap-2">
                        <GameModeBadge mode={bingo.gameMode} size="xs" />
                        <span className="truncate text-[11.5px] text-[var(--text-muted)]">
                            by {bingo.creatorName || 'Unknown'}
                        </span>
                    </div>
                </div>
            </div>

            {/* Body: probability matrix + featured outcomes */}
            <div className="flex flex-1 items-start gap-2.5 px-3 pb-4 sm:px-4">
                <ProbabilityMatrix bingo={bingo} />

                <div className="min-w-0 flex-1">
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Top Outcomes
                    </p>

                    {rows.length === 0 ? (
                        <p className="text-[12px] text-[var(--text-muted)]">No live outcomes yet</p>
                    ) : (
                        <div className="flex flex-col gap-1.5">
                            {rows.map((row) => {
                                const yesCents = Math.round(row.probability * 100);
                                const noCents = 100 - yesCents;
                                return (
                                    <div
                                        key={row.key}
                                        title={row.fullLabel}
                                        className="flex items-center gap-1"
                                    >
                                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--text-primary)]">
                                            {row.label}
                                        </span>
                                        <span className="w-[30px] shrink-0 text-right text-[12.5px] font-semibold text-[var(--text-primary)] tabular-nums">
                                            {yesCents}%
                                        </span>
                                        <span
                                            className="inline-flex h-[19px] w-[46px] shrink-0 items-center justify-center rounded-[5px] text-[10px] font-semibold tabular-nums"
                                            style={{ backgroundColor: 'var(--yes-soft)', color: 'var(--yes)' }}
                                        >
                                            Yes {yesCents}¢
                                        </span>
                                        <span
                                            className="inline-flex h-[19px] w-[42px] shrink-0 items-center justify-center rounded-[5px] text-[10px] font-semibold tabular-nums"
                                            style={{ backgroundColor: 'var(--no-soft)', color: 'var(--no)' }}
                                        >
                                            No {noCents}¢
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Footer: volume · grid · live/settled · countdown */}
            <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-3 py-2.5 text-[11.5px] text-[var(--text-muted)] tabular-nums sm:px-4">
                <div className="flex min-w-0 items-center gap-2 whitespace-nowrap">
                    <span className="font-medium text-[var(--text-secondary)]">{formatVolume(bingo.totalVolume)} Vol.</span>
                    <span aria-hidden="true" className="text-[var(--border-strong)]">·</span>
                    <span>
                        {gridSize}×{gridSize}
                    </span>
                </div>

                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                    {state === 'live' && (
                        <span className="inline-flex items-center gap-1.5 font-medium text-[var(--yes)]">
                            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--yes)]" />
                            Live
                        </span>
                    )}
                    {state === 'pending' && (
                        <span className="inline-flex h-[19px] items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                            Pending
                        </span>
                    )}
                    {state === 'settled' && (
                        <span className="inline-flex h-[19px] items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                            Settled
                        </span>
                    )}
                    {countdown && (
                        <>
                            <span aria-hidden="true" className="text-[var(--border-strong)]">·</span>
                            <span>{countdown}</span>
                        </>
                    )}
                </div>
            </div>
        </Link>
    );
}

/* -------------------------------------------------------------------------- */
/* Live Rooms strip                                                           */
/* -------------------------------------------------------------------------- */

function LiveRoomsSection({ rooms }) {
    if (!rooms.length) {
        return (
            <Link
                to="/rooms"
                className="mt-8 flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
                <span className="flex min-w-0 items-center gap-2.5">
                    <Radio size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate">Host or join a live real-time Bingo room</span>
                </span>
                <ArrowRight size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
            </Link>
        );
    }

    return (
        <section aria-label="Live rooms" className="mt-8 border-t border-[var(--border-subtle)] pt-5">
            <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--yes)]" />
                    <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">Live Rooms</h2>
                    <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                        {rooms.length} open
                    </span>
                </div>
                <Link
                    to="/rooms"
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                >
                    View all
                    <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
                </Link>
            </div>

            <div className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-1">
                {rooms.slice(0, 8).map((room) => (
                    <Link
                        key={room.code}
                        to={`/room/${room.code}`}
                        className="group flex min-w-[236px] max-w-[260px] shrink-0 flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 transition-colors hover:border-[var(--border-strong)]"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                {room.name || `Room ${room.code}`}
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-[var(--yes)]">
                                {room.status === 'playing' ? 'Playing' : 'Waiting'}
                                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--yes)]" />
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)] tabular-nums">
                            <span className="inline-flex items-center gap-1">
                                <Users size={12} strokeWidth={2} aria-hidden="true" />
                                {Number(room.playerCount) || 0} players
                            </span>
                            <span className="truncate">
                                {Number(room.entryFee) > 0 ? `${room.entryFee} coin entry` : 'Free entry'}
                            </span>
                            <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-secondary)]">
                                {room.code}
                            </span>
                        </div>
                    </Link>
                ))}
            </div>
        </section>
    );
}

/* -------------------------------------------------------------------------- */
/* HomePage — Markets Explore                                                 */
/* -------------------------------------------------------------------------- */

export default function HomePage({ searchQuery = '', onSearchChange, onResetSearch } = {}) {
    const { bingos = [], loading, error, refreshBingos } = useBingo();
    const [searchParams, setSearchParams] = useSearchParams();
    const urlQuery = searchParams.get('q') || '';
    const propQuery = typeof searchQuery === 'string' ? searchQuery : '';
    const effectiveQuery = propQuery.trim() ? propQuery : urlQuery;

    const [category, setCategory] = useState('all');
    const [statusFilter, setStatusFilter] = useState('active');
    const [sortBy, setSortBy] = useState('volume');
    const [modeFilter, setModeFilter] = useState('all');
    const [now, setNow] = useState(() => Date.now());
    const [liveRooms, setLiveRooms] = useState([]);
    const [mobileQuery, setMobileQuery] = useState(effectiveQuery);

    // Keep the compact (mobile / tablet) search field in sync with ?q= and header state.
    useEffect(() => {
        setMobileQuery(effectiveQuery);
    }, [effectiveQuery]);

    const handleMobileSearchChange = useCallback(
        (value) => {
            setMobileQuery(value);
            if (typeof onSearchChange === 'function') onSearchChange(value);
            setSearchParams(
                (prev) => {
                    const next = new URLSearchParams(prev);
                    if (value.trim()) next.set('q', value);
                    else next.delete('q');
                    return next;
                },
                { replace: true }
            );
        },
        [onSearchChange, setSearchParams]
    );

    // Tick once every 30s so countdowns and expiry states stay fresh.
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    // Optional live rooms (best-effort; never blocks the market feed).
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const rooms = await roomsAPI.getAll();
                if (!cancelled) setLiveRooms(Array.isArray(rooms) ? rooms : []);
            } catch {
                if (!cancelled) setLiveRooms([]);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    const resetFilters = useCallback(() => {
        setCategory('all');
        setStatusFilter('active');
        setSortBy('volume');
        setModeFilter('all');
        if (urlQuery) setSearchParams({}, { replace: true });
        if (typeof onResetSearch === 'function') onResetSearch();
    }, [urlQuery, setSearchParams, onResetSearch]);

    const filteredBingos = useMemo(() => {
        const query = effectiveQuery.trim().toLowerCase();
        const tagQuery = query.startsWith('#') ? query.slice(1) : null;
        const list = [];

        (Array.isArray(bingos) ? bingos : []).forEach((bingo) => {
            if (!bingo) return;

            const state = getMarketState(bingo, now);
            if (statusFilter === 'active' && state === 'settled') return;
            if (statusFilter === 'resolved' && state !== 'settled') return;
            if (category !== 'all' && resolveCategoryKey(bingo) !== category) return;
            if (modeFilter !== 'all' && resolveGameMode(bingo.gameMode) !== modeFilter) return;

            if (query) {
                if (tagQuery !== null) {
                    const tags = (Array.isArray(bingo.tags) ? bingo.tags : []).map((tag) => String(tag).toLowerCase());
                    if (!tags.some((tag) => tag.includes(tagQuery))) return;
                } else {
                    const haystack = [
                        bingo.title,
                        bingo.description,
                        bingo.creatorName,
                        ...(Array.isArray(bingo.tags) ? bingo.tags : []),
                        ...(Array.isArray(bingo.squares) ? bingo.squares.map((square) => square?.description || '') : []),
                    ]
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase();
                    if (!haystack.includes(query)) return;
                }
            }

            list.push(bingo);
        });

        const endTime = (bingo) => {
            const t = bingo?.endsAt ? new Date(bingo.endsAt).getTime() : NaN;
            return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
        };
        const createdTime = (bingo) => {
            const t = bingo?.createdAt ? new Date(bingo.createdAt).getTime() : NaN;
            return Number.isFinite(t) ? t : 0;
        };
        const volumeOf = (bingo) => Number(bingo?.totalVolume) || 0;

        list.sort((a, b) => {
            if (sortBy === 'ending') {
                const aEnd = endTime(a);
                const bEnd = endTime(b);
                if (aEnd !== bEnd) return aEnd - bEnd;
                return volumeOf(b) - volumeOf(a);
            }
            if (sortBy === 'newest') {
                const diff = createdTime(b) - createdTime(a);
                if (diff !== 0) return diff;
                return volumeOf(b) - volumeOf(a);
            }
            return (
                volumeOf(b) - volumeOf(a) ||
                (Number(b.traderCount) || 0) - (Number(a.traderCount) || 0) ||
                createdTime(b) - createdTime(a)
            );
        });

        return list;
    }, [bingos, effectiveQuery, statusFilter, category, modeFilter, sortBy, now]);

    const hasAnyBingos = Array.isArray(bingos) && bingos.length > 0;
    const isInitialLoading = Boolean(loading) && !hasAnyBingos;
    const showLoadError = !isInitialLoading && Boolean(error) && !hasAnyBingos;
    const filtersDirty =
        category !== 'all' ||
        statusFilter !== 'active' ||
        modeFilter !== 'all' ||
        sortBy !== 'volume' ||
        Boolean(effectiveQuery.trim());

    const trimmedQuery = effectiveQuery.trim();

    return (
        <div className="pb-2">
            {/* ===================== POLYMARKET-STYLE FILTER STRIP ===================== */}
            <section aria-label="Market filters" className="border-b border-[var(--border-subtle)]">
                {/* Compact search for mobile & <1280px viewports (header search is xl+ only) */}
                <div className="relative mb-3 xl:hidden">
                    <Search
                        size={15}
                        strokeWidth={2}
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                    />
                    <input
                        type="text"
                        value={mobileQuery}
                        onChange={(event) => handleMobileSearchChange(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                                handleMobileSearchChange('');
                                event.currentTarget.blur();
                            }
                        }}
                        placeholder="Search markets..."
                        aria-label="Search markets"
                        autoComplete="off"
                        spellCheck="false"
                        className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-9 pr-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none"
                    />
                </div>

                {/* Row 1: categories + status + sort + live rooms */}
                <div className="flex flex-col gap-3 pb-3 lg:flex-row lg:items-center lg:justify-between">
                    <div
                        role="group"
                        aria-label="Market categories"
                        className="-mx-1 flex items-center gap-0.5 overflow-x-auto px-1"
                    >
                        {CATEGORY_TABS.map((tab) => {
                            const active = category === tab.key;
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => setCategory(tab.key)}
                                    aria-pressed={active}
                                    className={`relative flex h-9 shrink-0 items-center whitespace-nowrap px-2.5 text-[13.5px] font-medium transition-colors ${
                                        active
                                            ? 'text-[var(--text-primary)]'
                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                >
                                    {tab.label}
                                    {active && (
                                        <span
                                            aria-hidden="true"
                                            className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-[var(--accent)]"
                                        />
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <div
                            role="group"
                            aria-label="Market status"
                            className="inline-flex h-8 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
                        >
                            {STATUS_TABS.map((tab) => {
                                const active = statusFilter === tab.key;
                                return (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        onClick={() => setStatusFilter(tab.key)}
                                        aria-pressed={active}
                                        className={`inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] font-medium transition-colors ${
                                            active
                                                ? 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="relative">
                            <select
                                aria-label="Sort markets"
                                value={sortBy}
                                onChange={(event) => setSortBy(event.target.value)}
                                className="h-8 w-[132px] cursor-pointer appearance-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] pl-2.5 pr-7 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors focus:border-[var(--accent)] focus:outline-none"
                            >
                                {SORT_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                        {option.label}
                                    </option>
                                ))}
                            </select>
                            <ChevronDown
                                size={14}
                                strokeWidth={2}
                                aria-hidden="true"
                                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                            />
                        </div>

                        <Link
                            to="/rooms"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--yes)]" />
                            Live Rooms
                            <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
                        </Link>
                    </div>
                </div>

                {/* Row 2: game mode filter + inline rule summary */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-[var(--border-subtle)] py-3">
                    {MODE_TABS.map((tab) => {
                        const active = modeFilter === tab.key;
                        return (
                            <button
                                key={tab.key}
                                type="button"
                                onClick={() => setModeFilter(tab.key)}
                                aria-pressed={active}
                                className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md border px-2.5 text-[12px] transition-colors ${
                                    active
                                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-card)] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                {tab.label}
                            </button>
                        );
                    })}

                    {modeFilter !== 'all' && (
                        <span className="w-full text-[12px] leading-5 text-[var(--text-muted)] sm:w-auto sm:border-l sm:border-[var(--border-subtle)] sm:pl-2.5">
                            {MODE_RULES[modeFilter]}
                        </span>
                    )}
                </div>
            </section>

            {/* ============================ MARKET GRID ============================ */}
            <div className="mb-3 mt-4 flex items-center justify-between gap-3 text-[12px] text-[var(--text-muted)]">
                <span className="min-w-0 truncate tabular-nums">
                    {isInitialLoading
                        ? 'Loading markets…'
                        : `${filteredBingos.length} ${filteredBingos.length === 1 ? 'market' : 'markets'}${
                              trimmedQuery ? ` for “${trimmedQuery}”` : ''
                          }`}
                </span>
                {filtersDirty && !isInitialLoading && (
                    <button
                        type="button"
                        onClick={resetFilters}
                        className="shrink-0 font-medium text-[var(--accent)] hover:underline"
                    >
                        Reset filters
                    </button>
                )}
            </div>

            {isInitialLoading ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, index) => (
                        <SkeletonCard key={index} lines={3} />
                    ))}
                </div>
            ) : showLoadError ? (
                <EmptyState
                    icon={CloudOff}
                    title="Couldn't load markets"
                    description={error || 'The market feed is unavailable right now. Try again in a moment.'}
                    actionLabel="Try Again"
                    onAction={() => {
                        if (typeof refreshBingos === 'function') refreshBingos();
                    }}
                />
            ) : filteredBingos.length === 0 ? (
                <EmptyState
                    icon={SearchX}
                    title="No markets match these filters"
                    description="Try a different category, game mode, or search term — or reset the filters to see every market."
                    actionLabel="Reset Filters"
                    onAction={resetFilters}
                />
            ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {filteredBingos.map((bingo) => (
                        <MarketCard key={bingo.id} bingo={bingo} now={now} />
                    ))}
                </div>
            )}

            {/* ====================== LIVE ROOMS DISCOVERY STRIP ====================== */}
            {!isInitialLoading && !showLoadError && <LiveRoomsSection rooms={liveRooms} />}
        </div>
    );
}
