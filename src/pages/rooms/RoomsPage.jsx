import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
    AlertTriangle,
    ArrowRight,
    Clock,
    Coins,
    LayoutGrid,
    Plus,
    Radio,
    RefreshCw,
    Users,
} from 'lucide-react';

import { roomsAPI } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useGame } from '../../context/GameContext';
import { useToast } from '../../context/ToastContext';
import GameModeBadge, { GAME_MODE_META } from '../../components/ui/GameModeBadge';
import EmptyState from '../../components/ui/EmptyState';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const MODE_OVERVIEW = [
    {
        id: 'first_to_line',
        name: 'First to Line',
        tag: 'Sprint',
        split: '100% 1st Line',
        description: 'The first completed row, column or diagonal ends the round and takes the entire pot.',
    },
    {
        id: 'progressive',
        name: 'Progressive',
        tag: 'Three escalating stages',
        split: '25% / 30% / 45%',
        description: 'First Line unlocks 25%, any two lines unlock 30%, and the Full Board blackout pays 45%.',
    },
    {
        id: 'crowd_shuffle',
        name: 'Crowd Shuffle',
        tag: 'Built by the room',
        split: '35% / 65%',
        description: 'Players submit squares to a shared pool, the server shuffles every board, and First Line / Full Board both pay.',
    },
    {
        id: 'market_bingo',
        name: 'Market Bingo',
        tag: 'Classic party format',
        split: '30% / 70%',
        description: 'Two-stage room format where First Line pays 30% of the pot and the Full Board takes the remaining 70%.',
    },
];

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function formatCoins(value) {
    const n = Number(value);
    return (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0).toLocaleString('en-US');
}

function isLive(room) {
    return room?.status === 'playing';
}

function roomTimerLabel(room, now) {
    if (!room) return '—';
    const endsAt = Number(room.endsAt) || 0;
    if (isLive(room) && endsAt > 0) {
        const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
        return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }
    const limit = Number(room.timeLimit) || 0;
    return limit > 0 ? `${limit} min` : 'No limit';
}

function roomEntryLabel(room) {
    const fee = Number(room?.entryFee) || 0;
    return fee > 0 ? `${formatCoins(fee)} coins` : 'Free';
}

function roomGridLabel(room) {
    const size = Math.max(2, Number(room?.gridSize) || 3);
    return `${size}×${size}`;
}

function checkRoomExists(socket, code) {
    return new Promise((resolve) => {
        if (!socket || !socket.connected) {
            resolve({ skipped: true });
            return;
        }
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result || { exists: false });
        };
        const timer = setTimeout(() => finish({ skipped: true }), 2500);
        try {
            socket.emit('check_room', { code }, (response) => finish(response));
        } catch {
            finish({ skipped: true });
        }
    });
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function StatusPill({ live }) {
    return (
        <span
            className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[10.5px] font-semibold uppercase leading-none tracking-[0.06em]"
            style={
                live
                    ? {
                          borderColor: 'color-mix(in srgb, #00C278 50%, transparent)',
                          backgroundColor: 'var(--yes-soft)',
                          color: 'var(--yes)',
                      }
                    : {
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text-secondary)',
                      }
            }
        >
            <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse' : ''}`}
                style={{ backgroundColor: live ? '#00C278' : 'var(--text-muted)' }}
            />
            {live ? 'Live' : 'Waiting'}
        </span>
    );
}

function ModeCard({ mode }) {
    const meta = GAME_MODE_META[mode.id] || {};
    const Icon = meta.Icon || Radio;
    const color = meta.color || 'var(--accent)';

    return (
        <article className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
            <div className="min-w-0">
                <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                            style={{
                                color: `color-mix(in srgb, ${color} 78%, var(--text-primary))`,
                                backgroundColor: `${color}1a`,
                                borderColor: `${color}40`,
                            }}
                        >
                            <Icon size={15} strokeWidth={2.1} aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                            <h3 className="truncate text-[13.5px] font-semibold leading-tight text-[var(--text-primary)]">
                                {mode.name}
                            </h3>
                            <p className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">{mode.tag}</p>
                        </div>
                    </div>
                    <GameModeBadge mode={mode.id} size="xs" className="hidden xl:inline-flex" />
                </div>

                <p className="mt-3 text-[12.5px] leading-5 text-[var(--text-secondary)]">{mode.description}</p>
            </div>

            <div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Pot split
                    </span>
                    <span className="text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {mode.split}
                    </span>
                </div>
                <Link
                    to={`/create?tab=room&mode=${mode.id}`}
                    className="mt-2.5 inline-flex items-center gap-1 rounded text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                    Host this mode
                    <ArrowRight size={13} strokeWidth={2.1} aria-hidden="true" />
                </Link>
            </div>
        </article>
    );
}

function RoomsSkeleton() {
    return (
        <div
            aria-hidden="true"
            className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]"
        >
            {Array.from({ length: 4 }).map((_, index) => (
                <div
                    key={index}
                    className="flex animate-pulse items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-3.5 last:border-b-0"
                >
                    <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="h-3 w-40 rounded bg-[var(--bg-elevated)]" />
                        <div className="h-2.5 w-20 rounded bg-[var(--bg-elevated)]" />
                    </div>
                    <div className="h-6 w-16 rounded-full bg-[var(--bg-elevated)]" />
                    <div className="hidden h-6 w-10 rounded bg-[var(--bg-elevated)] sm:block" />
                    <div className="h-8 w-24 rounded-lg bg-[var(--bg-elevated)]" />
                </div>
            ))}
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* RoomsPage                                                                  */
/* -------------------------------------------------------------------------- */

export default function RoomsPage() {
    const navigate = useNavigate();
    const { user, loginAsGuest } = useAuth();
    const { joinRoom, socket } = useGame();
    const { toast } = useToast();

    const [rooms, setRooms] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [joinCode, setJoinCode] = useState('');
    const [joiningCode, setJoiningCode] = useState(null);
    const [now, setNow] = useState(() => Date.now());
    const mountedRef = useRef(true);
    const toastRef = useRef(toast);

    useEffect(() => {
        toastRef.current = toast;
    }, [toast]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const fetchRooms = useCallback(async ({ manual = false } = {}) => {
        if (manual) setRefreshing(true);
        else setLoading(true);
        try {
            const list = await roomsAPI.getAll();
            if (!mountedRef.current) return;
            setRooms(Array.isArray(list) ? list : []);
            setError('');
        } catch (err) {
            if (!mountedRef.current) return;
            const message =
                err?.message === 'OFFLINE'
                    ? 'The live room service is unreachable right now.'
                    : err?.message || 'Failed to load live rooms.';
            setError(message);
            setRooms([]);
        } finally {
            if (mountedRef.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, []);

    useEffect(() => {
        fetchRooms();
    }, [fetchRooms]);

    // Tick only while a live room exposes an endsAt timestamp.
    const hasLiveTimers = useMemo(
        () => rooms.some((room) => isLive(room) && Number(room.endsAt) > 0),
        [rooms]
    );

    useEffect(() => {
        if (!hasLiveTimers) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [hasLiveTimers]);

    const sortedRooms = useMemo(() => {
        const list = Array.isArray(rooms) ? [...rooms] : [];
        list.sort((a, b) => {
            const liveDiff = (isLive(b) ? 1 : 0) - (isLive(a) ? 1 : 0);
            if (liveDiff !== 0) return liveDiff;
            return (Number(b.playerCount) || 0) - (Number(a.playerCount) || 0);
        });
        return list;
    }, [rooms]);

    const handleJoin = useCallback(
        async (rawCode) => {
            const code = String(rawCode || '').trim().toUpperCase();
            if (!/^[A-Z0-9]{6}$/.test(code)) {
                toastRef.current.error('Enter a 6-character room code');
                return;
            }
            if (joiningCode) return;

            setJoiningCode(code);
            try {
                const preflight = await checkRoomExists(socket, code);
                if (preflight && preflight.exists === false) {
                    toastRef.current.error(`No live room found for code ${code}`);
                    if (mountedRef.current) setJoiningCode(null);
                    return;
                }

                let activeUser = user;
                if (!activeUser) {
                    activeUser = await loginAsGuest();
                }
                if (!activeUser?.id) {
                    throw new Error('Could not start a guest session');
                }

                const player = {
                    name: activeUser.username || activeUser.name || 'Guest',
                    id: activeUser.id,
                    userId: activeUser.id,
                    isGuest: Boolean(activeUser.isGuest),
                };

                joinRoom(code, player);
                navigate(`/room/${code}`);
            } catch (err) {
                toastRef.current.error(err?.message || 'Could not join that room');
                if (mountedRef.current) setJoiningCode(null);
            }
        },
        [joiningCode, socket, user, loginAsGuest, joinRoom, navigate]
    );

    const handleCodeInput = (event) => {
        const value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        setJoinCode(value);
    };

    const handleHeaderJoin = (event) => {
        event.preventDefault();
        handleJoin(joinCode);
    };

    const showEmpty = !loading && sortedRooms.length === 0;

    return (
        <div className="mx-auto w-full max-w-[1380px] space-y-6">
            {/* ------------------------------- Header ------------------------------- */}
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)] sm:text-[28px]">
                            Live Rooms
                        </h1>
                        {sortedRooms.some(isLive) && (
                            <span
                                className="inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                                style={{
                                    backgroundColor: 'var(--yes-soft)',
                                    color: 'var(--yes)',
                                }}
                            >
                                <span
                                    aria-hidden="true"
                                    className="h-1.5 w-1.5 animate-pulse rounded-full"
                                    style={{ backgroundColor: '#00C278' }}
                                />
                                Live
                            </span>
                        )}
                    </div>
                    <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
                        Real-time multiplayer Bingo arenas with automated line &amp; blackout payouts
                    </p>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <form onSubmit={handleHeaderJoin} className="flex items-center gap-1.5">
                        <label htmlFor="rooms-join-code" className="sr-only">
                            6-character room code
                        </label>
                        <input
                            id="rooms-join-code"
                            type="text"
                            inputMode="text"
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            value={joinCode}
                            onChange={handleCodeInput}
                            placeholder="Join code"
                            maxLength={6}
                            className="h-9 w-[132px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 font-mono text-[13px] uppercase tracking-[0.14em] text-[var(--text-primary)] placeholder:font-sans placeholder:text-[12px] placeholder:normal-case placeholder:tracking-normal placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                            type="submit"
                            disabled={joinCode.length !== 6 || Boolean(joiningCode)}
                            className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {joiningCode === joinCode && joinCode.length === 6 ? 'Joining…' : 'Join'}
                        </button>
                    </form>

                    <Link
                        to="/create?tab=room"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110"
                    >
                        <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
                        Create Room
                    </Link>
                </div>
            </div>

            {/* --------------------------- Game modes strip -------------------------- */}
            <section aria-label="Game modes overview">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Game Modes &amp; Pot Splits
                    </h2>
                    <span className="hidden text-[11.5px] text-[var(--text-muted)] sm:inline">
                        Every payout is settled automatically by the room server
                    </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {MODE_OVERVIEW.map((mode) => (
                        <ModeCard key={mode.id} mode={mode} />
                    ))}
                </div>
            </section>

            {/* ------------------------------ Rooms list ----------------------------- */}
            <section aria-label="Open and active rooms">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                        <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                            Open &amp; Active Rooms
                        </h2>
                        {!loading && !error && (
                            <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                                {sortedRooms.length} {sortedRooms.length === 1 ? 'room' : 'rooms'}
                            </span>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => fetchRooms({ manual: true })}
                        disabled={loading || refreshing}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <RefreshCw
                            size={13}
                            strokeWidth={2.1}
                            className={refreshing ? 'animate-spin' : ''}
                            aria-hidden="true"
                        />
                        {refreshing ? 'Refreshing…' : 'Refresh'}
                    </button>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3"
                        style={{
                            borderColor: 'color-mix(in srgb, var(--no) 40%, var(--border-subtle))',
                            backgroundColor: 'var(--no-soft)',
                        }}
                    >
                        <p className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--no)]">
                            <AlertTriangle size={15} strokeWidth={2.1} aria-hidden="true" />
                            {error}
                        </p>
                        <button
                            type="button"
                            onClick={() => fetchRooms({ manual: true })}
                            className="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                        >
                            Try again
                        </button>
                    </div>
                )}

                {loading ? (
                    <RoomsSkeleton />
                ) : showEmpty ? (
                    <EmptyState
                        icon={Radio}
                        title={error ? 'Live rooms are unavailable right now' : 'No public rooms are live yet'}
                        description={
                            error
                                ? 'The room service did not answer. You can still host your own live room in a few seconds.'
                                : 'Nobody has opened a public table yet. Create a live room, share the 6-character code, and automated payouts handle the rest.'
                        }
                        actionLabel="Create Live Room"
                        actionTo="/create?tab=room"
                        secondaryAction={
                            error
                                ? { label: 'Refresh rooms', onClick: () => fetchRooms({ manual: true }) }
                                : { label: 'Join with a code', to: '/join-room' }
                        }
                    />
                ) : (
                    <>
                        {/* Desktop / tablet flat table */}
                        <div className="hidden overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] md:block">
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[860px] border-collapse text-left">
                                    <thead>
                                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                            <th scope="col" className="px-4 py-2.5 font-semibold">
                                                Room
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">
                                                Mode
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">
                                                Grid
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                                                Players
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                                                Entry
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                                                Current Pot
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">
                                                Timer
                                            </th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">
                                                Status
                                            </th>
                                            <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                                                Action
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--border-subtle)] text-[13px]">
                                        {sortedRooms.map((room) => {
                                            const live = isLive(room);
                                            const entryFee = Number(room.entryFee) || 0;
                                            const isJoining = joiningCode === room.code;
                                            return (
                                                <tr
                                                    key={room.code}
                                                    className="align-middle transition-colors hover:bg-[var(--bg-card-hover)]"
                                                >
                                                    <td className="px-4 py-3">
                                                        <div className="min-w-0">
                                                            <p className="max-w-[220px] truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                                                {room.name || `Room ${room.code}`}
                                                            </p>
                                                            <p className="mt-0.5 font-mono text-[11px] tracking-[0.14em] text-[var(--text-muted)]">
                                                                {room.code}
                                                            </p>
                                                        </div>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <GameModeBadge mode={room.gameMode} size="sm" />
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                                                            <LayoutGrid
                                                                size={13}
                                                                strokeWidth={2}
                                                                aria-hidden="true"
                                                                className="text-[var(--text-muted)]"
                                                            />
                                                            {roomGridLabel(room)}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3 text-right">
                                                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-primary)] tabular-nums">
                                                            <Users
                                                                size={13}
                                                                strokeWidth={2}
                                                                aria-hidden="true"
                                                                className="text-[var(--text-muted)]"
                                                            />
                                                            {Number(room.playerCount) || 0}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3 text-right">
                                                        <span
                                                            className="text-[12.5px] font-medium tabular-nums"
                                                            style={{
                                                                color:
                                                                    entryFee > 0
                                                                        ? 'var(--text-primary)'
                                                                        : 'var(--yes)',
                                                            }}
                                                        >
                                                            {roomEntryLabel(room)}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3 text-right">
                                                        <span className="text-[12.5px] font-semibold text-[var(--text-primary)] tabular-nums">
                                                            {formatCoins(room.pot)} coins
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <span className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-secondary)] tabular-nums">
                                                            <Clock
                                                                size={13}
                                                                strokeWidth={2}
                                                                aria-hidden="true"
                                                                className="text-[var(--text-muted)]"
                                                            />
                                                            {roomTimerLabel(room, now)}
                                                        </span>
                                                    </td>
                                                    <td className="px-3 py-3">
                                                        <StatusPill live={live} />
                                                    </td>
                                                    <td className="px-4 py-3 text-right">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleJoin(room.code)}
                                                            disabled={Boolean(joiningCode)}
                                                            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                                                        >
                                                            {isJoining ? 'Joining…' : 'Join Room'}
                                                            {!isJoining && (
                                                                <ArrowRight
                                                                    size={13}
                                                                    strokeWidth={2.2}
                                                                    aria-hidden="true"
                                                                />
                                                            )}
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Mobile stacked cards */}
                        <ul className="space-y-2.5 md:hidden">
                            {sortedRooms.map((room) => {
                                const live = isLive(room);
                                const entryFee = Number(room.entryFee) || 0;
                                const isJoining = joiningCode === room.code;
                                return (
                                    <li
                                        key={room.code}
                                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                                                    {room.name || `Room ${room.code}`}
                                                </p>
                                                <p className="mt-0.5 font-mono text-[11px] tracking-[0.14em] text-[var(--text-muted)]">
                                                    {room.code}
                                                </p>
                                            </div>
                                            <StatusPill live={live} />
                                        </div>

                                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                            <GameModeBadge mode={room.gameMode} size="sm" />
                                            <span className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
                                                <LayoutGrid
                                                    size={12}
                                                    strokeWidth={2}
                                                    aria-hidden="true"
                                                    className="text-[var(--text-muted)]"
                                                />
                                                {roomGridLabel(room)}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
                                                <Users
                                                    size={12}
                                                    strokeWidth={2}
                                                    aria-hidden="true"
                                                    className="text-[var(--text-muted)]"
                                                />
                                                {Number(room.playerCount) || 0}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-[12px] text-[var(--text-secondary)] tabular-nums">
                                                <Clock
                                                    size={12}
                                                    strokeWidth={2}
                                                    aria-hidden="true"
                                                    className="text-[var(--text-muted)]"
                                                />
                                                {roomTimerLabel(room, now)}
                                            </span>
                                        </div>

                                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                                            <div className="flex min-w-0 items-center gap-3 text-[12px] tabular-nums">
                                                <span
                                                    className="font-medium"
                                                    style={{
                                                        color:
                                                            entryFee > 0
                                                                ? 'var(--text-primary)'
                                                                : 'var(--yes)',
                                                    }}
                                                >
                                                    {roomEntryLabel(room)}
                                                </span>
                                                <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                                                    <Coins
                                                        size={12}
                                                        strokeWidth={2}
                                                        aria-hidden="true"
                                                        className="text-[var(--gold)]"
                                                    />
                                                    {formatCoins(room.pot)} coins
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleJoin(room.code)}
                                                disabled={Boolean(joiningCode)}
                                                className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] px-3 text-[12.5px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                {isJoining ? 'Joining…' : 'Join Room'}
                                            </button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                )}
            </section>
        </div>
    );
}
