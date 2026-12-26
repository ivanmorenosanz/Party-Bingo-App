import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
    AlertCircle,
    ArrowLeft,
    Check,
    CheckCircle2,
    Clock,
    Copy,
    Crown,
    Hash,
    Loader2,
    LogOut,
    Play,
    Plus,
    Users,
    WifiOff,
} from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import { useGame } from '../../context/GameContext';
import { useToast } from '../../context/ToastContext';
import GameModeBadge, { GAME_MODE_META, resolveGameMode } from '../../components/ui/GameModeBadge';

/* -------------------------------------------------------------------------- */
/* Mode metadata                                                              */
/* -------------------------------------------------------------------------- */

const STAGES_BY_MODE = {
    first_to_line: [{ key: 'firstLine', label: 'First Line', pct: 100 }],
    progressive: [
        { key: 'firstLine', label: 'First Line', pct: 25 },
        { key: 'twoLines', label: '2 Lines', pct: 30 },
        { key: 'fullBoard', label: 'Full Board', pct: 45 },
    ],
    crowd_shuffle: [
        { key: 'firstLine', label: 'First Line', pct: 35 },
        { key: 'fullBoard', label: 'Full Board', pct: 65 },
    ],
    market_bingo: [
        { key: 'firstLine', label: 'First Line', pct: 30 },
        { key: 'fullBoard', label: 'Full Board', pct: 70 },
    ],
    classic: [
        { key: 'firstLine', label: 'First Line', pct: 30 },
        { key: 'fullBoard', label: 'Full Board', pct: 70 },
    ],
};

const STAGE_HINTS = {
    firstLine: 'First completed row, column or diagonal',
    twoLines: 'Any two completed lines on one board',
    fullBoard: 'Every square on the board marked',
};

const MAX_POOL_SQUARES = 30;

function getStages(mode) {
    const key = String(mode || '').toLowerCase();
    return STAGES_BY_MODE[key] || STAGES_BY_MODE.progressive;
}

function formatCoins(value) {
    const n = Number(value);
    return (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0).toLocaleString('en-US');
}

function getInitials(name = '') {
    const parts = String(name).trim().split(/[\s._-]+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function collectPool(room) {
    const seen = new Set();
    const out = [];
    const add = (value) => {
        if (typeof value !== 'string') return;
        const text = value.trim();
        if (!text) return;
        const key = text.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push(text);
    };
    if (Array.isArray(room?.crowdSquares)) room.crowdSquares.forEach(add);
    if (room?.contributions && typeof room.contributions === 'object') {
        Object.values(room.contributions).forEach((list) => {
            if (Array.isArray(list)) list.forEach(add);
        });
    }
    return out;
}

// Module-level dedupe so remounts within the notification window do not double-toast.
let lastHandledNotificationId = null;

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function StatCell({ label, value, sub }) {
    return (
        <div className="min-w-0 bg-[var(--bg-card)] px-4 py-3.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                {label}
            </p>
            <p className="mt-1.5 truncate text-[16px] font-semibold leading-tight text-[var(--text-primary)] tabular-nums">
                {value}
            </p>
            {sub && <p className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]">{sub}</p>}
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* RoomLobbyPage                                                              */
/* -------------------------------------------------------------------------- */

export default function RoomLobbyPage() {
    const navigate = useNavigate();
    const { code: codeParam } = useParams();
    const code = String(codeParam || '').trim().toUpperCase();

    const {
        activeGames,
        activeGamesMap,
        gameState,
        socket,
        isConnected,
        startGame,
        leaveRoom,
        joinRoom,
        submitSquare,
        notification,
    } = useGame();
    const { user, loginAsGuest } = useAuth();
    const { toast } = useToast();

    const room =
        activeGamesMap?.[code] ||
        activeGames?.find((game) => game.code === code) ||
        (gameState?.code === code ? gameState : null);

    const [joining, setJoining] = useState(false);
    const [joinError, setJoinError] = useState('');
    const [copied, setCopied] = useState(false);
    const [starting, setStarting] = useState(false);
    const [confirmLeave, setConfirmLeave] = useState(false);
    const [squareInput, setSquareInput] = useState('');

    const autoJoinedRef = useRef(null);
    const copyTimerRef = useRef(null);
    const startingTimerRef = useRef(null);
    const toastRef = useRef(toast);

    useEffect(() => {
        toastRef.current = toast;
    }, [toast]);

    useEffect(
        () => () => {
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            if (startingTimerRef.current) clearTimeout(startingTimerRef.current);
        },
        []
    );

    /* ---------------------------- Server notifications -------------------- */
    useEffect(() => {
        if (!notification || notification.id === lastHandledNotificationId) return;
        lastHandledNotificationId = notification.id;
        if (notification.type === 'error') {
            const message = String(notification.message || 'Something went wrong').replace(/^Error:\s*/i, '');
            toastRef.current.error(message);
            setJoining(false);
            setJoinError(message);
            setStarting(false);
        } else if (notification.type === 'bingo') {
            toastRef.current.info(notification.message);
        }
    }, [notification]);

    /* ------------------------------- Join flow ----------------------------- */
    const attemptJoin = useCallback(
        async (nameOverride) => {
            if (!code) return;
            if (!isConnected) {
                setJoinError('Connecting to the live server — try again in a moment.');
                return;
            }
            setJoinError('');
            setJoining(true);
            try {
                let activeUser = user;
                if (!activeUser?.id) {
                    activeUser = await loginAsGuest();
                }
                if (!activeUser?.id) {
                    throw new Error('Could not start a guest session.');
                }
                const displayName =
                    (nameOverride && String(nameOverride).trim()) || activeUser.username || 'Player';
                joinRoom(code, {
                    name: displayName,
                    id: activeUser.id,
                    userId: activeUser.id,
                    isGuest: Boolean(activeUser.isGuest),
                });
            } catch (err) {
                setJoining(false);
                setJoinError(err?.message || 'Could not join this room.');
            }
        },
        [code, isConnected, user, loginAsGuest, joinRoom]
    );

    // Direct URL / refresh: auto-join once when signed in and connected.
    useEffect(() => {
        if (room || !isConnected || !user?.id) return;
        if (autoJoinedRef.current === code) return;
        autoJoinedRef.current = code;
        attemptJoin();
    }, [room, isConnected, user, code, attemptJoin]);

    // Stop spinners if the room never answers.
    useEffect(() => {
        if (!joining) return undefined;
        const timer = setTimeout(() => {
            setJoining(false);
            setJoinError('No response from the room. Check the code and try again.');
        }, 6000);
        return () => clearTimeout(timer);
    }, [joining]);

    useEffect(() => {
        if (room) {
            setJoining(false);
            setJoinError('');
        }
    }, [room]);

    // Move everyone into the arena once the host starts (or if it already finished).
    useEffect(() => {
        if (room && (room.status === 'playing' || room.status === 'finished')) {
            navigate(`/play/${code}`, { replace: true });
        }
    }, [room, code, navigate]);

    useEffect(() => {
        if (room?.status !== 'waiting') setStarting(false);
    }, [room?.status]);

    // Keep a stale "Starting…" state from sticking if the server rejects the start.
    useEffect(() => {
        if (!starting) return undefined;
        const timer = setTimeout(() => setStarting(false), 6000);
        return () => clearTimeout(timer);
    }, [starting]);

    /* ---------------------------- Derived room data ------------------------ */
    const players = Array.isArray(room?.players) ? room.players : [];
    const mySocketId = socket?.id;
    const myPlayer = players.find((p) => p.id === mySocketId) || null;
    const isHost = Boolean(myPlayer?.isHost);
    const hostPlayer = players.find((p) => p.isHost) || players[0] || null;
    const hostName = room?.hostName || hostPlayer?.name || 'Host';
    const gridSize = Math.max(2, Number(room?.gridSize) || 3);
    const totalSquares = gridSize * gridSize;
    const entryFee = Number(room?.entryFee) || 0;
    const timeLimit = Number(room?.timeLimit) || 0;
    const serverPot = Number(room?.pot) || 0;
    const isCrowdShuffle = room?.gameMode === 'crowd_shuffle';
    const modeMeta = GAME_MODE_META[resolveGameMode(room?.gameMode)] || {};
    const modeName = modeMeta.fullLabel || 'Room';
    const stages = getStages(room?.gameMode);
    const isProjectedPot = serverPot <= 0 && room?.status === 'waiting' && entryFee > 0;
    const displayPot = serverPot > 0 ? serverPot : isProjectedPot ? entryFee * players.length : 0;

    const pool = useMemo(() => collectPool(room), [room]);
    const poolFull = pool.length >= MAX_POOL_SQUARES;
    const myContributionKey = user?.id || myPlayer?.userId || '';
    const myContributionList = Array.isArray(room?.contributions?.[myContributionKey])
        ? room.contributions[myContributionKey]
        : [];
    const myContributionSet = useMemo(
        () => new Set(myContributionList.map((item) => String(item).trim().toLowerCase())),
        [myContributionList]
    );

    /* -------------------------------- Actions ------------------------------ */
    const handleCopyCode = async () => {
        if (!code) return;
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            toast.success('Room code copied');
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
        } catch {
            // Clipboard API unavailable (non-secure context) — fall back to execCommand.
            try {
                const el = document.createElement('textarea');
                el.value = code;
                el.setAttribute('readonly', '');
                el.style.position = 'fixed';
                el.style.top = '-9999px';
                el.style.opacity = '0';
                document.body.appendChild(el);
                el.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(el);
                if (!ok) throw new Error('copy failed');
                setCopied(true);
                toast.success('Room code copied');
                if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
            } catch {
                toast.error('Could not copy the room code');
            }
        }
    };

    const handleStart = () => {
        if (!isHost || starting || !isConnected || room?.status !== 'waiting') return;
        setStarting(true);
        startGame(code);
        toast.info(
            isCrowdShuffle
                ? 'Locking the pool and shuffling boards…'
                : 'Starting the match — moving everyone to the arena…'
        );
    };

    const handleLeave = () => {
        leaveRoom(code);
        toast.info('You left the room');
        navigate('/rooms');
    };

    const handleSubmitSquare = (event) => {
        event.preventDefault();
        if (!room || room.status !== 'waiting') return;
        const value = squareInput.trim();
        if (!value) {
            toast.info('Type a prediction square first');
            return;
        }
        if (poolFull) {
            toast.error(`The pool is full (${MAX_POOL_SQUARES} squares max)`);
            return;
        }
        if (pool.some((item) => item.toLowerCase() === value.toLowerCase())) {
            toast.info('That square is already in the pool');
            return;
        }
        submitSquare(code, value);
        setSquareInput('');
        toast.success(`Added “${value.slice(0, 36)}${value.length > 36 ? '…' : ''}” to the pool`);
    };

    const copyLabel = copied ? 'Copied' : 'Copy';
    const waitingNote = isCrowdShuffle
        ? 'The host can lock the pool and start at any time — the server auto-pads any remaining board slots.'
        : 'The host starts the match when everyone is seated.';

    /* --------------------------- Not in room yet --------------------------- */
    if (!room) {
        return (
            <div className="mx-auto w-full max-w-md">
                <Link
                    to="/rooms"
                    className="inline-flex items-center gap-1.5 rounded text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                    <ArrowLeft size={14} strokeWidth={2.1} aria-hidden="true" />
                    Back to Live Rooms
                </Link>

                <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-6">
                    <div className="flex items-center justify-between gap-3">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                            {joining ? (
                                <Loader2 size={18} strokeWidth={2.1} className="animate-spin" aria-hidden="true" />
                            ) : (
                                <Hash size={18} strokeWidth={2} aria-hidden="true" />
                            )}
                        </span>
                        <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5">
                            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                Code
                            </span>
                            <span className="font-mono text-[14px] font-semibold tracking-[0.16em] text-[var(--text-primary)]">
                                {code || '—'}
                            </span>
                        </span>
                    </div>

                    <h1 className="mt-4 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                        {joining ? 'Joining room…' : `Room ${code || 'lobby'}`}
                    </h1>
                    <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
                        {joining
                            ? 'Seating you in the lobby and syncing the player roster.'
                            : 'You are not seated in this room yet. Join the lobby to see the rules, the pot and the player roster before the match starts.'}
                    </p>

                    {joinError && (
                        <p
                            role="alert"
                            className="mt-3 flex items-start gap-1.5 rounded-lg border px-3 py-2.5 text-[12.5px] leading-4"
                            style={{
                                borderColor: 'color-mix(in srgb, var(--no) 40%, var(--border-subtle))',
                                backgroundColor: 'var(--no-soft)',
                                color: 'var(--no)',
                            }}
                        >
                            <AlertCircle size={14} strokeWidth={2.1} aria-hidden="true" className="mt-0.5 shrink-0" />
                            <span>{joinError}</span>
                        </p>
                    )}

                    {!isConnected && (
                        <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[var(--gold)]">
                            <WifiOff size={13} strokeWidth={2.1} aria-hidden="true" />
                            Reconnecting to the live server…
                        </p>
                    )}

                    <div className="mt-5 flex flex-col gap-2">
                        <button
                            type="button"
                            onClick={() => attemptJoin()}
                            disabled={joining || !isConnected || !code}
                            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13.5px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                            style={{ backgroundColor: '#00C278' }}
                        >
                            {joining ? (
                                <>
                                    <Loader2 size={15} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
                                    Joining…
                                </>
                            ) : (
                                <>
                                    <Play size={15} strokeWidth={2.2} aria-hidden="true" />
                                    {user ? 'Join Room' : 'Join as Guest'}
                                </>
                            )}
                        </button>
                        <Link
                            to="/join-room"
                            className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                            Enter a different code
                        </Link>
                    </div>
                </div>
            </div>
        );
    }

    /* ------------------------------- Lobby UI ------------------------------ */
    return (
        <div className="mx-auto w-full max-w-[1380px] space-y-5">
            {/* ------------------------------ Header ----------------------------- */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                    <Link
                        to="/rooms"
                        className="inline-flex items-center gap-1.5 rounded text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                        <ArrowLeft size={14} strokeWidth={2.1} aria-hidden="true" />
                        Live Rooms
                    </Link>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                        <h1 className="min-w-0 break-words text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)] sm:text-[26px]">
                            {room.name || `Room ${code}`}
                        </h1>
                        <GameModeBadge mode={room.gameMode} size="md" />
                        <span
                            className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[10.5px] font-semibold uppercase leading-none tracking-[0.06em]"
                            style={{
                                borderColor: 'color-mix(in srgb, var(--gold) 45%, transparent)',
                                backgroundColor: 'color-mix(in srgb, var(--gold) 12%, transparent)',
                                color: 'var(--gold)',
                            }}
                        >
                            <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 animate-pulse rounded-full"
                                style={{ backgroundColor: 'var(--gold)' }}
                            />
                            Waiting for host
                        </span>
                    </div>
                    <p className="mt-1.5 text-[13px] text-[var(--text-secondary)]">
                        Hosted by{' '}
                        <span className="font-medium text-[var(--text-primary)]">{hostName}</span> ·{' '}
                        <span className="tabular-nums">{players.length}</span>{' '}
                        {players.length === 1 ? 'player' : 'players'} in the lobby
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex h-10 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] pl-3 pr-1">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                            Invite code
                        </span>
                        <span className="font-mono text-[16px] font-semibold leading-none tracking-[0.2em] text-[var(--text-primary)]">
                            {code}
                        </span>
                        <button
                            type="button"
                            onClick={handleCopyCode}
                            aria-label="Copy room code"
                            className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]"
                        >
                            {copied ? (
                                <Check size={13} strokeWidth={2.4} aria-hidden="true" style={{ color: 'var(--yes)' }} />
                            ) : (
                                <Copy size={13} strokeWidth={2} aria-hidden="true" />
                            )}
                            {copyLabel}
                        </button>
                    </div>
                </div>
            </div>

            {/* --------------------------- 2-column layout ----------------------- */}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                {/* ------------------------------ Left --------------------------- */}
                <div className="min-w-0 space-y-5">
                    {/* Room configuration & pot rules */}
                    <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                            <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                Room Configuration &amp; Pot Rules
                            </h2>
                            <span className="text-[11.5px] text-[var(--text-muted)]">{modeName}</span>
                        </header>

                        <div className="grid grid-cols-2 gap-px bg-[var(--border-subtle)] sm:grid-cols-4">
                            <StatCell
                                label="Grid size"
                                value={`${gridSize}×${gridSize}`}
                                sub={`${totalSquares} squares`}
                            />
                            <StatCell
                                label="Entry fee"
                                value={entryFee > 0 ? `${formatCoins(entryFee)} coins` : 'Free'}
                                sub={entryFee > 0 ? 'Per seated player' : 'No stake required'}
                            />
                            <StatCell
                                label="Pot total"
                                value={`${formatCoins(displayPot)} coins`}
                                sub={
                                    isProjectedPot
                                        ? 'Projected from entry fees'
                                        : entryFee > 0
                                          ? 'Collected at match start'
                                          : 'Free-play room'
                                }
                            />
                            <StatCell
                                label="Time limit"
                                value={timeLimit > 0 ? `${timeLimit} min` : 'No limit'}
                                sub={timeLimit > 0 ? 'Clock starts with the match' : 'Host ends the match'}
                            />
                        </div>

                        <div className="border-t border-[var(--border-subtle)] px-4 py-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                                    Stage payout breakdown
                                </h3>
                                <span className="text-[11.5px] text-[var(--text-muted)]">
                                    Credited automatically the moment each stage unlocks
                                </span>
                            </div>

                            <ol className="mt-3 space-y-2">
                                {stages.map((stage, index) => {
                                    const estimate = Math.floor((displayPot * stage.pct) / 100);
                                    return (
                                        <li
                                            key={stage.key}
                                            className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5"
                                        >
                                            <div className="flex min-w-0 items-center gap-2.5">
                                                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                                                    {index + 1}
                                                </span>
                                                <div className="min-w-0">
                                                    <p className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                                                        {stage.label}
                                                        <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                                                            {STAGE_HINTS[stage.key] || ''}
                                                        </span>
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-3 tabular-nums">
                                                <span className="text-[12px] text-[var(--text-secondary)]">
                                                    {stage.pct}% of pot
                                                </span>
                                                <span
                                                    className="min-w-[74px] text-right text-[12.5px] font-semibold"
                                                    style={{ color: 'var(--yes)' }}
                                                >
                                                    {formatCoins(estimate)} coins
                                                </span>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>

                            {entryFee > 0 && (
                                <p className="mt-3 text-[11.5px] leading-4 text-[var(--text-muted)]">
                                    {isProjectedPot
                                        ? `Projected pot assumes ${players.length} seated ${players.length === 1 ? 'player' : 'players'} at ${formatCoins(entryFee)} coins each. Entry fees are deducted once the host starts the match.`
                                        : 'Entry fees are collected once the host starts the match; any unclaimed pot is paid to the top standing on timeout or host settlement.'}
                                </p>
                            )}
                        </div>
                    </section>

                    {/* Crowd Shuffle pool */}
                    {isCrowdShuffle && (
                        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                                <div className="min-w-0">
                                    <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                        Crowd Shuffle Pool
                                    </h2>
                                    <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                                        Everyone submits prediction squares; the server shuffles a unique board for
                                        every player when the match starts.
                                    </p>
                                </div>
                                <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                                    {pool.length} / {totalSquares}
                                    <span className="font-normal text-[var(--text-muted)]">pool</span>
                                </span>
                            </header>

                            <div className="space-y-3.5 p-4">
                                <div
                                    className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]"
                                    role="progressbar"
                                    aria-label="Crowd shuffle pool progress"
                                    aria-valuemin={0}
                                    aria-valuemax={totalSquares}
                                    aria-valuenow={Math.min(pool.length, totalSquares)}
                                >
                                    <div
                                        className="h-full rounded-full transition-[width] duration-300"
                                        style={{
                                            width: `${Math.min(100, (pool.length / Math.max(1, totalSquares)) * 100)}%`,
                                            backgroundColor: '#00C278',
                                        }}
                                    />
                                </div>

                                <form onSubmit={handleSubmitSquare} className="flex items-center gap-2">
                                    <label htmlFor="crowd-square-input" className="sr-only">
                                        New prediction square
                                    </label>
                                    <input
                                        id="crowd-square-input"
                                        type="text"
                                        value={squareInput}
                                        onChange={(event) => setSquareInput(event.target.value.slice(0, 80))}
                                        placeholder={
                                            poolFull
                                                ? 'Pool is full — host can start the match'
                                                : 'Add a prediction square, e.g. “Someone spills a drink”'
                                        }
                                        maxLength={80}
                                        disabled={poolFull}
                                        className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                                    />
                                    <button
                                        type="submit"
                                        disabled={poolFull || !squareInput.trim()}
                                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
                                        Add Square
                                    </button>
                                </form>

                                <p className="text-[11.5px] leading-4 text-[var(--text-muted)]">
                                    {poolFull
                                        ? `Pool full (${MAX_POOL_SQUARES} / ${MAX_POOL_SQUARES} unique squares). The host can lock the pool and start the match now.`
                                        : `Host can lock & start anytime — the server auto-pads any remaining board slots so the match never stalls. You have submitted ${myContributionList.length} ${myContributionList.length === 1 ? 'square' : 'squares'}.`}
                                </p>

                                {pool.length === 0 ? (
                                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-5 text-center text-[12.5px] text-[var(--text-muted)]">
                                        No squares in the pool yet. Add the first prediction above.
                                    </div>
                                ) : (
                                    <ul className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                                        {pool.map((square, index) => {
                                            const isMine = myContributionSet.has(square.toLowerCase());
                                            return (
                                                <li
                                                    key={`${square}-${index}`}
                                                    className="flex min-w-0 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2"
                                                >
                                                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                                                        {index + 1}
                                                    </span>
                                                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-primary)]">
                                                        {square}
                                                    </span>
                                                    {isMine && (
                                                        <span
                                                            className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold"
                                                            style={{ color: 'var(--yes)' }}
                                                        >
                                                            <CheckCircle2 size={11} strokeWidth={2.2} aria-hidden="true" />
                                                            yours
                                                        </span>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </div>
                        </section>
                    )}
                </div>

                {/* ------------------------------ Right -------------------------- */}
                <aside className="min-w-0 space-y-5">
                    {/* Players roster */}
                    <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                        <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                <Users size={13} strokeWidth={2.1} aria-hidden="true" />
                                Players
                            </h2>
                            <span className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[11px] font-semibold text-[var(--text-primary)] tabular-nums">
                                {players.length}
                            </span>
                        </header>

                        {players.length === 0 ? (
                            <p className="px-4 py-4 text-[12.5px] text-[var(--text-muted)]">
                                No players connected yet.
                            </p>
                        ) : (
                            <ul className="max-h-[340px] divide-y divide-[var(--border-subtle)] overflow-y-auto">
                                {players.map((player) => {
                                    const isMe = Boolean(mySocketId && player.id === mySocketId);
                                    const contributed = isCrowdShuffle
                                        ? (room.contributions?.[player.userId || player.id] || []).length
                                        : 0;
                                    return (
                                        <li
                                            key={player.id || player.userId || player.name}
                                            className="flex items-center gap-2.5 px-4 py-2.5"
                                            style={isMe ? { backgroundColor: 'var(--bg-elevated)' } : undefined}
                                        >
                                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[11px] font-semibold text-[var(--text-secondary)]">
                                                {getInitials(player.name)}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                                                    <span className="truncate">{player.name || 'Player'}</span>
                                                    {isMe && (
                                                        <span className="shrink-0 text-[11px] font-normal text-[var(--text-muted)]">
                                                            (you)
                                                        </span>
                                                    )}
                                                </p>
                                                {player.disconnected ? (
                                                    <p className="mt-0.5 text-[11px] text-[var(--gold)]">
                                                        Reconnecting…
                                                    </p>
                                                ) : isCrowdShuffle && contributed > 0 ? (
                                                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                                                        {contributed} {contributed === 1 ? 'square' : 'squares'} submitted
                                                    </p>
                                                ) : null}
                                            </div>
                                            {player.isHost && (
                                                <span
                                                    className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.06em]"
                                                    style={{
                                                        borderColor: 'color-mix(in srgb, var(--gold) 45%, transparent)',
                                                        backgroundColor: 'color-mix(in srgb, var(--gold) 12%, transparent)',
                                                        color: 'var(--gold)',
                                                    }}
                                                >
                                                    <Crown size={10} strokeWidth={2.2} aria-hidden="true" />
                                                    Host
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>

                    {/* Host controls + leave */}
                    <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                        <h2 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                            Match Controls
                        </h2>

                        {isHost ? (
                            <>
                                <button
                                    type="button"
                                    onClick={handleStart}
                                    disabled={starting || !isConnected || room.status !== 'waiting'}
                                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13.5px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                                    style={{ backgroundColor: '#00C278' }}
                                >
                                    {starting ? (
                                        <>
                                            <Loader2
                                                size={15}
                                                strokeWidth={2.2}
                                                className="animate-spin"
                                                aria-hidden="true"
                                            />
                                            Starting match…
                                        </>
                                    ) : (
                                        <>
                                            <Play size={15} strokeWidth={2.3} aria-hidden="true" />
                                            Start Game
                                        </>
                                    )}
                                </button>
                                <p className="text-[11.5px] leading-4 text-[var(--text-muted)]">
                                    Every connected player moves to the live arena automatically. {waitingNote}
                                </p>
                            </>
                        ) : (
                            <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
                                <Clock
                                    size={14}
                                    strokeWidth={2.1}
                                    aria-hidden="true"
                                    className="mt-0.5 shrink-0 text-[var(--gold)]"
                                />
                                <p className="text-[12.5px] leading-4 text-[var(--text-secondary)]">
                                    Waiting for the host to start the match. You will be moved to the arena
                                    automatically. {waitingNote}
                                </p>
                            </div>
                        )}

                        <div className="border-t border-[var(--border-subtle)] pt-3">
                            {!confirmLeave ? (
                                <button
                                    type="button"
                                    onClick={() => setConfirmLeave(true)}
                                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                >
                                    <LogOut size={14} strokeWidth={2} aria-hidden="true" />
                                    Leave Room
                                </button>
                            ) : (
                                <div
                                    className="rounded-lg border p-3"
                                    style={{
                                        borderColor: 'color-mix(in srgb, var(--no) 35%, var(--border-subtle))',
                                        backgroundColor: 'var(--no-soft)',
                                    }}
                                >
                                    <p className="text-[12.5px] font-semibold" style={{ color: 'var(--no)' }}>
                                        Leave this room?
                                    </p>
                                    <p className="mt-1 text-[11.5px] leading-4 text-[var(--text-secondary)]">
                                        {entryFee > 0
                                            ? `This room has a ${formatCoins(entryFee)} coin entry fee that is charged when the host starts. If you are the host, another player takes over.`
                                            : 'You can rejoin with the room code while the lobby is still open.'}
                                    </p>
                                    <div className="mt-2.5 flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={handleLeave}
                                            className="inline-flex h-8 flex-1 items-center justify-center rounded-lg px-3 text-[12px] font-semibold text-white transition-[filter] hover:brightness-110"
                                            style={{ backgroundColor: 'var(--no)' }}
                                        >
                                            Leave Room
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setConfirmLeave(false)}
                                            className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
                                        >
                                            Stay
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </section>
                </aside>
            </div>
        </div>
    );
}
