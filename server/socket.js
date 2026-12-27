import { Server } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { GAME_MODES, normalizeGameMode, getBoardLines } from '../shared/gameModes.js';
import {
    getDb,
    saveDb,
    getFirst,
    ensureUserWallet,
    updateLeaderboardForUser
} from './db.js';

const rooms = new Map();
const roomTimers = new Map();

const LOCAL_OR_PRIVATE_ORIGIN_RE =
    /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

function isAllowedOrigin(origin, callback) {
    if (!origin || LOCAL_OR_PRIVATE_ORIGIN_RE.test(origin)) {
        return callback(null, true);
    }
    return callback(new Error(`Origin not allowed by Socket.IO CORS: ${origin}`));
}

// Curated fallback squares used to pad crowded-shuffle pools so a game can always start.
const CROWD_FALLBACK_SQUARES = [
    'Someone checks their phone',
    'A surprising announcement drops',
    'The crowd reacts loudly',
    'A meme goes viral',
    'An unexpected plot twist happens',
    'Someone mentions the weather',
    'A record gets broken',
    'The favorite takes an early lead',
    'A comeback is mounted',
    'Someone cracks a joke',
    'A referee makes a controversial call',
    'The underdog scores',
    'A timeout is called',
    'Someone spills a drink',
    'A new trend starts',
    'The score is tied',
    'A player gets subbed off',
    'The crowd starts a chant',
    'A highlight reel moment happens',
    'Someone predicts the exact outcome',
    'A tech glitch interrupts the show',
    'The host makes an awkward pause',
    'A surprise guest appears',
    'Someone wins a bet',
    'The announcer gets excited',
    'A milestone is reached',
    'Someone leaves early',
    'A dramatic replay is shown',
    'The momentum shifts completely',
    'An instant classic moment occurs',
    'Nobody saw that coming',
    'The odds flip unexpectedly',
    'A last-second decision changes everything',
    'Someone celebrates too early',
    'A rule gets questioned',
    'The crowd goes silent'
];

const STAGE_TABLE = {
    first_to_line: [
        { key: 'firstLine', fraction: 1, minLines: 1, end: true }
    ],
    progressive: [
        { key: 'firstLine', fraction: 0.25, minLines: 1, end: false },
        { key: 'twoLines', fraction: 0.30, minLines: 2, end: false },
        { key: 'fullBoard', fraction: 0.45, full: true, end: true }
    ],
    crowd_shuffle: [
        { key: 'firstLine', fraction: 0.35, minLines: 1, end: false },
        { key: 'fullBoard', fraction: 0.65, full: true, end: true }
    ],
    market_bingo: [
        { key: 'firstLine', fraction: 0.30, minLines: 1, end: false },
        { key: 'fullBoard', fraction: 0.70, full: true, end: true }
    ],
    classic: [
        { key: 'firstLine', fraction: 0.30, minLines: 1, end: false },
        { key: 'fullBoard', fraction: 0.70, full: true, end: true }
    ]
};

function safeNormalizeMode(mode) {
    // Preserve explicit room-mode aliases (e.g. classic) that shared normalizeGameMode
    // might remap to market/progressive semantics.
    if (typeof mode === 'string') {
        const raw = mode.trim().toLowerCase();
        if (STAGE_TABLE[raw]) return raw;
        if (raw === 'blackout' || raw === 'full_board' || raw === 'standard') return 'classic';
    }
    try {
        if (typeof normalizeGameMode === 'function') {
            const normalized = normalizeGameMode(mode);
            if (normalized && STAGE_TABLE[normalized]) return normalized;
            if (normalized) return normalized;
        }
    } catch (err) {
        // fall through to local normalization
    }
    return 'classic';
}

function getStages(mode) {
    return STAGE_TABLE[safeNormalizeMode(mode)] || STAGE_TABLE.classic;
}

function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function getLines(gridSize) {
    try {
        if (typeof getBoardLines === 'function') {
            const lines = getBoardLines(gridSize);
            if (Array.isArray(lines) && lines.length > 0) {
                // Normalize entries to arrays of local indices
                return lines.map((line) => {
                    if (Array.isArray(line)) return line;
                    if (line && Array.isArray(line.positions)) return line.positions;
                    if (line && Array.isArray(line.indices)) return line.indices;
                    if (line && Array.isArray(line.cells)) return line.cells;
                    return [];
                }).filter((line) => line.length > 0);
            }
        }
    } catch (err) {
        // fall back
    }
    const size = gridSize || 3;
    const lines = [];
    for (let r = 0; r < size; r++) {
        lines.push(Array.from({ length: size }, (_, c) => r * size + c));
    }
    for (let c = 0; c < size; c++) {
        lines.push(Array.from({ length: size }, (_, r) => r * size + c));
    }
    lines.push(Array.from({ length: size }, (_, i) => i * size + i));
    lines.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));
    return lines;
}

function playerKey(player) {
    return player.userId || player.id;
}

function getMarkedLocalIndices(player, room) {
    const size = room.gridSize || 3;
    const total = size * size;
    const called = new Set(room.calledSquares || []);
    const marked = new Set();

    if (Array.isArray(player.boardMapping) && player.boardMapping.length > 0) {
        player.boardMapping.forEach((masterIdx, localIdx) => {
            if (localIdx < total && called.has(masterIdx)) marked.add(localIdx);
        });
    } else {
        for (let i = 0; i < total; i++) {
            if (called.has(i)) marked.add(i);
        }
    }
    return marked;
}

function computePlayerStats(player, room) {
    const size = room.gridSize || 3;
    const total = size * size;
    const marked = getMarkedLocalIndices(player, room);
    const lines = getLines(size);

    let linesCompleted = 0;
    let closestLineRemaining = size;
    let firstCompletedLineIndex = -1;
    let firstCompletedLine = null;

    lines.forEach((line, idx) => {
        const missing = line.filter((localIdx) => !marked.has(localIdx)).length;
        if (missing === 0) {
            linesCompleted++;
            if (firstCompletedLineIndex === -1) {
                firstCompletedLineIndex = idx;
                firstCompletedLine = line;
            }
        }
        if (missing < closestLineRemaining) closestLineRemaining = missing;
    });

    // If a line is already complete, closest remaining is 0; still report real value.
    const markedCount = marked.size;
    const score = markedCount + linesCompleted * 3 + (markedCount === total ? 9 : 0);

    return {
        id: player.userId || player.id,
        playerId: player.id,
        userId: player.userId,
        name: player.name,
        username: player.name,
        score,
        squares: markedCount,
        markedCount,
        lines: linesCompleted,
        linesCompleted,
        closestLineRemaining,
        firstLineIndex: firstCompletedLineIndex,
        firstLine: firstCompletedLine,
        isFullHouse: markedCount === total,
        isWinner: false,
        isHost: !!player.isHost
    };
}

function lineCodeFromIndex(index, gridSize) {
    const size = gridSize || 3;
    if (index < size) return `row-${index}`;
    if (index < size * 2) return `col-${index - size}`;
    if (index === size * 2) return 'diag-main';
    if (index === size * 2 + 1) return 'diag-anti';
    return `line-${index}`;
}

function buildLeaderboard(room) {
    const leaderboard = room.players.map((p) => computePlayerStats(p, room));
    leaderboard.sort((a, b) => {
        if (b.linesCompleted !== a.linesCompleted) return b.linesCompleted - a.linesCompleted;
        if (b.markedCount !== a.markedCount) return b.markedCount - a.markedCount;
        return b.score - a.score;
    });
    return leaderboard;
}

function clearRoomTimer(code) {
    const timer = roomTimers.get(code);
    if (timer) {
        clearInterval(timer);
        roomTimers.delete(code);
    }
}

function isCompetitive(room) {
    const mode = room.entryMode || room.type || '';
    if (mode === 'competitive' || mode === 'serious') return true;
    if (!mode && room.entryFee > 0) return true;
    return false;
}

function isDbPlayer(player) {
    if (!player || player.isGuest) return false;
    const userId = player.userId || player.id;
    if (!userId) return false;
    try {
        const db = getDb();
        if (!db) return false;
        const user = getFirst(db.exec('SELECT id, is_guest FROM users WHERE id = ?', [userId]));
        if (!user) return false;
        return !user.is_guest;
    } catch (err) {
        return false;
    }
}

function collectEntryFees(room) {
    const fee = Number(room.entryFee) || 0;
    room.pot = 0;
    room.paidOut = 0;
    if (!isCompetitive(room) || fee <= 0) return;

    let totalCollected = 0;
    try {
        const db = getDb();
        if (!db) return;

        for (const player of room.players) {
            if (!isDbPlayer(player)) continue;
            const userId = player.userId || player.id;
            try {
                if (typeof ensureUserWallet === 'function') {
                    ensureUserWallet(userId);
                } else {
                    db.run('INSERT OR IGNORE INTO wallets (user_id, coins) VALUES (?, 100)', [userId]);
                }
                const wallet = getFirst(db.exec('SELECT * FROM wallets WHERE user_id = ?', [userId]));
                if (!wallet) continue;
                const balance = Number(wallet.coins) || 0;
                const charge = Math.min(balance, fee);
                if (charge <= 0) continue;
                db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [balance - charge, userId]);
                db.run(
                    'INSERT INTO transactions (id, user_id, type, amount, description, timestamp) VALUES (?, ?, ?, ?, ?, ?)',
                    [uuidv4(), userId, 'entry_fee', -charge, `Entry fee for room ${room.code}`, new Date().toISOString()]
                );
                totalCollected += charge;
            } catch (err) {
                console.error(`Entry fee deduction failed for ${userId}:`, err.message);
            }
        }
        room.pot = totalCollected;
        if (totalCollected > 0) saveDb();
    } catch (err) {
        console.error('collectEntryFees error:', err.message);
    }
}

function creditWallet(room, player, amount, description) {
    const value = Math.floor(Number(amount) || 0);
    if (!player || value <= 0) return 0;
    if (!isDbPlayer(player)) return 0;
    const userId = player.userId || player.id;

    try {
        const db = getDb();
        if (!db) return 0;
        if (typeof ensureUserWallet === 'function') {
            ensureUserWallet(userId);
        } else {
            db.run('INSERT OR IGNORE INTO wallets (user_id, coins) VALUES (?, 100)', [userId]);
        }
        const wallet = getFirst(db.exec('SELECT * FROM wallets WHERE user_id = ?', [userId]));
        if (!wallet) return 0;
        const newBalance = (Number(wallet.coins) || 0) + value;
        db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);
        db.run(
            'INSERT INTO transactions (id, user_id, type, amount, description, timestamp) VALUES (?, ?, ?, ?, ?, ?)',
            [uuidv4(), userId, 'bingo_payout', value, description || `Payout in room ${room.code}`, new Date().toISOString()]
        );
        saveDb();
        try {
            if (typeof updateLeaderboardForUser === 'function') {
                updateLeaderboardForUser(userId, value, true, false);
            }
        } catch (err) {
            console.error('Leaderboard update failed:', err.message);
        }
        return value;
    } catch (err) {
        console.error('creditWallet error:', err.message);
        return 0;
    }
}

function getRemainingPot(room) {
    return Math.max(0, (Number(room.pot) || 0) - (Number(room.paidOut) || 0));
}

function enrichRoom(room) {
    const leaderboard = buildLeaderboard(room);
    const playerStats = {};
    leaderboard.forEach((stats) => {
        if (stats.userId) playerStats[stats.userId] = stats;
        if (stats.playerId) playerStats[stats.playerId] = stats;
    });
    room.leaderboard = leaderboard;
    room.playerStats = playerStats;
    return room;
}

function getPublicRooms() {
    const list = [];
    rooms.forEach((room) => {
        if (room.status !== 'waiting' && room.status !== 'playing') return;
        const host = room.players?.find((p) => p.isHost) || room.players?.[0];
        list.push({
            code: room.code,
            name: room.name || `Room ${room.code}`,
            gameMode: safeNormalizeMode(room.gameMode),
            gridSize: room.gridSize || 3,
            playerCount: room.players?.length || 0,
            status: room.status,
            entryFee: room.entryFee || 0,
            entryMode: room.entryMode || room.type || ((room.entryFee || 0) > 0 ? 'competitive' : 'casual'),
            pot: room.pot || 0,
            timeLimit: room.timeLimit || 0,
            hostName: room.hostName || host?.name || 'Host'
        });
    });
    return list;
}

export const initSocket = (httpServer) => {
    const io = new Server(httpServer, {
        cors: {
            origin: isAllowedOrigin,
            methods: ['GET', 'POST'],
            credentials: true
        }
    });

    const broadcastRoom = (room, event = 'room_updated') => {
        enrichRoom(room);
        io.to(room.code).emit(event, room);
        if (event !== 'room_state') {
            io.to(room.code).emit('room_state', room);
        }
    };

    const finishRoom = (room, { reason, winner, extra = {}, silent = false }) => {
        clearRoomTimer(room.code);
        room.status = 'finished';
        room.finishedAt = Date.now();
        room.winReason = reason;
        if (winner) {
            room.winnerId = playerKey(winner);
            room.winnerName = winner.name;
        }
        const leaderboard = buildLeaderboard(room).map((stats) => {
            if (winner && (stats.id === playerKey(winner) || stats.playerId === winner.id)) {
                return { ...stats, isWinner: true };
            }
            return stats;
        });
        room.leaderboard = leaderboard;
        room.pot = Number(room.pot) || 0;
        room.paidOut = Number(room.paidOut) || 0;

        const payload = {
            code: room.code,
            winnerId: room.winnerId || null,
            winnerName: room.winnerName || null,
            reason,
            leaderboard,
            prizeAmount: room.pot,
            paidOut: room.paidOut,
            milestones: room.milestones || {},
            pot: room.pot,
            ...extra
        };

        if (!silent) {
            io.to(room.code).emit('game_over', payload);
            io.to(room.code).emit('game_ended', payload);
            enrichRoom(room);
            io.to(room.code).emit('room_state', room);
        }
        return payload;
    };

    const startTimer = (room) => {
        clearRoomTimer(room.code);
        const minutes = Number(room.timeLimit) || 0;
        if (minutes <= 0) {
            room.endsAt = null;
            return;
        }
        const durationMs = minutes * 60_000;
        room.endsAt = Date.now() + durationMs;

        const interval = setInterval(() => {
            const current = rooms.get(room.code);
            if (!current || current.status !== 'playing') {
                clearRoomTimer(room.code);
                return;
            }
            const remainingMs = current.endsAt - Date.now();
            io.to(current.code).emit('timer_tick', {
                code: current.code,
                endsAt: current.endsAt,
                remainingMs: Math.max(0, remainingMs)
            });
            if (remainingMs <= 0) {
                clearRoomTimer(current.code);
                endByTimeout(current);
            }
        }, 1000);
        if (typeof interval.unref === 'function') interval.unref();
        roomTimers.set(room.code, interval);
    };

    const endByTimeout = (room) => {
        if (!room || room.status === 'finished') return;
        const leaderboard = buildLeaderboard(room);
        const top = leaderboard.find((p) => p.linesCompleted > 0 || p.markedCount > 0) || null;
        const topPlayer = top ? room.players.find((p) => playerKey(p) === top.id) : null;

        const remaining = getRemainingPot(room);
        let payout = 0;
        if (topPlayer && remaining > 0) {
            payout = creditWallet(room, topPlayer, remaining, `Timeout settlement in room ${room.code}`);
            room.paidOut += payout;
        }
        if (top && topPlayer) {
            room.milestones = room.milestones || {};
            room.milestones.timeout = {
                userId: playerKey(topPlayer),
                username: topPlayer.name,
                lineCode: 'timeout',
                payout,
                timestamp: Date.now()
            };
        }
        finishRoom(room, {
            reason: 'timeout',
            winner: topPlayer,
            extra: { prizeAmount: payout, timeout: true }
        });
    };

    const awardStage = (room, stage, winner, stats) => {
        const remaining = getRemainingPot(room);
        let payout;
        if (stage.fraction >= 1) {
            payout = remaining;
        } else {
            const raw = Math.floor((Number(room.pot) || 0) * stage.fraction);
            payout = Math.min(raw, remaining);
        }
        if (stage.end) payout = remaining;

        const credited = creditWallet(room, winner, payout,
            stage.key === 'fullBoard'
                ? `Full board payout in room ${room.code}`
                : `${stage.key} payout in room ${room.code}`);
        room.paidOut += credited;

        const lineCode = stage.full
            ? 'fullBoard'
            : lineCodeFromIndex(stats?.firstLineIndex ?? -1, room.gridSize || 3);

        const milestone = {
            userId: playerKey(winner),
            username: winner.name,
            lineCode: stage.key === 'twoLines' && stats ? `${stats.linesCompleted}-lines` : lineCode,
            payout: credited,
            timestamp: Date.now()
        };
        room.milestones = room.milestones || {};
        room.milestones[stage.key] = milestone;
        return milestone;
    };

    const evaluateStages = (room) => {
        if (room.status !== 'playing') return;
        const stages = getStages(room.gameMode);
        room.milestones = room.milestones || {};
        const size = room.gridSize || 3;
        const total = size * size;

        for (const stage of stages) {
            if (room.milestones[stage.key]) continue;

            let winner = null;
            let winnerStats = null;
            for (const player of room.players) {
                const stats = computePlayerStats(player, room);
                const qualified = stage.full
                    ? stats.markedCount >= total
                    : stats.linesCompleted >= stage.minLines;
                if (qualified) {
                    winner = player;
                    winnerStats = stats;
                    break;
                }
            }

            if (!winner) break; // later stages cannot be reached without earlier ones

            const milestone = awardStage(room, stage, winner, winnerStats);
            const remainingPot = getRemainingPot(room);

            io.to(room.code).emit('milestone_reached', {
                code: room.code,
                stage: stage.key,
                milestone,
                milestoneKey: stage.key,
                potRemaining: remainingPot,
                pot: room.pot,
                paidOut: room.paidOut,
                gameEnds: !!stage.end
            });

            if (stage.end) {
                finishRoom(room, {
                    reason: stage.key === 'fullBoard' ? 'full_board' : stage.key,
                    winner,
                    extra: { stage: stage.key, milestone }
                });
                return;
            }
            broadcastRoom(room);
        }
        broadcastRoom(room);
    };

    const generateBoards = (room, pool) => {
        const size = room.gridSize || 3;
        const target = size * size;
        let items = Array.isArray(pool) ? pool.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()) : [];

        // Pad / fill if not enough unique items
        if (items.length < target) {
            const fallbackIdx = shuffleArray(CROWD_FALLBACK_SQUARES);
            let fi = 0;
            while (items.length < target) {
                const candidate = fallbackIdx[fi % fallbackIdx.length];
                fi++;
                if (!items.includes(candidate)) items.push(candidate);
                else if (fi > fallbackIdx.length * 3) items.push(`${candidate} ${items.length + 1}`);
            }
        }

        room.items = items;
        const masterIndices = Array.from({ length: items.length }, (_, i) => i);
        room.players.forEach((p) => {
            p.boardMapping = shuffleArray(masterIndices).slice(0, target);
        });
    };

    const beginPlaying = (room, source) => {
        const mode = safeNormalizeMode(room.gameMode);
        room.gameMode = mode;
        room.status = 'playing';
        room.startTime = Date.now();
        room.calledSquares = [];
        room.markedSquares = {};
        room.milestones = {};
        room.paidOut = 0;
        room.finishedAt = null;
        room.winnerId = null;

        collectEntryFees(room);
        startTimer(room);
        enrichRoom(room);

        io.to(room.code).emit('game_started', room);
        if (source === 'crowd_shuffle') {
            io.to(room.code).emit('boards_generated', room);
        }
        io.to(room.code).emit('room_state', room);
        io.to(room.code).emit('room_updated', room);
    };

    const mergeCrowdPool = (room) => {
        const seen = new Set();
        const pool = [];
        const add = (sq) => {
            if (typeof sq !== 'string') return;
            const value = sq.trim();
            if (!value) return;
            const key = value.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            pool.push(value);
        };
        if (Array.isArray(room.crowdSquares)) room.crowdSquares.forEach(add);
        if (room.contributions && typeof room.contributions === 'object') {
            Object.values(room.contributions).forEach((arr) => {
                if (Array.isArray(arr)) arr.forEach(add);
            });
        }
        return pool;
    };

    io.on('connection', (socket) => {
        console.log('Client connected:', socket.id);

        // Safe wrapper for event handlers so malformed payloads never crash the server.
        const safeOn = (event, handler) => {
            socket.on(event, (...args) => {
                try {
                    handler(...args);
                } catch (err) {
                    console.error(`Socket event "${event}" error:`, err.message);
                    try {
                        socket.emit('error', 'Something went wrong processing that action');
                    } catch (_) { /* ignore */ }
                }
            });
        };

        socket.on('check_room', (data, callback) => {
            try {
                const code = typeof data === 'string' ? data : data?.code;
                const room = rooms.get(code);
                const respond = typeof callback === 'function' ? callback : () => {};
                if (room) {
                    respond({
                        exists: true,
                        name: room.name,
                        type: room.type,
                        entryFee: room.entryFee || 0,
                        gameMode: safeNormalizeMode(room.gameMode),
                        status: room.status
                    });
                } else {
                    respond({ exists: false });
                }
            } catch (err) {
                console.error('check_room error:', err.message);
                if (typeof callback === 'function') callback({ exists: false, error: 'Invalid request' });
            }
        });

        safeOn('create_room', (data) => {
            const roomData = data?.roomData || {};
            const player = data?.player || { name: 'Host', isHost: true };
            const code = Math.random().toString(36).substring(2, 8).toUpperCase();
            const gameMode = safeNormalizeMode(roomData.gameMode);

            const newRoom = {
                ...roomData,
                code,
                gameMode,
                gridSize: Number(roomData.gridSize) || 3,
                type: roomData.type || 'fun',
                entryMode: roomData.entryMode || roomData.type || ((roomData.entryFee || 0) > 0 ? 'competitive' : 'casual'),
                entryFee: Number(roomData.entryFee) || 0,
                timeLimit: Number(roomData.timeLimit) || 0,
                pot: 0,
                paidOut: 0,
                milestones: {},
                createdAt: new Date().toISOString(),
                status: 'waiting',
                players: [{ ...player, id: socket.id, userId: player.id || player.userId, isHost: true }],
                hostName: player.name || 'Host',
                startTime: null,
                markedSquares: {},
                calledSquares: [],
                crowdSquares: [],
                contributions: {}
            };

            enrichRoom(newRoom);
            rooms.set(code, newRoom);
            socket.join(code);
            socket.emit('room_created', newRoom);
            io.to(code).emit('room_state', newRoom);
            console.log(`Room created: ${code} by ${socket.id}`);
        });

        safeOn('join_room', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const player = data?.player || {};
            const room = rooms.get(code);

            if (!room) {
                socket.emit('error', 'Room not found');
                return;
            }

            const existingPlayerIndex = room.players.findIndex((p) =>
                (player.id && p.userId === player.id) ||
                (player.userId && p.userId === player.userId) ||
                (player.name && p.name === player.name)
            );

            if (room.status !== 'waiting' && existingPlayerIndex === -1) {
                socket.emit('error', 'Game in progress');
                return;
            }

            if (existingPlayerIndex !== -1) {
                room.players[existingPlayerIndex].id = socket.id;
                room.players[existingPlayerIndex].userId =
                    player.userId || player.id || room.players[existingPlayerIndex].userId;
                console.log(`Player ${player.name} re-connected to room ${code}`);
            } else {
                room.players.push({
                    ...player,
                    id: socket.id,
                    userId: player.userId || player.id,
                    isHost: false
                });
                console.log(`Player ${player.name} joined room ${code}`);
            }

            rooms.set(code, room);
            socket.join(code);
            broadcastRoom(room);
            socket.emit('room_joined', enrichRoom(room));
        });

        safeOn('leave_room', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const room = rooms.get(code);
            if (!room) return;

            room.players = room.players.filter((p) => p.id !== socket.id);
            socket.leave(code);

            if (room.players.length === 0) {
                clearRoomTimer(code);
                rooms.delete(code);
                console.log(`Room ${code} deleted (empty)`);
            } else {
                const hasHost = room.players.some((p) => p.isHost);
                if (!hasHost) {
                    room.players[0].isHost = true;
                    room.hostName = room.players[0].name;
                }
                rooms.set(code, room);
                broadcastRoom(room);
            }
            console.log(`Player ${socket.id} left room ${code}`);
        });

        safeOn('send_reaction', (data) => {
            const code = data?.code;
            const { reactionId, emoji } = data || {};
            const room = rooms.get(code);
            if (!room) return;
            const player = room.players.find((p) => p.id === socket.id);
            if (!player) return;
            io.to(code).emit('reaction_received', {
                reactionId,
                emoji,
                playerId: socket.id,
                playerName: player.name,
                timestamp: Date.now()
            });
        });

        safeOn('start_game', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const room = rooms.get(code);
            if (!room) {
                socket.emit('error', 'Room not found');
                return;
            }
            if (room.status === 'playing' || room.status === 'finished') {
                socket.emit('error', 'Game already started');
                return;
            }

            const host = room.players.find((p) => p.id === socket.id);
            const isHost = host ? !!host.isHost : false;
            if (!isHost && room.players.length > 0) {
                socket.emit('error', 'Only the host can start the game');
                return;
            }

            const mode = safeNormalizeMode(room.gameMode);
            room.gameMode = mode;

            if (mode === 'crowd_shuffle') {
                // Lock pool and start immediately, padding from fallback so it never blocks.
                let pool = mergeCrowdPool(room);
                if (Array.isArray(room.items) && room.items.length > 0) {
                    const seen = new Set(pool.map((s) => s.toLowerCase()));
                    room.items.forEach((sq) => {
                        if (typeof sq === 'string' && sq.trim() && !seen.has(sq.trim().toLowerCase())) {
                            seen.add(sq.trim().toLowerCase());
                            pool.push(sq.trim());
                        }
                    });
                }
                room.lockedPool = pool;
                generateBoards(room, pool);
                beginPlaying(room, 'crowd_shuffle');
                return;
            }

            const size = room.gridSize || 3;
            const target = size * size;
            let items = Array.isArray(room.items) ? [...room.items] : [];
            const modeDefaults = GAME_MODES && GAME_MODES[mode];
            if (!items.length && modeDefaults && Array.isArray(modeDefaults.defaultItems)) {
                items = [...modeDefaults.defaultItems];
            }
            if (items.length < target) {
                const fallback = shuffleArray(CROWD_FALLBACK_SQUARES);
                let i = 0;
                while (items.length < target) {
                    items.push(fallback[i % fallback.length]);
                    i++;
                }
            } else if (items.length > target && mode === 'first_to_line') {
                items = items.slice(0, target);
            }
            room.items = items;
            generateBoards(room, items);
            beginPlaying(room, mode);
        });

        // Crowd Shuffle: single square submission (deduped, max 30 in pool)
        safeOn('submit_square', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const square = data?.square ?? data?.text ?? data?.value;
            const room = rooms.get(code);
            if (!room) return;
            if (room.gameMode !== 'crowd_shuffle') {
                socket.emit('error', 'Square submissions are only available in Crowd Shuffle');
                return;
            }
            if (room.status === 'playing' || room.status === 'finished') {
                socket.emit('error', 'Game already started');
                return;
            }
            const player = room.players.find((p) => p.id === socket.id);
            if (!player) {
                socket.emit('error', 'Player not in room');
                return;
            }
            const value = typeof square === 'string' ? square.trim() : '';
            if (!value) {
                socket.emit('error', 'Square text is required');
                return;
            }

            if (!Array.isArray(room.crowdSquares)) room.crowdSquares = [];
            const existing = new Set(room.crowdSquares.map((s) => s.toLowerCase()));
            if (!existing.has(value.toLowerCase()) && room.crowdSquares.length < 30) {
                room.crowdSquares.push(value);
            }

            const playerId = playerKey(player);
            if (!room.contributions) room.contributions = {};
            const current = new Set((room.contributions[playerId] || []).map((s) => s.toLowerCase()));
            if (!current.has(value.toLowerCase())) {
                room.contributions[playerId] = [...(room.contributions[playerId] || []), value];
            }

            rooms.set(code, room);
            io.to(code).emit('contribution_updated', {
                contributions: room.contributions,
                submittedSquares: room.crowdSquares,
                totalSquares: room.crowdSquares.length,
                playersSubmitted: Object.keys(room.contributions).length,
                totalPlayers: room.players.length
            });
            broadcastRoom(room);
        });

        // Legacy Crowd Shuffle batch submission
        safeOn('submit_squares', (data) => {
            const code = data?.code;
            const squares = data?.squares;
            const room = rooms.get(code);

            if (!room || (room.status !== 'collecting' && !(room.gameMode === 'crowd_shuffle' && room.status === 'waiting'))) {
                socket.emit('error', 'Cannot submit squares at this time');
                return;
            }

            const player = room.players.find((p) => p.id === socket.id);
            if (!player) {
                socket.emit('error', 'Player not in room');
                return;
            }
            if (!Array.isArray(squares)) {
                socket.emit('error', 'Invalid squares payload');
                return;
            }

            const size = room.gridSize || 3;
            const minSquares = room.minSquaresPerPlayer || Math.max(1, Math.ceil((size * size) / Math.max(1, room.players.length + 1)));
            const cleaned = squares.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim());
            if (cleaned.length < minSquares) {
                socket.emit('error', `Please submit at least ${minSquares} squares`);
                return;
            }

            const playerId = playerKey(player);
            room.contributions = room.contributions || {};
            room.contributions[playerId] = cleaned.slice(0, 30);

            if (!Array.isArray(room.crowdSquares)) room.crowdSquares = [];
            const existing = new Set(room.crowdSquares.map((s) => s.toLowerCase()));
            for (const sq of room.contributions[playerId]) {
                if (room.crowdSquares.length >= 30) break;
                if (!existing.has(sq.toLowerCase())) {
                    existing.add(sq.toLowerCase());
                    room.crowdSquares.push(sq);
                }
            }

            rooms.set(code, room);
            io.to(code).emit('contribution_updated', {
                contributions: room.contributions,
                submittedSquares: room.crowdSquares,
                totalSquares: room.crowdSquares.length,
                playersSubmitted: Object.keys(room.contributions).length,
                totalPlayers: room.players.length
            });

            if (room.status === 'collecting') {
                const allSubmitted = room.players.every((p) => {
                    const pid = playerKey(p);
                    return room.contributions[pid] && room.contributions[pid].length >= minSquares;
                });
                if (allSubmitted) {
                    generateBoards(room, mergeCrowdPool(room));
                    beginPlaying(room, 'crowd_shuffle');
                }
            } else {
                broadcastRoom(room);
            }
        });

        safeOn('marked_update', (data) => {
            const { code, markedSquares } = data || {};
            const room = rooms.get(code);
            if (!room) return;
            const player = room.players.find((p) => p.id === socket.id);
            if (!player) return;
            if (!room.markedSquares) room.markedSquares = {};
            // Store client-side visual marks separately; authoritative marks derive from calledSquares.
            room.markedSquares[socket.id] = Array.isArray(markedSquares) ? markedSquares : [];
            rooms.set(code, room);
            broadcastRoom(room);
        });

        safeOn('host_action_mark', (data) => {
            const { code, masterIndex } = data || {};
            const room = rooms.get(code);
            if (!room) return;

            const hostPlayer = room.players.find((p) => p.id === socket.id);
            if (hostPlayer && !hostPlayer.isHost) {
                socket.emit('error', 'Only the host can call squares');
                return;
            }
            if (room.status !== 'playing') return;
            if (typeof masterIndex !== 'number' || masterIndex < 0) return;

            if (!Array.isArray(room.calledSquares)) room.calledSquares = [];
            const existingIndex = room.calledSquares.indexOf(masterIndex);
            const isCalling = existingIndex === -1;

            if (isCalling) {
                room.calledSquares.push(masterIndex);
            } else {
                room.calledSquares.splice(existingIndex, 1);
            }

            // Auto-mark local indices per player board
            if (!room.markedSquares) room.markedSquares = {};
            const size = room.gridSize || 3;
            const total = size * size;
            room.players.forEach((player) => {
                const playerMarks = new Set(room.markedSquares[player.id] || []);
                const mapping = Array.isArray(player.boardMapping) ? player.boardMapping : null;
                if (mapping) {
                    mapping.forEach((mIdx, lIdx) => {
                        if (lIdx >= total) return;
                        if (mIdx === masterIndex) {
                            if (isCalling) playerMarks.add(lIdx);
                            else playerMarks.delete(lIdx);
                        }
                    });
                } else if (masterIndex < total) {
                    if (isCalling) playerMarks.add(masterIndex);
                    else playerMarks.delete(masterIndex);
                }
                room.markedSquares[player.id] = Array.from(playerMarks);
            });

            rooms.set(code, room);
            enrichRoom(room);

            if (isCalling) {
                evaluateStages(room);
            } else {
                broadcastRoom(room);
            }
            if (room.status !== 'finished' || !isCalling) {
                // ensure latest state is persisted in map
                rooms.set(code, room);
            }
        });

        safeOn('bingo_call', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const room = rooms.get(code);
            if (!room) return;
            const player = room.players.find((p) => p.id === socket.id);
            io.to(code).emit('bingo_announced', {
                playerId: socket.id,
                playerName: player?.name || 'Player'
            });
        });

        safeOn('force_end_game', (data) => {
            const code = typeof data === 'string' ? data : data?.code;
            const room = rooms.get(code);
            if (!room) {
                socket.emit('error', 'Room not found');
                return;
            }
            const host = room.players.find((p) => p.id === socket.id);
            if (host && !host.isHost) {
                socket.emit('error', 'Only the host can end the game');
                return;
            }
            if (room.status === 'finished') return;

            const leaderboard = buildLeaderboard(room);
            const top = leaderboard.find((p) => p.linesCompleted > 0 || p.markedCount > 0) || null;
            const topPlayer = top ? room.players.find((p) => playerKey(p) === top.id) : null;
            const remaining = getRemainingPot(room);
            let payout = 0;
            if (topPlayer && remaining > 0) {
                payout = creditWallet(room, topPlayer, remaining, `Force-end settlement in room ${room.code}`);
                room.paidOut += payout;
            }
            finishRoom(room, {
                reason: 'force_end',
                winner: topPlayer,
                extra: { prizeAmount: payout, forced: true }
            });
        });

        safeOn('room_update', (data) => {
            const { code, updates } = data || {};
            const room = rooms.get(code);
            if (!room || !updates || typeof updates !== 'object') return;
            const protectedKeys = ['players', 'pot', 'paidOut', 'milestones', 'calledSquares', 'status', 'endsAt'];
            Object.keys(updates).forEach((key) => {
                if (protectedKeys.includes(key)) return;
                room[key] = updates[key];
            });
            rooms.set(code, room);
            broadcastRoom(room);
        });

        // Live market feed subscriptions
        safeOn('join_market', (data) => {
            const bingoId = typeof data === 'string' ? data : (data?.bingoId || data?.id || data?.code);
            if (!bingoId) return;
            socket.join(`market:${bingoId}`);
        });

        safeOn('leave_market', (data) => {
            const bingoId = typeof data === 'string' ? data : (data?.bingoId || data?.id || data?.code);
            if (!bingoId) return;
            socket.leave(`market:${bingoId}`);
        });

        socket.on('disconnect', () => {
            try {
                rooms.forEach((room, code) => {
                    const playerIndex = room.players.findIndex((p) => p.id === socket.id);
                    if (playerIndex === -1) return;
                    const removed = room.players[playerIndex];
                    // Keep player in game if playing, just mark disconnected, unless game waiting
                    if (room.status === 'playing') {
                        removed.disconnected = true;
                        io.to(code).emit('room_state', enrichRoom(room));
                        return;
                    }
                    room.players.splice(playerIndex, 1);
                    if (room.players.length === 0) {
                        clearRoomTimer(code);
                        rooms.delete(code);
                    } else {
                        const hasHost = room.players.some((p) => p.isHost);
                        if (!hasHost) {
                            room.players[0].isHost = true;
                            room.hostName = room.players[0].name;
                        }
                        io.to(code).emit('room_updated', enrichRoom(room));
                        io.to(code).emit('room_state', room);
                    }
                });
            } catch (err) {
                console.error('disconnect handler error:', err.message);
            }
            console.log('Client disconnected:', socket.id);
        });
    });

    return io;
};

export { getPublicRooms };
