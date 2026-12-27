import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
    AlertCircle,
    ArrowLeft,
    ArrowRight,
    Award,
    Check,
    CheckCircle2,
    Clock,
    Coins,
    Copy,
    Crown,
    Flame,
    Loader2,
    Lock,
    Play,
    Radio,
    StopCircle,
    Target,
    ThumbsUp,
    Trophy,
    Unlock,
    Users,
    WifiOff,
    X,
} from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import { useGame } from '../../context/GameContext';
import { useToast } from '../../context/ToastContext';
import GameModeBadge from '../../components/ui/GameModeBadge';
import ReactionContainer from '../../components/reactions/ReactionContainer';
import { getBoardLines } from '../../../shared/gameModes.js';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const EMERALD = '#00C278';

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

const QUICK_REACTIONS = [
    { id: 'clap', emoji: '👏', label: 'Nice', Icon: ThumbsUp },
    { id: 'shocked', emoji: '😱', label: 'Close', Icon: Target },
    { id: 'party', emoji: '🎉', label: 'Bingo', Icon: Trophy },
    { id: 'fire', emoji: '🔥', label: 'Wild', Icon: Flame },
];

// Module-level dedupe so remounts within the notification window do not double-toast.
let lastHandledNotificationId = null;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function getModeKey(mode) {
    const raw = String(mode || '').toLowerCase();
    return STAGES_BY_MODE[raw] ? raw : 'progressive';
}

function getStages(mode) {
    return STAGES_BY_MODE[getModeKey(mode)];
}

function stageLabelForKey(key, mode) {
    if (key === 'timeout') return 'Time Limit Settlement';
    const stages = getStages(mode);
    const found = stages.find((stage) => stage.key === key);
    if (found) return found.label;
    if (key === 'twoLines') return '2 Lines';
    if (key === 'fullBoard') return 'Full Board';
    if (key === 'firstLine') return 'First Line';
    return key ? String(key) : 'Milestone';
}

function formatCoins(value) {
    const n = Number(value);
    return (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0).toLocaleString('en-US');
}

function formatClock(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function formatLineCode(lineCode) {
    if (!lineCode) return '';
    const raw = String(lineCode);
    if (raw === 'fullBoard') return 'Full Board';
    if (raw === 'timeout') return 'Time Limit';
    if (/^R\d+$/i.test(raw)) return `Row ${raw.slice(1)}`;
    if (/^C\d+$/i.test(raw)) return `Column ${raw.slice(1)}`;
    if (/^D1$/i.test(raw)) return 'Main Diagonal';
    if (/^D2$/i.test(raw)) return 'Anti Diagonal';
    const row = /^row-(\d+)$/i.exec(raw);
    if (row) return `Row ${Number(row[1]) + 1}`;
    const col = /^col-(\d+)$/i.exec(raw);
    if (col) return `Column ${Number(col[1]) + 1}`;
    if (/^diag-main$/i.test(raw)) return 'Main Diagonal';
    if (/^diag-anti$/i.test(raw)) return 'Anti Diagonal';
    const lines = /^(\d+)-lines$/i.exec(raw);
    if (lines) return `${lines[1]} Lines`;
    return raw;
}

function formatReason(reason) {
    switch (String(reason || '')) {
        case 'full_board':
        case 'fullBoard':
            return 'Full Board Blackout completed';
        case 'firstLine':
        case 'first_line':
            return 'First Line completed';
        case 'twoLines':
        case 'two_lines':
            return 'Two Lines milestone reached';
        case 'timeout':
            return 'Time limit reached — remaining pot paid to the top standing';
        case 'force_end':
        case 'forceEnd':
            return 'Match ended by the host — remaining pot paid to the top standing';
        default:
            return reason ? String(reason) : 'Match settled';
    }
}

/**
 * Client-side fallback standings that mirror the server's called-square evaluation.
 * Only used if the server has not attached its authoritative leaderboard yet.
 */
function buildStandings(room, gridSize) {
    const players = Array.isArray(room?.players) ? room.players : [];
    const called = new Set(Array.isArray(room?.calledSquares) ? room.calledSquares : []);
    const lineDefs = getBoardLines(gridSize);
    const total = gridSize * gridSize;

    return players
        .map((player) => {
            const mapping =
                Array.isArray(player.boardMapping) && player.boardMapping.length >= total
                    ? player.boardMapping
                    : null;
            const marked = new Set();
            for (let i = 0; i < total; i += 1) {
                const master = mapping ? mapping[i] : i;
                if (called.has(master)) marked.add(i);
            }
            let linesCompleted = 0;
            let closest = gridSize;
            lineDefs.forEach((line) => {
                const missing = line.positions.reduce((acc, pos) => acc + (marked.has(pos) ? 0 : 1), 0);
                if (missing === 0) linesCompleted += 1;
                if (missing < closest) closest = missing;
            });
            return {
                playerId: player.id,
                id: player.userId || player.id,
                userId: player.userId,
                name: player.name || 'Player',
                isHost: Boolean(player.isHost),
                isWinner: false,
                linesCompleted,
                markedCount: marked.size,
                closestLineRemaining: closest,
            };
        })
        .sort(
            (a, b) =>
                b.linesCompleted - a.linesCompleted ||
                b.markedCount - a.markedCount ||
                String(a.name).localeCompare(String(b.name))
        );
}

function normalizeStanding(standing, index) {
    return {
        key: `${standing.playerId || standing.id || standing.userId || standing.name || 'player'}-${index}`,
        id: standing.id || standing.userId || standing.playerId || null,
        playerId: standing.playerId || null,
        userId: standing.userId || null,
        name: standing.name || standing.username || 'Player',
        isHost: Boolean(standing.isHost),
        isWinner: Boolean(standing.isWinner),
        linesCompleted: Number(standing.linesCompleted ?? standing.lines) || 0,
        markedCount: Number(standing.markedCount ?? standing.squares) || 0,
        closestLineRemaining: Number.isFinite(Number(standing.closestLineRemaining))
            ? Number(standing.closestLineRemaining)
            : null,
    };
}

function MeterRow({ label, value, tone = 'primary' }) {
    const color =
        tone === 'yes' ? 'var(--yes)' : tone === 'gold' ? 'var(--gold)' : 'var(--text-primary)';
    return (
        <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                {label}
            </p>
            <p className="mt-0.5 truncate text-[14px] font-semibold leading-tight tabular-nums" style={{ color }}>
                {value}
            </p>
        </div>
    );
}

/* -------------------------------------------------------------------------- */
/* GameplayPage                                                               */
/* -------------------------------------------------------------------------- */

export default function GameplayPage() {
    const navigate = useNavigate();
    const { code: codeParam } = useParams();
    const code = String(codeParam || '').trim().toUpperCase();

    const {
        activeGames,
        activeGamesMap,
        gameState,
        gameResult,
        milestones,
        recentMilestone,
        remainingSeconds,
        socket,
        isConnected,
        currentGameCode,
        focusGame,
        joinRoom,
        leaveRoom,
        removeFinishedGame,
        hostMarkSquare,
        toggleLocalMark,
        callBingo,
        forceEndGame,
        sendReaction,
        notification,
    } = useGame();
    const { user, loginAsGuest } = useAuth();
    const { toast } = useToast();

    const room =
        activeGamesMap?.[code] ||
        activeGames?.find((game) => game.code === code) ||
        (gameState?.code === code ? gameState : null);

    /* ------------------------------- Local state --------------------------- */
    const [viewMode, setViewMode] = useState('host');
    const [confirmEnd, setConfirmEnd] = useState(false);
    const [copied, setCopied] = useState(false);
    const [joining, setJoining] = useState(false);
    const [joinError, setJoinError] = useState('');
    const [now, setNow] = useState(() => Date.now());
    const [bannerVisible, setBannerVisible] = useState(false);

    const autoJoinRef = useRef(null);
    const focusRef = useRef(null);
    const copyTimerRef = useRef(null);
    const calledTapeRef = useRef(null);
    const toastRef = useRef(toast);

    useEffect(() => {
        toastRef.current = toast;
    }, [toast]);

    useEffect(
        () => () => {
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        },
        []
    );

    /* ---------------------------- Derived identity ------------------------- */
    const players = Array.isArray(room?.players) ? room.players : [];
    const mySocketId = socket?.id || null;
    const myPlayer =
        players.find((player) => player.id === mySocketId) ||
        (user?.id ? players.find((player) => player.userId && player.userId === user.id) : null) ||
        null;
    const isHost = Boolean(myPlayer?.isHost);
    const myId = myPlayer?.userId || user?.id || mySocketId || null;

    const result = gameResult && gameResult.code === code ? gameResult : null;
    const gridSize = Math.max(2, Number(room?.gridSize) || 3);
    const totalSquares = gridSize * gridSize;
    const items = Array.isArray(room?.items) ? room.items : [];
    const calledSquares = Array.isArray(room?.calledSquares) ? room.calledSquares : [];
    const calledCount = calledSquares.length;
    const potTotal = Number(room?.pot) || 0;
    const isFreePlay = potTotal <= 0;
    const paidOut = Number(room?.paidOut) || 0;
    const finished = room?.status === 'finished';
    const modeKey = getModeKey(room?.gameMode);
    const stageList = getStages(room?.gameMode);
    const effectiveView = isHost && viewMode === 'host' ? 'host' : 'player';

    const resultMilestones = useMemo(
        () => ({
            ...(currentGameCode === code ? milestones || {} : {}),
            ...(room?.milestones || {}),
            ...(result?.milestones || {}),
        }),
        [currentGameCode, code, milestones, room?.milestones, result?.milestones]
    );

    /* ------------------------------ Board state ---------------------------- */
    const boardMapping =
        Array.isArray(myPlayer?.boardMapping) && myPlayer.boardMapping.length >= totalSquares
            ? myPlayer.boardMapping
            : null;
    const myMarkedRaw =
        mySocketId && Array.isArray(room?.markedSquares?.[mySocketId])
            ? room.markedSquares[mySocketId]
            : [];
    const myMarkedSet = new Set(myMarkedRaw);
    const calledMasterSet = new Set(calledSquares);

    const localToMaster = (localIndex) => {
        if (boardMapping && boardMapping[localIndex] !== undefined && boardMapping[localIndex] !== null) {
            return boardMapping[localIndex];
        }
        return localIndex;
    };

    const calledLocalSet = new Set();
    for (let i = 0; i < totalSquares; i += 1) {
        if (calledMasterSet.has(localToMaster(i))) calledLocalSet.add(i);
    }
    const effectiveMarked = new Set([...calledLocalSet, ...myMarkedSet]);
    const lineDefs = getBoardLines(gridSize);
    const completedLines = lineDefs.filter((line) =>
        line.positions.every((pos) => effectiveMarked.has(pos))
    );
    const completedCellSet = new Set(completedLines.flatMap((line) => line.positions));
    let localClosest = gridSize;
    lineDefs.forEach((line) => {
        const missing = line.positions.reduce((acc, pos) => acc + (effectiveMarked.has(pos) ? 0 : 1), 0);
        if (missing < localClosest) localClosest = missing;
    });

    /* ------------------------------- Standings ----------------------------- */
    const serverLeaderboard =
        Array.isArray(room?.leaderboard) && room.leaderboard.length > 0 ? room.leaderboard : null;
    const standings = useMemo(() => {
        const source = serverLeaderboard || buildStandings(room, gridSize);
        return source.map(normalizeStanding);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serverLeaderboard, room?.players, room?.calledSquares, gridSize]);

    const myStanding =
        standings.find(
            (s) =>
                (mySocketId && s.playerId === mySocketId) ||
                (myId && (s.id === myId || s.userId === myId)) ||
                (mySocketId && s.id === mySocketId)
        ) || null;
    const serverClosest = myStanding?.closestLineRemaining;
    const closestRemaining =
        typeof serverClosest === 'number' && serverClosest >= 0 ? serverClosest : localClosest;
    const linesCompleted = myStanding ? myStanding.linesCompleted : completedLines.length;
    const oneAway = Boolean(room && room.status === 'playing' && closestRemaining === 1);

    /* ------------------------------- Ledger -------------------------------- */
    const ledgerEntries = useMemo(
        () =>
            Object.entries(resultMilestones)
                .filter(([, milestone]) => milestone && typeof milestone === 'object')
                .map(([key, milestone]) => ({ key, ...milestone }))
                .sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0)),
        [resultMilestones]
    );
    const milestonePayoutSum = ledgerEntries.reduce(
        (acc, milestone) => acc + (Number(milestone.payout) || 0),
        0
    );
    const unallocatedPayout = Math.max(0, paidOut - milestonePayoutSum);

    const winnerId = result?.winnerId ?? room?.winnerId ?? null;
    const winnerName =
        result?.winnerName ||
        room?.winnerName ||
        standings.find((s) => s.isWinner)?.name ||
        null;
    const iAmWinner = Boolean(
        winnerId && (winnerId === myId || winnerId === mySocketId || (user?.id && winnerId === user.id))
    );
    const myPayoutFromMilestones = ledgerEntries.reduce((acc, milestone) => {
        const uid = milestone.userId;
        if (!uid) return acc;
        if (
            uid === myId ||
            uid === mySocketId ||
            (user?.id && uid === user.id) ||
            (myPlayer?.userId && uid === myPlayer.userId)
        ) {
            return acc + (Number(milestone.payout) || 0);
        }
        return acc;
    }, 0);
    const myPayout = myPayoutFromMilestones + (iAmWinner ? unallocatedPayout : 0);

    /* -------------------------------- Timer -------------------------------- */
    const endsAt = Number(room?.endsAt) || 0;
    const hasTimer = room?.status === 'playing' && endsAt > 0;

    useEffect(() => {
        if (!hasTimer) return undefined;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(timer);
    }, [hasTimer, endsAt]);

    const secondsLeft = hasTimer
        ? Math.max(0, Math.ceil((endsAt - now) / 1000))
        : currentGameCode === code
          ? Number(remainingSeconds) || 0
          : 0;

    let timerText;
    let timerColor = 'var(--text-primary)';
    if (finished) {
        timerText = 'Final';
        timerColor = 'var(--text-secondary)';
    } else if (hasTimer || Number(room?.timeLimit) > 0) {
        timerText = formatClock(secondsLeft);
        if (secondsLeft <= 10) timerColor = 'var(--no)';
        else if (secondsLeft < 60) timerColor = 'var(--gold)';
    } else {
        timerText = 'No limit';
        timerColor = 'var(--text-secondary)';
    }

    /* ------------------------- Milestone alert banner ---------------------- */
    const activeRecent =
        recentMilestone && recentMilestone.code === code ? recentMilestone : null;

    useEffect(() => {
        if (!activeRecent) {
            setBannerVisible(false);
            return undefined;
        }
        setBannerVisible(true);
        const timer = setTimeout(() => setBannerVisible(false), 7000);
        return () => clearTimeout(timer);
    }, [activeRecent]);

    const rm = activeRecent?.milestone || null;
    const rmLiveLabel = stageLabelForKey(activeRecent?.milestoneKey || activeRecent?.stage, modeKey);
    const rmLine = rm ? formatLineCode(rm.lineCode) : '';
    const rmSuffix = rmLine && rmLine !== rmLiveLabel ? ` (${rmLine})` : '';

    /* -------------------- Focus / rejoin / error plumbing ------------------ */
    // If this room is in memory but another game is focused, focus it.
    useEffect(() => {
        if (!code) return;
        if (currentGameCode === code) {
            focusRef.current = code;
            return;
        }
        if (activeGamesMap?.[code] && focusRef.current !== code) {
            focusRef.current = code;
            focusGame(code);
        }
    }, [code, currentGameCode, activeGamesMap, focusGame]);

    // Direct URL / refresh: try one silent rejoin so seated players land back in the match.
    useEffect(() => {
        if (room || !isConnected || !user?.id || !code) return;
        if (autoJoinRef.current === code) return;
        autoJoinRef.current = code;
        setJoining(true);
        setJoinError('');
        joinRoom(code, {
            name: user.username || user.name || 'Player',
            id: user.id,
            userId: user.id,
            isGuest: Boolean(user.isGuest),
        });
    }, [room, isConnected, user, code, joinRoom]);

    useEffect(() => {
        if (!joining) return undefined;
        const timer = setTimeout(() => {
            setJoining(false);
            setJoinError('Could not rejoin this match. It may have ended, or your seat is no longer active.');
        }, 6000);
        return () => clearTimeout(timer);
    }, [joining]);

    useEffect(() => {
        if (room) {
            setJoining(false);
            setJoinError('');
        }
    }, [room]);

    useEffect(() => {
        if (!notification || notification.id === lastHandledNotificationId) return;
        lastHandledNotificationId = notification.id;
        if (notification.type === 'error') {
            const message = String(notification.message || 'Something went wrong').replace(/^Error:\s*/i, '');
            toastRef.current.error(message);
            setJoining(false);
            setJoinError(message);
        } else if (notification.type === 'bingo') {
            toastRef.current.info(notification.message);
        }
    }, [notification]);

    // Keep the called-squares tape pinned to the newest call.
    useEffect(() => {
        const el = calledTapeRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [calledCount, code, finished]);

    useEffect(() => {
        if (finished) setConfirmEnd(false);
    }, [finished]);

    /* -------------------------------- Actions ------------------------------ */
    const copyCode = useCallback(async () => {
        if (!code) return;
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            toastRef.current.success('Room code copied');
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
            copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
        } catch {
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
                toastRef.current.success('Room code copied');
                if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
            } catch {
                toastRef.current.error('Could not copy the room code');
            }
        }
    }, [code]);

    const handleManualJoin = useCallback(async () => {
        if (joining || !code) return;
        if (!isConnected) {
            toastRef.current.error('Still connecting to the live server — try again in a moment.');
            return;
        }
        setJoining(true);
        setJoinError('');
        try {
            let activeUser = user;
            if (!activeUser?.id) {
                activeUser = await loginAsGuest();
            }
            if (!activeUser?.id) throw new Error('Could not start a guest session.');
            joinRoom(code, {
                name: activeUser.username || activeUser.name || 'Player',
                id: activeUser.id,
                userId: activeUser.id,
                isGuest: Boolean(activeUser.isGuest),
            });
        } catch (err) {
            setJoining(false);
            setJoinError(err?.message || 'Could not join this match.');
        }
    }, [joining, code, isConnected, user, loginAsGuest, joinRoom]);

    const canAct = Boolean(isConnected && room?.status === 'playing' && myPlayer);

    const handleHostToggleSquare = useCallback(
        (masterIndex) => {
            if (!canAct || !isHost) return;
            hostMarkSquare(code, masterIndex);
        },
        [canAct, isHost, hostMarkSquare, code]
    );

    const handlePlayerSquareClick = useCallback(
        (localIndex) => {
            if (!canAct) return;
            // Passing null as the master index keeps a host's personal daub local (never calls the master square).
            toggleLocalMark(code, localIndex, null);
        },
        [canAct, toggleLocalMark, code]
    );

    const handleCallBingo = useCallback(() => {
        if (!canAct) return;
        callBingo(code);
        toastRef.current.info('Bingo call sent to the room');
    }, [canAct, callBingo, code]);

    const handleReaction = useCallback(
        (reaction) => {
            if (!canAct || !reaction) return;
            sendReaction(code, reaction.id, reaction.emoji);
        },
        [canAct, sendReaction, code]
    );

    const handleConfirmEnd = useCallback(() => {
        if (!isConnected) {
            toastRef.current.error('Still connecting to the live server.');
            return;
        }
        setConfirmEnd(false);
        forceEndGame(code);
        toastRef.current.info('Ending the match and settling the pot…');
    }, [isConnected, forceEndGame, code]);

    const handleBackToRooms = useCallback(() => {
        leaveRoom(code);
        navigate('/rooms');
    }, [leaveRoom, code, navigate]);

    const handleExploreMarkets = useCallback(() => {
        if (room?.status === 'finished') removeFinishedGame(code);
        navigate('/');
    }, [room?.status, removeFinishedGame, code, navigate]);

    const handleGoLobby = useCallback(() => {
        navigate(`/room/${code}`);
    }, [navigate, code]);

    const modeStageCount = stageList.length;
    const firstUnclaimedIdx = stageList.findIndex((stage) => !resultMilestones[stage.key]);
    const claimedCount = stageList.filter((stage) => Boolean(resultMilestones[stage.key])).length;

    /* ---------------------- Settled rows (finished view) ------------------- */
    const settledRows = stageList.map((stage) => ({
        key: stage.key,
        title: stage.label,
        subtitle: `${stage.pct}% of pot`,
        milestone: resultMilestones[stage.key] || null,
    }));
    if (resultMilestones.timeout) {
        settledRows.push({
            key: 'timeout',
            title: 'Time limit settlement',
            subtitle: 'Remaining pot',
            milestone: resultMilestones.timeout,
        });
    }
    if (unallocatedPayout > 0) {
        settledRows.push({
            key: 'finalSettlement',
            title: 'Final settlement',
            subtitle: result?.forced ? 'Ended by host' : 'Remaining pot',
            milestone: { username: winnerName || 'Winner', payout: unallocatedPayout },
        });
    }

    const finalStandings = (
        Array.isArray(result?.leaderboard) && result.leaderboard.length > 0
            ? result.leaderboard
            : serverLeaderboard || buildStandings(room, gridSize)
    ).map(normalizeStanding);

    /* ======================================================================= */
    /* Not seated / rejoining fallback                                         */
    /* ======================================================================= */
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
                                <Radio size={18} strokeWidth={2} aria-hidden="true" />
                            )}
                        </span>
                        <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5">
                            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                Room
                            </span>
                            <span className="font-mono text-[14px] font-semibold tracking-[0.16em] text-[var(--text-primary)]">
                                {code || '—'}
                            </span>
                        </span>
                    </div>

                    <h1 className="mt-4 text-[19px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                        {joining ? 'Rejoining the arena…' : 'Take a seat in this arena'}
                    </h1>
                    <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
                        {joining
                            ? 'Syncing your seat, board and live match state from the room server.'
                            : 'You are not receiving live updates for this match yet. Join the room to follow the board, the standings and the payout ledger.'}
                    </p>

                    {joinError && !joining && (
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
                            onClick={handleManualJoin}
                            disabled={joining || !isConnected || !code}
                            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13.5px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                            style={{ backgroundColor: EMERALD }}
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
                        <button
                            type="button"
                            onClick={() => navigate('/rooms')}
                            className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                            Back to Live Rooms
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    /* ======================================================================= */
    /* Waiting room fallback (direct /play URL before the host starts)         */
    /* ======================================================================= */
    if (room.status === 'waiting') {
        return (
            <div className="mx-auto w-full max-w-md">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-6">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="min-w-0 break-words text-[19px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                            {room.name || `Room ${code}`}
                        </h1>
                        <GameModeBadge mode={room.gameMode} size="sm" />
                    </div>
                    <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
                        This match has not started yet. Head back to the lobby to see the pot rules and the
                        player roster while you wait for the host.
                    </p>
                    <div className="mt-5 flex flex-col gap-2">
                        <button
                            type="button"
                            onClick={handleGoLobby}
                            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-[13.5px] font-semibold text-white transition-[filter] hover:brightness-110"
                            style={{ backgroundColor: EMERALD }}
                        >
                            <ArrowLeft size={15} strokeWidth={2.2} aria-hidden="true" />
                            Go to Lobby
                        </button>
                        <button
                            type="button"
                            onClick={() => navigate('/rooms')}
                            className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                            Back to Live Rooms
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    /* ======================================================================= */
    /* Main arena                                                              */
    /* ======================================================================= */
    const hostName = room.hostName || players.find((p) => p.isHost)?.name || 'Host';

    return (
        <div className="mx-auto w-full max-w-[1380px] space-y-4">
            {/* --------------------------- Top Match Strip -------------------------- */}
            <section
                aria-label="Match status"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2.5 sm:px-4"
            >
                <div className="flex min-w-0 items-center gap-2">
                    <Link
                        to="/rooms"
                        aria-label="Back to Live Rooms"
                        title="Back to Live Rooms"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                        <ArrowLeft size={15} strokeWidth={2.1} aria-hidden="true" />
                    </Link>
                    <h1 className="min-w-0 truncate text-[15px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)] sm:text-[16.5px]">
                        {room.name || `Room ${code}`}
                    </h1>
                    <GameModeBadge mode={room.gameMode} size="sm" />
                    <span
                        className="hidden h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[10.5px] font-semibold uppercase leading-none tracking-[0.06em] sm:inline-flex"
                        style={
                            finished
                                ? {
                                      borderColor: 'var(--border-subtle)',
                                      backgroundColor: 'var(--bg-elevated)',
                                      color: 'var(--text-secondary)',
                                  }
                                : {
                                      borderColor: 'color-mix(in srgb, #00C278 50%, transparent)',
                                      backgroundColor: 'var(--yes-soft)',
                                      color: 'var(--yes)',
                                  }
                        }
                    >
                        {!finished && (
                            <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 animate-pulse rounded-full"
                                style={{ backgroundColor: EMERALD }}
                            />
                        )}
                        {finished ? 'Settled' : 'Live'}
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {/* Countdown */}
                    <span
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[13px] font-semibold tabular-nums"
                        style={{ color: timerColor }}
                        aria-label={`Timer ${timerText}`}
                    >
                        <Clock size={13} strokeWidth={2.1} aria-hidden="true" />
                        {timerText}
                    </span>

                    {/* Total pot (or Free Play label for zero-pot rooms) */}
                    <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] font-semibold text-[var(--text-primary)] tabular-nums">
                        <Coins size={13} strokeWidth={2.1} aria-hidden="true" className="text-[var(--gold)]" />
                        {isFreePlay ? (
                            'Free Play'
                        ) : (
                            <>
                                Pot {formatCoins(potTotal)}
                                <span className="hidden font-normal text-[var(--text-muted)] sm:inline">coins</span>
                            </>
                        )}
                    </span>

                    {/* Copy code */}
                    <button
                        type="button"
                        onClick={copyCode}
                        title="Copy room code"
                        aria-label={`Copy room code ${code}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                        {copied ? (
                            <Check size={13} strokeWidth={2.4} aria-hidden="true" style={{ color: EMERALD }} />
                        ) : (
                            <Copy size={13} strokeWidth={2} aria-hidden="true" />
                        )}
                        <span className="font-mono tracking-[0.14em] text-[var(--text-primary)]">{code}</span>
                    </button>

                    {/* Host / player view toggle */}
                    {isHost && !finished && (
                        <div
                            role="group"
                            aria-label="Board view"
                            className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
                        >
                            <button
                                type="button"
                                onClick={() => setViewMode('host')}
                                aria-pressed={viewMode === 'host'}
                                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors ${
                                    viewMode === 'host'
                                        ? 'bg-[var(--bg-card)] text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                Host Control
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode('player')}
                                aria-pressed={viewMode === 'player'}
                                className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium transition-colors ${
                                    viewMode === 'player'
                                        ? 'bg-[var(--bg-card)] text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]'
                                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                My Board
                            </button>
                        </div>
                    )}

                    {/* Host End Match (2-step inline) */}
                    {isHost && !finished && (
                        confirmEnd ? (
                            <span className="inline-flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={handleConfirmEnd}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-semibold text-white transition-[filter] hover:brightness-110"
                                    style={{ backgroundColor: 'var(--no)' }}
                                >
                                    <StopCircle size={13} strokeWidth={2.2} aria-hidden="true" />
                                    Confirm End
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmEnd(false)}
                                    className="inline-flex h-8 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                >
                                    Cancel
                                </button>
                            </span>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setConfirmEnd(true)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-[12px] font-semibold transition-colors hover:border-[var(--border-strong)]"
                                style={{ color: 'var(--no)' }}
                            >
                                <StopCircle size={13} strokeWidth={2.2} aria-hidden="true" />
                                End Match
                            </button>
                        )
                    )}
                </div>
            </section>

            {finished ? (
                /* ======================= Match Settled Card ======================= */
                <section
                    aria-label="Match settled"
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]"
                >
                    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-4 sm:px-5">
                        <div className="min-w-0">
                            <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                Match settled
                            </p>
                            <h2 className="mt-1.5 break-words text-[20px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)] sm:text-[23px]">
                                {winnerName ? `${winnerName} wins room ${code}` : `Room ${code} settled`}
                            </h2>
                            <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
                                {formatReason(result?.reason || room.winReason)}
                            </p>
                        </div>

                        <div className="flex shrink-0 items-stretch gap-2">
                            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-right">
                                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                    Total pot
                                </p>
                                <p className="mt-0.5 text-[15px] font-semibold leading-tight text-[var(--text-primary)] tabular-nums">
                                    {isFreePlay ? 'Free Play' : `${formatCoins(result?.pot ?? potTotal)} coins`}
                                </p>
                            </div>
                            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-right">
                                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                    Paid out
                                </p>
                                <p
                                    className="mt-0.5 text-[15px] font-semibold leading-tight tabular-nums"
                                    style={{ color: EMERALD }}
                                >
                                    {isFreePlay ? 'Free Play' : `${formatCoins(result?.paidOut ?? paidOut)} coins`}
                                </p>
                            </div>
                        </div>
                    </header>

                    <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-2">
                        {/* Stage winners */}
                        <div className="min-w-0">
                            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                <Award size={13} strokeWidth={2.1} aria-hidden="true" />
                                Stage winners &amp; payouts
                            </h3>
                            <ul className="mt-3 space-y-2">
                                {settledRows.map((row) => {
                                    const claimed = Boolean(row.milestone);
                                    const milestone = row.milestone || {};
                                    const lineText = formatLineCode(milestone.lineCode);
                                    const suffix =
                                        lineText && lineText !== row.title && lineText !== 'Time Limit'
                                            ? ` · ${lineText}`
                                            : '';
                                    return (
                                        <li
                                            key={row.key}
                                            className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
                                            style={{
                                                borderColor: claimed
                                                    ? 'color-mix(in srgb, #00C278 50%, transparent)'
                                                    : 'var(--border-subtle)',
                                                backgroundColor: claimed ? 'var(--yes-soft)' : 'var(--bg-elevated)',
                                            }}
                                        >
                                            <div className="min-w-0">
                                                <p className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                                                    {row.title}
                                                    <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                                                        {row.subtitle}
                                                    </span>
                                                </p>
                                                <p className="mt-0.5 truncate text-[12px] text-[var(--text-secondary)]">
                                                    {claimed
                                                        ? `Claimed by ${milestone.username || 'Player'}${suffix}`
                                                        : 'Not claimed'}
                                                </p>
                                            </div>
                                            <span
                                                className="shrink-0 text-[13px] font-semibold tabular-nums"
                                                style={{ color: claimed ? EMERALD : 'var(--text-muted)' }}
                                            >
                                                {claimed
                                                    ? isFreePlay
                                                        ? 'Free Play'
                                                        : `+${formatCoins(milestone.payout)} coins`
                                                    : '—'}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>

                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
                                <span className="text-[12.5px] text-[var(--text-secondary)]">Your payout</span>
                                <span
                                    className="text-[13px] font-semibold tabular-nums"
                                    style={{ color: myPayout > 0 ? EMERALD : 'var(--text-secondary)' }}
                                >
                                    {myPayout > 0
                                        ? `+${formatCoins(myPayout)} coins credited`
                                        : 'No payout in this match'}
                                </span>
                            </div>
                        </div>

                        {/* Final standings */}
                        <div className="min-w-0">
                            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                <Trophy size={13} strokeWidth={2.1} aria-hidden="true" />
                                Final standings
                            </h3>
                            {finalStandings.length === 0 ? (
                                <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                                    No standings were recorded for this match.
                                </p>
                            ) : (
                                <ol className="mt-3 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-subtle)]">
                                    {finalStandings.map((standing, index) => {
                                        const isMe =
                                            (mySocketId && standing.playerId === mySocketId) ||
                                            (myId && (standing.id === myId || standing.userId === myId)) ||
                                            (user?.id && standing.userId === user.id);
                                        const isChampion =
                                            standing.isWinner ||
                                            (winnerId &&
                                                (winnerId === standing.id ||
                                                    winnerId === standing.userId ||
                                                    winnerId === standing.playerId));
                                        return (
                                            <li
                                                key={standing.key}
                                                className="flex items-center gap-2.5 px-3 py-2.5"
                                                style={{
                                                    backgroundColor: isMe ? 'var(--bg-elevated)' : 'var(--bg-card)',
                                                }}
                                            >
                                                <span
                                                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-semibold tabular-nums"
                                                    style={
                                                        isChampion
                                                            ? {
                                                                  borderColor: 'var(--gold)',
                                                                  backgroundColor:
                                                                      'color-mix(in srgb, var(--gold) 14%, transparent)',
                                                                  color: 'var(--gold)',
                                                              }
                                                            : {
                                                                  borderColor: 'var(--border-subtle)',
                                                                  backgroundColor: 'var(--bg-elevated)',
                                                                  color: 'var(--text-secondary)',
                                                              }
                                                    }
                                                >
                                                    {index + 1}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                    <p className="flex items-center gap-1.5 truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                                                        <span className="truncate">{standing.name}</span>
                                                        {isMe && (
                                                            <span className="shrink-0 text-[10.5px] font-normal text-[var(--text-muted)]">
                                                                (you)
                                                            </span>
                                                        )}
                                                        {isChampion && (
                                                            <Crown
                                                                size={11}
                                                                strokeWidth={2.2}
                                                                aria-label="Winner"
                                                                className="shrink-0 text-[var(--gold)]"
                                                            />
                                                        )}
                                                    </p>
                                                    {standing.isHost && (
                                                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                                            Host
                                                        </p>
                                                    )}
                                                </div>
                                                <div className="flex shrink-0 items-center gap-3 text-right tabular-nums">
                                                    <MeterRow
                                                        label="Lines"
                                                        value={standing.linesCompleted}
                                                        tone={standing.linesCompleted > 0 ? 'yes' : 'primary'}
                                                    />
                                                    <MeterRow label="Marked" value={standing.markedCount} />
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            )}
                        </div>
                    </div>

                    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-4 py-3.5 sm:px-5">
                        <p className="text-[11.5px] text-[var(--text-muted)]">
                            Coin payouts are credited to player wallets automatically the moment each stage settles.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={handleBackToRooms}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]"
                            >
                                <ArrowLeft size={14} strokeWidth={2.2} aria-hidden="true" />
                                Back to Live Rooms
                            </button>
                            <button
                                type="button"
                                onClick={handleExploreMarkets}
                                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110"
                            >
                                Explore Markets
                                <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />
                            </button>
                        </div>
                    </footer>
                </section>
            ) : (
                <>
                    {/* ---------------------- Milestone Alert Banner ------------------ */}
                    {bannerVisible && activeRecent && rm && (
                        <div
                            role="status"
                            aria-live="polite"
                            className="flex items-start justify-between gap-3 rounded-xl border px-4 py-3"
                            style={{
                                borderColor: 'color-mix(in srgb, #00C278 50%, transparent)',
                                backgroundColor: 'var(--yes-soft)',
                            }}
                        >
                            <div className="flex min-w-0 items-start gap-2.5">
                                <span
                                    className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                                    style={{ backgroundColor: EMERALD, color: '#FFFFFF' }}
                                >
                                    <Award size={15} strokeWidth={2.2} aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                    <p
                                        className="text-[10.5px] font-semibold uppercase tracking-[0.1em]"
                                        style={{ color: EMERALD }}
                                    >
                                        {isFreePlay ? 'Milestone unlocked' : 'Payout credited'}
                                    </p>
                                    <p className="mt-0.5 text-[13.5px] font-semibold leading-5 text-[var(--text-primary)]">
                                        Milestone Unlocked: {rm.username || 'A player'} hit {rmLiveLabel}
                                        {rmSuffix} —{' '}
                                        <span className="tabular-nums" style={{ color: EMERALD }}>
                                            {isFreePlay
                                                ? 'Free Play'
                                                : `+${formatCoins(rm.payout)} coins`}
                                        </span>
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setBannerVisible(false)}
                                aria-label="Dismiss milestone alert"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]"
                            >
                                <X size={14} strokeWidth={2.2} aria-hidden="true" />
                            </button>
                        </div>
                    )}

                    {/* --------------------- Progressive Milestone Tracker ----------- */}
                    <section
                        aria-label="Payout stages"
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 sm:p-4"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                    Payout stages
                                </h2>
                                <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                                    {claimedCount} of {modeStageCount} claimed
                                </span>
                            </div>
                            <span className="text-[11.5px] text-[var(--text-muted)]">
                                {isFreePlay
                                    ? 'Free Play'
                                    : `Pot ${formatCoins(potTotal)} coins · Paid out ${formatCoins(paidOut)} coins`}
                            </span>
                        </div>

                        <ol className="mt-3 grid grid-cols-1 gap-2 sm:auto-cols-fr sm:grid-flow-col">
                            {stageList.map((stage, index) => {
                                const milestone = resultMilestones[stage.key];
                                const isClaimed = Boolean(milestone);
                                const isOpen = !isClaimed && index === firstUnclaimedIdx;
                                const estimate = Math.floor((potTotal * stage.pct) / 100);
                                return (
                                    <li
                                        key={stage.key}
                                        className="rounded-lg border px-3 py-2.5"
                                        style={{
                                            borderColor: isClaimed
                                                ? 'color-mix(in srgb, #00C278 50%, transparent)'
                                                : 'var(--border-subtle)',
                                            backgroundColor: isClaimed ? 'var(--yes-soft)' : 'var(--bg-elevated)',
                                            opacity: !isClaimed && !isOpen ? 0.82 : 1,
                                        }}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                                Stage {index + 1}
                                            </span>
                                            <span className="text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                                                {stage.pct}%
                                            </span>
                                        </div>
                                        <p className="mt-1 truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                            {stage.label}
                                        </p>
                                        {isClaimed ? (
                                            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px]">
                                                <span
                                                    className="inline-flex items-center gap-1 font-medium"
                                                    style={{ color: EMERALD }}
                                                >
                                                    <CheckCircle2 size={12} strokeWidth={2.2} aria-hidden="true" />
                                                    Claimed by {milestone.username || 'Player'}
                                                </span>
                                                <span
                                                    className="font-semibold tabular-nums"
                                                    style={{ color: EMERALD }}
                                                >
                                                    {isFreePlay
                                                        ? '(Free Play)'
                                                        : `(+${formatCoins(milestone.payout)} coins)`}
                                                </span>
                                            </p>
                                        ) : (
                                            <p className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-[var(--text-muted)] tabular-nums">
                                                {isOpen ? (
                                                    <>
                                                        <Unlock size={12} strokeWidth={2.1} aria-hidden="true" />
                                                        {isFreePlay
                                                            ? 'Open · Free Play'
                                                            : `Open · ${formatCoins(estimate)} coins`}
                                                    </>
                                                ) : (
                                                    <>
                                                        <Lock size={12} strokeWidth={2.1} aria-hidden="true" />
                                                        Locked · unlocks after Stage {index}
                                                    </>
                                                )}
                                            </p>
                                        )}
                                    </li>
                                );
                            })}
                        </ol>

                        {resultMilestones.timeout && (
                            <p className="mt-2.5 text-[12px] text-[var(--text-secondary)]">
                                Time limit settlement:{' '}
                                <span className="font-semibold text-[var(--text-primary)]">
                                    {resultMilestones.timeout.username || 'Top standing'}
                                </span>{' '}
                                received{' '}
                                {isFreePlay ? (
                                    <span className="font-semibold" style={{ color: EMERALD }}>
                                        Free Play
                                    </span>
                                ) : (
                                    <span className="font-semibold tabular-nums" style={{ color: EMERALD }}>
                                        +{formatCoins(resultMilestones.timeout.payout)} coins
                                    </span>
                                )}
                                .
                            </p>
                        )}
                    </section>

                    {/* ------------------------ 2-column arena ---------------------- */}
                    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
                        {/* ---------------------------- Left ------------------------ */}
                        <div className="min-w-0 space-y-4">
                            <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 sm:p-4">
                                <header className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <h2 className="text-[14px] font-semibold leading-tight text-[var(--text-primary)]">
                                            {effectiveView === 'host' ? 'Host Control Board' : 'Your Board'}
                                        </h2>
                                        <p className="mt-0.5 text-[12px] leading-4 text-[var(--text-muted)]">
                                            {effectiveView === 'host'
                                                ? 'Click any square to call or un-call it live for every player in the room.'
                                                : `${calledCount} of ${totalSquares} squares called by the host${
                                                      myPlayer ? '' : ' · viewing master order'
                                                  }`}
                                        </p>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {effectiveView === 'player' && oneAway && (
                                            <span
                                                className="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold leading-none"
                                                style={{
                                                    borderColor: 'var(--gold)',
                                                    backgroundColor:
                                                        'color-mix(in srgb, var(--gold) 14%, transparent)',
                                                    color: 'var(--gold)',
                                                }}
                                            >
                                                <Target size={12} strokeWidth={2.2} aria-hidden="true" />
                                                1 away from Line!
                                            </span>
                                        )}
                                        {effectiveView === 'player' && !oneAway && linesCompleted > 0 && (
                                            <span
                                                className="inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold leading-none"
                                                style={{
                                                    borderColor: 'color-mix(in srgb, #00C278 50%, transparent)',
                                                    backgroundColor: 'var(--yes-soft)',
                                                    color: EMERALD,
                                                }}
                                            >
                                                <CheckCircle2 size={12} strokeWidth={2.2} aria-hidden="true" />
                                                {linesCompleted} {linesCompleted === 1 ? 'line' : 'lines'} complete
                                            </span>
                                        )}
                                        {effectiveView === 'player' && myMarkedSet.size > 0 && !oneAway && linesCompleted === 0 && (
                                            <span className="inline-flex h-6 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                                                {effectiveMarked.size} / {totalSquares} marked
                                            </span>
                                        )}
                                    </div>
                                </header>

                                {/* Board grid */}
                                {effectiveView === 'host' ? (
                                    <div
                                        className="mx-auto mt-3 grid max-w-[540px] gap-1.5 sm:gap-2"
                                        style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                                        role="group"
                                        aria-label="Host call board"
                                    >
                                        {Array.from({ length: totalSquares }).map((_, masterIndex) => {
                                            const callOrder = calledSquares.indexOf(masterIndex);
                                            const isCalled = callOrder !== -1;
                                            const label = items[masterIndex] ?? `Square ${masterIndex + 1}`;
                                            return (
                                                <button
                                                    key={masterIndex}
                                                    type="button"
                                                    onClick={() => handleHostToggleSquare(masterIndex)}
                                                    disabled={!canAct || !isHost}
                                                    aria-pressed={isCalled}
                                                    aria-label={`${label}${isCalled ? `, called #${callOrder + 1}` : ', not called'}`}
                                                    className="relative flex aspect-square min-h-[62px] w-full flex-col items-center justify-center rounded-lg border p-1.5 text-center text-[11px] font-medium leading-tight transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed sm:text-[12.5px]"
                                                    style={
                                                        isCalled
                                                            ? {
                                                                  backgroundColor: EMERALD,
                                                                  borderColor: EMERALD,
                                                                  color: '#FFFFFF',
                                                              }
                                                            : {
                                                                  backgroundColor: 'var(--bg-elevated)',
                                                                  borderColor: 'var(--border-subtle)',
                                                                  color: 'var(--text-primary)',
                                                              }
                                                    }
                                                >
                                                    {isCalled && (
                                                        <>
                                                            <span
                                                                className="absolute left-1 top-1 inline-flex h-4 min-w-[18px] items-center justify-center rounded px-1 text-[9.5px] font-semibold tabular-nums"
                                                                style={{
                                                                    backgroundColor: 'rgba(0, 0, 0, 0.28)',
                                                                    color: '#FFFFFF',
                                                                }}
                                                            >
                                                                #{callOrder + 1}
                                                            </span>
                                                            <Check
                                                                size={13}
                                                                strokeWidth={2.4}
                                                                aria-hidden="true"
                                                                className="absolute right-1 top-1 opacity-85"
                                                            />
                                                        </>
                                                    )}
                                                    <span className="line-clamp-4 break-words px-0.5">{label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div
                                        className="mx-auto mt-3 grid max-w-[540px] gap-1.5 sm:gap-2"
                                        style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                                        role="group"
                                        aria-label="Your bingo board"
                                    >
                                        {Array.from({ length: totalSquares }).map((_, localIndex) => {
                                            const masterIndex = localToMaster(localIndex);
                                            const label = items[masterIndex] ?? `Square ${masterIndex + 1}`;
                                            const isCalled = calledMasterSet.has(masterIndex);
                                            const isPersonalDaub = !isCalled && myMarkedSet.has(localIndex);
                                            const isMarked = isCalled || isPersonalDaub;
                                            const isInCompletedLine = completedCellSet.has(localIndex);

                                            let cellStyle;
                                            if (isCalled) {
                                                cellStyle = {
                                                    backgroundColor: EMERALD,
                                                    borderColor: EMERALD,
                                                    color: '#FFFFFF',
                                                };
                                            } else if (isPersonalDaub) {
                                                cellStyle = {
                                                    backgroundColor: 'var(--yes-soft)',
                                                    borderColor: EMERALD,
                                                    color: 'var(--yes)',
                                                };
                                            } else {
                                                cellStyle = {
                                                    backgroundColor: 'var(--bg-elevated)',
                                                    borderColor: 'var(--border-subtle)',
                                                    color: 'var(--text-primary)',
                                                };
                                            }
                                            if (isInCompletedLine) {
                                                cellStyle = { ...cellStyle, boxShadow: `0 0 0 2px ${EMERALD}` };
                                            }

                                            return (
                                                <button
                                                    key={localIndex}
                                                    type="button"
                                                    onClick={() => handlePlayerSquareClick(localIndex)}
                                                    disabled={!canAct}
                                                    aria-pressed={isMarked}
                                                    aria-label={`${label}${isCalled ? ', called' : isPersonalDaub ? ', daubed' : ''}${isInCompletedLine ? ', completed line' : ''}`}
                                                    className="relative flex aspect-square min-h-[62px] w-full flex-col items-center justify-center rounded-lg border p-1.5 text-center text-[11px] font-medium leading-tight transition-[filter] hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed sm:text-[12.5px]"
                                                    style={cellStyle}
                                                >
                                                    {isMarked && (
                                                        <Check
                                                            size={13}
                                                            strokeWidth={2.4}
                                                            aria-hidden="true"
                                                            className={`absolute right-1 top-1 ${
                                                                isCalled ? 'opacity-85' : ''
                                                            }`}
                                                        />
                                                    )}
                                                    <span className="line-clamp-4 break-words px-0.5">{label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Legend */}
                                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                                    <span className="inline-flex items-center gap-1.5">
                                        <span
                                            aria-hidden="true"
                                            className="h-2.5 w-2.5 rounded-sm"
                                            style={{ backgroundColor: EMERALD }}
                                        />
                                        Called by host
                                    </span>
                                    {effectiveView === 'player' && (
                                        <>
                                            <span className="inline-flex items-center gap-1.5">
                                                <span
                                                    aria-hidden="true"
                                                    className="h-2.5 w-2.5 rounded-sm border"
                                                    style={{
                                                        backgroundColor: 'var(--yes-soft)',
                                                        borderColor: EMERALD,
                                                    }}
                                                />
                                                Your daub
                                            </span>
                                            <span className="inline-flex items-center gap-1.5">
                                                <span
                                                    aria-hidden="true"
                                                    className="h-2.5 w-2.5 rounded-sm border"
                                                    style={{ borderColor: EMERALD, boxShadow: `0 0 0 1px ${EMERALD}` }}
                                                />
                                                Completed line
                                            </span>
                                        </>
                                    )}
                                    {effectiveView === 'player' && (
                                        <span className="ml-auto hidden sm:inline">
                                            Tap a square to daub it on your own board.
                                        </span>
                                    )}
                                </div>

                                {/* Reactions + Call Bingo */}
                                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="mr-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                            React
                                        </span>
                                        {QUICK_REACTIONS.map((reaction) => {
                                            const Icon = reaction.Icon;
                                            return (
                                                <button
                                                    key={reaction.id}
                                                    type="button"
                                                    onClick={() => handleReaction(reaction)}
                                                    disabled={!canAct}
                                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    <Icon size={13} strokeWidth={2.1} aria-hidden="true" />
                                                    {reaction.label}
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={handleCallBingo}
                                        disabled={!canAct}
                                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                                        style={{ backgroundColor: EMERALD }}
                                    >
                                        <Trophy size={14} strokeWidth={2.2} aria-hidden="true" />
                                        Call Bingo
                                    </button>
                                </div>

                                {!isConnected && (
                                    <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[var(--gold)]">
                                        <WifiOff size={13} strokeWidth={2.1} aria-hidden="true" />
                                        Reconnecting to the live server — board actions are paused.
                                    </p>
                                )}
                            </section>
                        </div>

                        {/* ---------------------------- Right ----------------------- */}
                        <aside className="min-w-0 space-y-4">
                            {/* Live standings */}
                            <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                                <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                                    <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                        <Users size={13} strokeWidth={2.1} aria-hidden="true" />
                                        Live Standings
                                    </h2>
                                    <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                                        {standings.length} {standings.length === 1 ? 'player' : 'players'}
                                    </span>
                                </header>

                                {standings.length === 0 ? (
                                    <p className="px-4 py-4 text-[12.5px] text-[var(--text-muted)]">
                                        No seated players yet.
                                    </p>
                                ) : (
                                    <ol className="divide-y divide-[var(--border-subtle)]">
                                        {standings.map((standing, index) => {
                                            const isMe =
                                                (mySocketId && standing.playerId === mySocketId) ||
                                                (myId && (standing.id === myId || standing.userId === myId)) ||
                                                (user?.id && standing.userId === user.id);
                                            const isAway = standing.closestLineRemaining === 1;
                                            return (
                                                <li
                                                    key={standing.key}
                                                    className="flex items-center gap-2.5 px-4 py-2.5"
                                                    style={{
                                                        backgroundColor: isMe
                                                            ? 'var(--bg-elevated)'
                                                            : undefined,
                                                    }}
                                                >
                                                    <span
                                                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-semibold tabular-nums"
                                                        style={
                                                            index === 0 && (standing.linesCompleted > 0 || standing.markedCount > 0)
                                                                ? {
                                                                      borderColor: EMERALD,
                                                                      backgroundColor:
                                                                          'color-mix(in srgb, #00C278 14%, transparent)',
                                                                      color: EMERALD,
                                                                  }
                                                                : {
                                                                      borderColor: 'var(--border-subtle)',
                                                                      backgroundColor: 'var(--bg-card)',
                                                                      color: 'var(--text-secondary)',
                                                                  }
                                                        }
                                                    >
                                                        {index + 1}
                                                    </span>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
                                                            <span className="truncate">{standing.name}</span>
                                                            {isMe && (
                                                                <span className="shrink-0 text-[10.5px] font-normal text-[var(--text-muted)]">
                                                                    (you)
                                                                </span>
                                                            )}
                                                            {standing.isHost && (
                                                                <Crown
                                                                    size={11}
                                                                    strokeWidth={2.2}
                                                                    aria-label="Host"
                                                                    className="shrink-0 text-[var(--gold)]"
                                                                />
                                                            )}
                                                        </p>
                                                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                                                            <span>
                                                                {standing.linesCompleted}{' '}
                                                                {standing.linesCompleted === 1 ? 'line' : 'lines'}
                                                            </span>
                                                            <span aria-hidden="true">·</span>
                                                            <span>{standing.markedCount} marked</span>
                                                        </p>
                                                    </div>
                                                    {isAway && (
                                                        <span
                                                            className="inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-[0.04em]"
                                                            style={{
                                                                borderColor: 'var(--gold)',
                                                                backgroundColor:
                                                                    'color-mix(in srgb, var(--gold) 14%, transparent)',
                                                                color: 'var(--gold)',
                                                            }}
                                                        >
                                                            1 away
                                                        </span>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ol>
                                )}
                            </section>

                            {/* Milestone & payout ledger */}
                            <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                                <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                                    <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                        <Award size={13} strokeWidth={2.1} aria-hidden="true" />
                                        Milestone &amp; Payout Ledger
                                    </h2>
                                    <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                        {isFreePlay
                                            ? 'Free Play'
                                            : `Paid ${formatCoins(paidOut)} / Pot ${formatCoins(potTotal)} coins`}
                                    </span>
                                </header>

                                {ledgerEntries.length === 0 ? (
                                    <p className="px-4 py-4 text-[12.5px] leading-5 text-[var(--text-muted)]">
                                        No milestones claimed yet. Stage payouts are recorded here the instant
                                        they unlock.
                                    </p>
                                ) : (
                                    <ul className="divide-y divide-[var(--border-subtle)]">
                                        {ledgerEntries.map((milestone, index) => {
                                            const label =
                                                milestone.key === 'timeout'
                                                    ? 'Time limit settlement'
                                                    : stageLabelForKey(milestone.key, modeKey);
                                            const lineText = formatLineCode(milestone.lineCode);
                                            const suffix =
                                                lineText && lineText !== label && lineText !== 'Time Limit'
                                                    ? ` · ${lineText}`
                                                    : '';
                                            return (
                                                <li
                                                    key={`${milestone.key}-${milestone.timestamp || index}`}
                                                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                                                            {label}
                                                            {suffix}
                                                        </p>
                                                        <p className="mt-0.5 truncate text-[11.5px] text-[var(--text-secondary)]">
                                                            {milestone.username || 'Player'}
                                                        </p>
                                                    </div>
                                                    <span
                                                        className="shrink-0 text-[12.5px] font-semibold tabular-nums"
                                                        style={{ color: EMERALD }}
                                                    >
                                                        {isFreePlay
                                                            ? 'Free Play'
                                                            : `+${formatCoins(milestone.payout)} coins`}
                                                    </span>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </section>

                            {/* Called squares tape */}
                            <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                                <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                                    <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                                        <Radio size={13} strokeWidth={2.1} aria-hidden="true" />
                                        Called Squares
                                    </h2>
                                    <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                                        {calledCount} / {totalSquares} called
                                    </span>
                                </header>

                                {calledSquares.length === 0 ? (
                                    <p className="px-4 py-4 text-[12.5px] leading-5 text-[var(--text-muted)]">
                                        No squares called yet.
                                        {effectiveView === 'player'
                                            ? ' Host calls appear here in order; your personal daubs stay private to your board.'
                                            : ' Click a square on the host board to make the first call.'}
                                    </p>
                                ) : (
                                    <ol
                                        ref={calledTapeRef}
                                        className="max-h-56 divide-y divide-[var(--border-subtle)] overflow-y-auto"
                                    >
                                        {calledSquares.map((masterIndex, index) => (
                                            <li
                                                key={`${masterIndex}-${index}`}
                                                className="flex items-center gap-2.5 px-4 py-2"
                                            >
                                                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10.5px] font-semibold text-[var(--text-secondary)] tabular-nums">
                                                    {index + 1}
                                                </span>
                                                <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--text-primary)]">
                                                    {items[masterIndex] ?? `Square ${masterIndex + 1}`}
                                                </span>
                                            </li>
                                        ))}
                                    </ol>
                                )}
                            </section>
                        </aside>
                    </div>
                </>
            )}

            {/* Room metadata footnote */}
            <p className="text-[11.5px] text-[var(--text-muted)]">
                Room {code} · hosted by {hostName} · {players.length}{' '}
                {players.length === 1 ? 'player' : 'players'} ·{' '}
                {gridSize}×{gridSize} grid
            </p>

            <ReactionContainer />
        </div>
    );
}
