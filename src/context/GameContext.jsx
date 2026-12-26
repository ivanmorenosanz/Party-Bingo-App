import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { io } from 'socket.io-client';
import { API_ORIGIN } from '../api/client';

const GameContext = createContext(null);

// Single shared Socket.IO connection to the backend
const socket = io(API_ORIGIN, {
    withCredentials: true,
    autoConnect: true,
    reconnection: true,
});

function calcRemainingSeconds(room) {
    if (!room || room.status !== 'playing' || !room.endsAt) return 0;
    const remainingMs = Number(room.endsAt) - Date.now();
    if (!Number.isFinite(remainingMs)) return 0;
    return Math.max(0, Math.ceil(remainingMs / 1000));
}

export function GameProvider({ children }) {
    // Multi-room state: Map of code -> room state
    const [activeGames, setActiveGames] = useState({});
    const [currentGameCode, setCurrentGameCode] = useState(null);
    const [isConnected, setIsConnected] = useState(socket.connected);
    const [gameResult, setGameResult] = useState(null);
    const [notification, setNotification] = useState(null);
    const [milestones, setMilestones] = useState({});
    const [remainingSeconds, setRemainingSeconds] = useState(0);
    const [recentMilestone, setRecentMilestone] = useState(null);

    const activeGamesRef = useRef(activeGames);
    const currentGameCodeRef = useRef(currentGameCode);
    const notificationTimerRef = useRef(null);

    useEffect(() => {
        activeGamesRef.current = activeGames;
    }, [activeGames]);

    useEffect(() => {
        currentGameCodeRef.current = currentGameCode;
    }, [currentGameCode]);

    useEffect(() => {
        const showNotification = (notif) => {
            if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
            setNotification(notif);
            notificationTimerRef.current = setTimeout(() => {
                setNotification((current) => (current && current.id === notif.id ? null : current));
                notificationTimerRef.current = null;
            }, notif.duration || 4000);
        };

        const upsertRoom = (room) => {
            if (!room || !room.code) return;
            const code = room.code;
            setActiveGames((prev) => {
                const prevRoom = prev[code] || {};
                const merged = { ...prevRoom, ...room };
                if (!room.contributionProgress && prevRoom.contributionProgress) {
                    merged.contributionProgress = prevRoom.contributionProgress;
                }
                return { ...prev, [code]: merged };
            });
        };

        const focusRoom = (room) => {
            if (!room || !room.code) return;
            currentGameCodeRef.current = room.code;
            setCurrentGameCode(room.code);
            setMilestones(room.milestones || {});
            setRecentMilestone(null);
            setRemainingSeconds(calcRemainingSeconds(room));
        };

        function onConnect() {
            setIsConnected(true);
        }

        function onDisconnect() {
            setIsConnected(false);
        }

        function onConnectError() {
            setIsConnected(false);
        }

        function onRoomCreated(room) {
            if (!room?.code) return;
            upsertRoom(room);
            focusRoom(room);
            setGameResult(null);
        }

        function onRoomJoined(room) {
            if (!room?.code) return;
            upsertRoom(room);
            focusRoom(room);
            setGameResult(null);
        }

        function onRoomUpdated(room) {
            if (!room?.code) return;
            upsertRoom(room);
            if (room.code === currentGameCodeRef.current) {
                if (room.milestones) setMilestones(room.milestones);
                if (room.status === 'finished') setRemainingSeconds(0);
                else setRemainingSeconds(calcRemainingSeconds(room));
            }
        }

        function onRoomState(room) {
            if (!room?.code) return;
            upsertRoom(room);
            if (room.code === currentGameCodeRef.current) {
                setMilestones(room.milestones || {});
                setRemainingSeconds(calcRemainingSeconds(room));
            }
        }

        function onGameStarted(room) {
            if (!room?.code) return;
            upsertRoom(room);
            if (!currentGameCodeRef.current) {
                currentGameCodeRef.current = room.code;
                setCurrentGameCode(room.code);
            }
            if (room.code === currentGameCodeRef.current) {
                setGameResult(null);
                setMilestones(room.milestones || {});
                setRecentMilestone(null);
                setRemainingSeconds(calcRemainingSeconds(room));
            }
        }

        function onBoardsGenerated(room) {
            if (!room?.code) return;
            upsertRoom(room);
            if (room.code === currentGameCodeRef.current) {
                setMilestones(room.milestones || {});
                setRemainingSeconds(calcRemainingSeconds(room));
            }
        }

        function onContributionUpdated(data) {
            if (!data) return;
            setActiveGames((prev) => {
                let changed = false;
                const updated = { ...prev };
                Object.keys(updated).forEach((code) => {
                    const game = updated[code];
                    const isCrowdPool =
                        game.gameMode === 'crowd_shuffle' ||
                        game.status === 'collecting' ||
                        (game.status === 'waiting' && game.gameMode === 'crowd_shuffle');
                    if (!isCrowdPool) return;
                    changed = true;
                    updated[code] = {
                        ...game,
                        contributionProgress: data,
                        contributions: data.contributions || game.contributions || {},
                        crowdSquares: data.submittedSquares || game.crowdSquares || [],
                        crowdSquaresCount: data.totalSquares ?? game.crowdSquaresCount ?? 0,
                    };
                });
                return changed ? updated : prev;
            });
        }

        function onMilestoneReached(data) {
            if (!data) return;
            const key = data.milestoneKey || data.stage || 'milestone';
            setMilestones((prev) => ({
                ...prev,
                ...(key ? { [key]: data.milestone } : {}),
            }));
            setRecentMilestone({
                ...data,
                milestoneKey: key,
                receivedAt: Date.now(),
            });
            if (data.code) {
                setActiveGames((prev) => {
                    const game = prev[data.code];
                    if (!game) return prev;
                    return {
                        ...prev,
                        [data.code]: {
                            ...game,
                            milestones: {
                                ...(game.milestones || {}),
                                ...(key ? { [key]: data.milestone } : {}),
                            },
                            pot: data.pot ?? game.pot,
                            paidOut: data.paidOut ?? game.paidOut,
                            status: data.gameEnds ? 'finished' : game.status,
                        },
                    };
                });
            }
        }

        function handleGameOver(payload) {
            if (!payload) return;
            const code = payload.code || currentGameCodeRef.current;
            const result = { ...payload, code };
            setGameResult(result);

            if (code) {
                setActiveGames((prev) => {
                    const game = prev[code];
                    if (!game) return prev;
                    return {
                        ...prev,
                        [code]: {
                            ...game,
                            status: 'finished',
                            winnerId: payload.winnerId ?? game.winnerId,
                            winnerName: payload.winnerName ?? game.winnerName,
                            winReason: payload.reason ?? game.winReason,
                            leaderboard: payload.leaderboard || game.leaderboard,
                            milestones: payload.milestones || game.milestones,
                            prizeAmount: payload.prizeAmount ?? game.prizeAmount,
                            paidOut: payload.paidOut ?? game.paidOut,
                            pot: payload.pot ?? game.pot,
                        },
                    };
                });
            }

            if (!currentGameCodeRef.current || code === currentGameCodeRef.current) {
                if (payload.milestones) setMilestones(payload.milestones);
                setRemainingSeconds(0);
            }
        }

        function onTimerTick(data) {
            if (!data) return;
            if (!currentGameCodeRef.current || data.code === currentGameCodeRef.current) {
                const ms = Math.max(0, Number(data.remainingMs) || 0);
                setRemainingSeconds(Math.ceil(ms / 1000));
            }
            if (data.code) {
                setActiveGames((prev) => {
                    const game = prev[data.code];
                    if (!game) return prev;
                    return {
                        ...prev,
                        [data.code]: {
                            ...game,
                            endsAt: data.endsAt ?? game.endsAt,
                        },
                    };
                });
            }
        }

        function onReactionReceived(data) {
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('bingo-reaction', { detail: data }));
            }
        }

        function onBingoAnnounced(data) {
            const { playerId, playerName } = data || {};
            let name = playerName;
            if (!name) {
                const code = currentGameCodeRef.current;
                const game = code ? activeGamesRef.current[code] : null;
                const player = game?.players?.find((p) => p.id === playerId);
                name = player?.name || 'A player';
            }
            showNotification({
                id: Date.now(),
                type: 'bingo',
                message: `BINGO! ${name} announced a line`,
                duration: 5000,
            });
        }

        function onError(message) {
            const text =
                typeof message === 'string'
                    ? message
                    : message?.message || 'Something went wrong';
            showNotification({
                id: Date.now(),
                type: 'error',
                message: `Error: ${text}`,
                duration: 4000,
            });
        }

        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        socket.on('connect_error', onConnectError);
        socket.on('room_created', onRoomCreated);
        socket.on('room_joined', onRoomJoined);
        socket.on('room_updated', onRoomUpdated);
        socket.on('room_state', onRoomState);
        socket.on('game_started', onGameStarted);
        socket.on('boards_generated', onBoardsGenerated);
        socket.on('contribution_updated', onContributionUpdated);
        socket.on('milestone_reached', onMilestoneReached);
        socket.on('game_over', handleGameOver);
        socket.on('game_ended', handleGameOver);
        socket.on('timer_tick', onTimerTick);
        socket.on('reaction_received', onReactionReceived);
        socket.on('bingo_announced', onBingoAnnounced);
        socket.on('error', onError);

        // Sync connection state in case socket connected before listeners mounted
        setIsConnected(socket.connected);

        return () => {
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
            socket.off('connect_error', onConnectError);
            socket.off('room_created', onRoomCreated);
            socket.off('room_joined', onRoomJoined);
            socket.off('room_updated', onRoomUpdated);
            socket.off('room_state', onRoomState);
            socket.off('game_started', onGameStarted);
            socket.off('boards_generated', onBoardsGenerated);
            socket.off('contribution_updated', onContributionUpdated);
            socket.off('milestone_reached', onMilestoneReached);
            socket.off('game_over', handleGameOver);
            socket.off('game_ended', handleGameOver);
            socket.off('timer_tick', onTimerTick);
            socket.off('reaction_received', onReactionReceived);
            socket.off('bingo_announced', onBingoAnnounced);
            socket.off('error', onError);
            if (notificationTimerRef.current) {
                clearTimeout(notificationTimerRef.current);
                notificationTimerRef.current = null;
            }
        };
    }, []);

    const createRoom = useCallback((roomData, player) => {
        const hostPlayer = player || { name: 'Host', isHost: true };
        socket.emit('create_room', {
            roomData: roomData || {},
            player: { ...hostPlayer, isHost: true },
        });
    }, []);

    const joinRoom = useCallback((code, player) => {
        const normalized = String(code || '').trim().toUpperCase();
        if (!normalized) return;
        socket.emit('join_room', {
            code: normalized,
            player: player || {},
        });
    }, []);

    const leaveRoom = useCallback((code) => {
        const target = code || currentGameCodeRef.current;
        if (!target) return;
        socket.emit('leave_room', { code: target });
        setActiveGames((prev) => {
            if (!prev[target]) return prev;
            const updated = { ...prev };
            delete updated[target];
            return updated;
        });
        if (currentGameCodeRef.current === target) {
            currentGameCodeRef.current = null;
            setCurrentGameCode(null);
            setMilestones({});
            setRemainingSeconds(0);
            setGameResult(null);
            setRecentMilestone(null);
        }
    }, []);

    const startGame = useCallback((code) => {
        const target = code || currentGameCodeRef.current;
        if (target) socket.emit('start_game', target);
    }, []);

    // Crowd Shuffle: submit a single square to the shared pool
    const submitSquare = useCallback((code, square) => {
        let target = code;
        let value = square;
        if (code && typeof code === 'object') {
            target = code.code || currentGameCodeRef.current;
            value = code.square ?? code.text ?? code.value;
        }
        if (!target) target = currentGameCodeRef.current;
        if (!target) return;
        socket.emit('submit_square', { code: target, square: value });
    }, []);

    // Legacy batch submission (kept for compatibility)
    const submitSquares = useCallback((code, squares) => {
        socket.emit('submit_squares', { code, squares });
    }, []);

    const hostMarkSquare = useCallback((code, masterIndex) => {
        const target = code || currentGameCodeRef.current;
        if (!target) return;
        socket.emit('host_action_mark', { code: target, masterIndex });
    }, []);

    // Toggle a local square mark (host calls the master square too)
    const toggleLocalMark = useCallback((code, index, masterIndex) => {
        const game = activeGamesRef.current[code];
        if (!game) return;

        const isHost = Boolean(game.players?.find((p) => p.id === socket.id)?.isHost);
        if (isHost) {
            const targetId = masterIndex !== undefined ? masterIndex : index;
            socket.emit('host_action_mark', { code, masterIndex: targetId });
        }

        const myMarked = game.markedSquares?.[socket.id] || [];
        const newSet = new Set(myMarked);
        if (newSet.has(index)) {
            newSet.delete(index);
        } else {
            newSet.add(index);
        }
        const newList = Array.from(newSet);

        setActiveGames((prev) => {
            const current = prev[code];
            if (!current) return prev;
            const prevMarked = current.markedSquares || {};
            return {
                ...prev,
                [code]: {
                    ...current,
                    markedSquares: {
                        ...prevMarked,
                        [socket.id]: newList,
                    },
                },
            };
        });

        socket.emit('marked_update', { code, markedSquares: newList });
    }, []);

    const callBingo = useCallback((code) => {
        const target = code || currentGameCodeRef.current;
        if (target) socket.emit('bingo_call', { code: target });
    }, []);

    const forceEndGame = useCallback((code) => {
        const target = code || currentGameCodeRef.current;
        if (target) socket.emit('force_end_game', { code: target });
    }, []);

    const sendReaction = useCallback((code, reactionId, emoji) => {
        let target = code;
        let payload = {};
        if (code && typeof code === 'object') {
            target = code.code || currentGameCodeRef.current;
            payload = {
                reactionId: code.reactionId,
                emoji: code.emoji,
            };
        } else if (reactionId && typeof reactionId === 'object') {
            payload = {
                reactionId: reactionId.reactionId,
                emoji: reactionId.emoji,
            };
        } else {
            payload = { reactionId, emoji };
        }
        if (!target) target = currentGameCodeRef.current;
        if (!target) return;
        socket.emit('send_reaction', { code: target, ...payload });
    }, []);

    const focusGame = useCallback((code) => {
        if (!code) return;
        currentGameCodeRef.current = code;
        setCurrentGameCode(code);
        const game = activeGamesRef.current[code];
        if (game) {
            const me = game.players?.find((p) => p.id === socket.id);
            socket.emit('join_room', {
                code,
                player: {
                    name: me?.name || 'Player',
                    userId: me?.userId,
                    id: me?.userId,
                },
            });
            setMilestones(game.milestones || {});
            setRemainingSeconds(calcRemainingSeconds(game));
        }
    }, []);

    const backgroundGame = useCallback(() => {
        currentGameCodeRef.current = null;
        setCurrentGameCode(null);
        setGameResult(null);
    }, []);

    const removeFinishedGame = useCallback((code) => {
        setActiveGames((prev) => {
            if (!prev[code]) return prev;
            const updated = { ...prev };
            delete updated[code];
            return updated;
        });
        if (currentGameCodeRef.current === code) {
            currentGameCodeRef.current = null;
            setCurrentGameCode(null);
            setGameResult(null);
            setMilestones({});
            setRemainingSeconds(0);
            setRecentMilestone(null);
        }
    }, []);

    const updateGame = useCallback((code, updates) => {
        socket.emit('room_update', { code, updates });
    }, []);

    const getGame = useCallback((code) => activeGamesRef.current[code] || null, []);

    const getActiveGamesList = useCallback(
        () => Object.values(activeGames).filter((g) => g.status !== 'finished'),
        [activeGames]
    );

    const checkWin = useCallback((game) => {
        if (!game) return false;
        const marked = new Set(game.markedSquares?.[socket.id] || []);
        const size = game.gridSize || 3;
        const winning = [];
        for (let i = 0; i < size; i += 1) {
            winning.push(Array.from({ length: size }, (_, j) => i * size + j));
        }
        for (let i = 0; i < size; i += 1) {
            winning.push(Array.from({ length: size }, (_, j) => j * size + i));
        }
        winning.push(Array.from({ length: size }, (_, i) => i * size + i));
        winning.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));

        const isWin = winning.some((combo) => combo.every((idx) => marked.has(idx)));
        if (isWin) {
            socket.emit('bingo_call', { code: game.code });
        }
        return isWin;
    }, []);

    const checkFullHouse = useCallback((game) => {
        if (!game) return false;
        const marked = new Set(game.markedSquares?.[socket.id] || []);
        const size = game.gridSize || 3;
        return marked.size === size * size;
    }, []);

    const gameState = currentGameCode ? activeGames[currentGameCode] || null : null;

    const value = useMemo(
        () => ({
            isConnected,
            activeGames: Object.values(activeGames),
            activeGamesMap: activeGames,
            currentGameCode,
            gameState,
            gameResult,
            notification,
            milestones,
            remainingSeconds,
            recentMilestone,
            getGame,
            getActiveGamesList,
            createRoom,
            joinRoom,
            leaveRoom,
            startGame,
            submitSquare,
            submitSquares,
            hostMarkSquare,
            toggleLocalMark,
            toggleSquare: toggleLocalMark,
            callBingo,
            forceEndGame,
            sendReaction,
            focusGame,
            backgroundGame,
            removeFinishedGame,
            updateGame,
            checkWin,
            checkFullHouse,
            socket,
        }),
        [
            isConnected,
            activeGames,
            currentGameCode,
            gameState,
            gameResult,
            notification,
            milestones,
            remainingSeconds,
            recentMilestone,
            getGame,
            getActiveGamesList,
            createRoom,
            joinRoom,
            leaveRoom,
            startGame,
            submitSquare,
            submitSquares,
            hostMarkSquare,
            toggleLocalMark,
            callBingo,
            forceEndGame,
            sendReaction,
            focusGame,
            backgroundGame,
            removeFinishedGame,
            updateGame,
            checkWin,
            checkFullHouse,
        ]
    );

    return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame() {
    const context = useContext(GameContext);
    if (!context) {
        throw new Error('useGame must be used within a GameProvider');
    }
    return context;
}
