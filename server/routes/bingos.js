import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import {
    getDb,
    saveDb,
    getFirst,
    getAll,
    updateLeaderboardForUser,
    ensureUserWallet,
} from '../db.js';
import {
    LMSR_B,
    normalizeGameMode,
    getDerivedMarketDefinitions,
    evaluateBoardState,
    lmsrPrice,
    sharesForProbability,
    estimateDerivedProbability,
} from '../../shared/gameModes.js';

const router = express.Router();

// Progressive mode combo bonus rates (extra coins on top of the 100/share base payout)
const PROGRESSIVE_BONUS_RATES = {
    row: 0.25,
    col: 0.25,
    diag: 0.25,
    two_lines: 0.5,
    full_board: 1.0,
};

function safeJsonParse(value, fallback) {
    try {
        const parsed = JSON.parse(value);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function round4(n) {
    return Math.round(n * 10000) / 10000;
}

function parseOutcome(value) {
    if (value === 1 || value === true) return 1;
    if (value === 0 || value === false) return 0;
    if (typeof value === 'string') {
        const v = value.trim().toUpperCase();
        if (['1', 'YES', 'TRUE', 'HIT', 'Y'].includes(v)) return 1;
        if (['0', 'NO', 'FALSE', 'MISS', 'N'].includes(v)) return 0;
    }
    return null;
}

function parseGridSize(value) {
    if (value === undefined || value === null || value === '') return 3;
    let raw = value;
    if (typeof raw === 'string' && raw.toLowerCase().includes('x')) {
        raw = raw.toLowerCase().split('x')[0];
    }
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n)) return 3;
    return n;
}

function parseSquare(row) {
    const currentPrice = Number(row.current_price ?? 0.5);
    return {
        id: row.id,
        bingoId: row.bingo_id,
        description: row.description,
        position: row.position,
        initialProbability: Number(row.initial_probability ?? 0.5),
        status: row.status || 'open',
        resolvedOutcome: row.resolved_outcome === undefined ? null : row.resolved_outcome,
        resolved_outcome: row.resolved_outcome === undefined ? null : row.resolved_outcome,
        currentPrice,
        yesPrice: currentPrice,
        noPrice: round4(1 - currentPrice),
        yesShares: Number(row.yes_shares) || 0,
        noShares: Number(row.no_shares) || 0,
        liquidity: Number(row.liquidity) || LMSR_B,
        volume: Number(row.volume) || 0,
    };
}

function parseDerivedMarket(row) {
    let positions = safeJsonParse(row.square_positions, []);
    if (!Array.isArray(positions)) positions = [];
    const currentPrice = Number(row.current_price ?? 0.25);
    return {
        id: row.id,
        bingoId: row.bingo_id,
        marketType: row.market_type,
        code: row.code,
        label: row.label,
        squarePositions: positions,
        multiplier: Number(row.multiplier ?? 1),
        initialProbability: Number(row.initial_probability ?? 0.25),
        currentPrice,
        yesPrice: currentPrice,
        noPrice: round4(1 - currentPrice),
        yesShares: Number(row.yes_shares) || 0,
        noShares: Number(row.no_shares) || 0,
        liquidity: Number(row.liquidity) || LMSR_B,
        volume: Number(row.volume) || 0,
        status: row.status || 'open',
        resolvedOutcome: row.resolved_outcome === undefined ? null : row.resolved_outcome,
    };
}

function countTraders(db, bingoId) {
    const row = getFirst(db.exec(
        `SELECT COUNT(DISTINCT t.user_id) AS c FROM trades t
         WHERE t.bingo_id = ?
            OR t.market_id IN (SELECT id FROM bingo_squares WHERE bingo_id = ?)
            OR t.market_id IN (SELECT id FROM bingo_derived_markets WHERE bingo_id = ?)
            OR t.square_id IN (SELECT id FROM bingo_squares WHERE bingo_id = ?)
            OR t.square_id IN (SELECT id FROM bingo_derived_markets WHERE bingo_id = ?)`,
        [bingoId, bingoId, bingoId, bingoId, bingoId]
    ));
    return Number(row?.c) || 0;
}

function getPriceHistoryMap(db, bingoId) {
    const rows = getAll(db.exec(
        'SELECT * FROM price_history WHERE bingo_id = ? ORDER BY timestamp ASC',
        [bingoId]
    ));
    const map = {};
    rows.forEach(row => {
        if (!map[row.market_id]) map[row.market_id] = [];
        map[row.market_id].push({
            price: Number(row.price),
            volume: Number(row.volume) || 0,
            timestamp: row.timestamp,
        });
    });
    return map;
}

function getRecentTrades(db, bingoId, limit = 30) {
    const rows = getAll(db.exec(
        `SELECT t.*, u.username AS username,
                COALESCE(s.description, d.label, 'Market') AS market_label
         FROM trades t
         LEFT JOIN users u ON u.id = t.user_id
         LEFT JOIN bingo_squares s ON s.id = COALESCE(t.market_id, t.square_id)
         LEFT JOIN bingo_derived_markets d ON d.id = COALESCE(t.market_id, t.square_id)
         WHERE t.bingo_id = ?
            OR t.market_id IN (SELECT id FROM bingo_squares WHERE bingo_id = ?)
            OR t.market_id IN (SELECT id FROM bingo_derived_markets WHERE bingo_id = ?)
            OR t.square_id IN (SELECT id FROM bingo_squares WHERE bingo_id = ?)
            OR t.square_id IN (SELECT id FROM bingo_derived_markets WHERE bingo_id = ?)
         ORDER BY t.timestamp DESC
         LIMIT ?`,
        [bingoId, bingoId, bingoId, bingoId, bingoId, limit]
    ));
    return rows.map(t => ({
        ...t,
        username: t.username || 'Anonymous',
        marketLabel: t.market_label,
        side: String(t.side || 'BUY').toUpperCase(),
        shares: Number(t.amount) || 0,
        amount: Number(t.amount) || 0,
        costCoins: Number(t.cost_coins) || 0,
        priceAtTrade: Number(t.price_at_trade) || 0,
        resolved: Boolean(Number(t.resolved)),
    }));
}

function enrichBingo(db, bingo, options = {}) {
    if (!bingo) return null;

    const rawSquares = getAll(db.exec(
        'SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC',
        [bingo.id]
    ));
    const rawDerived = getAll(db.exec(
        'SELECT * FROM bingo_derived_markets WHERE bingo_id = ? ORDER BY rowid ASC',
        [bingo.id]
    ));

    const gameMode = normalizeGameMode(bingo.game_mode);
    const inferredGrid = rawSquares.length > 0 ? Math.round(Math.sqrt(rawSquares.length)) : 3;
    const gridSize = Number(bingo.grid_size) || inferredGrid || 3;

    const squares = rawSquares.map(parseSquare);
    const derivedMarkets = rawDerived.map(parseDerivedMarket);
    const boardState = evaluateBoardState(rawSquares, gridSize);

    let effectiveStatus = bingo.status || 'open';
    if (effectiveStatus === 'open' && bingo.ends_at && new Date(bingo.ends_at) < new Date()) {
        effectiveStatus = 'pending_result';
    }

    const creator = bingo.creator_id
        ? getFirst(db.exec('SELECT username FROM users WHERE id = ?', [bingo.creator_id]))
        : null;

    const tags = safeJsonParse(bingo.tags, []);
    const tagList = Array.isArray(tags) ? tags : [];

    const enriched = {
        ...bingo,
        id: bingo.id,
        title: bingo.title,
        description: bingo.description || '',
        category: bingo.category || 'community',
        creatorId: bingo.creator_id,
        creatorName: creator?.username || 'Unknown',
        status: effectiveStatus,
        gameMode,
        gridSize,
        currency: bingo.currency || 'coins',
        endsAt: bingo.ends_at || null,
        tags: tagList,
        totalVolume: Number(bingo.total_volume) || 0,
        createdAt: bingo.created_at,
        resolutionTime: bingo.resolution_time || null,
        resolvedAt: bingo.resolved_at || null,
        squares,
        derivedMarkets,
        boardState,
        traderCount: countTraders(db, bingo.id),
    };

    if (options.includeDetails) {
        enriched.priceHistory = getPriceHistoryMap(db, bingo.id);
        enriched.recentTrades = getRecentTrades(db, bingo.id, 30);
    }

    return enriched;
}

function broadcastMarketUpdate(req, payload) {
    const io = req.app.get('io');
    if (!io) return;
    try {
        if (typeof io.to === 'function') {
            io.to(`market:${payload.bingoId}`).emit('market_update', payload);
        }
    } catch (err) {
        console.error('Socket emit error:', err.message);
    }
}

// ---------------------------------------------------------------------------
// Settlement helpers
// ---------------------------------------------------------------------------

function getMarketTrades(db, marketId) {
    return getAll(db.exec(
        `SELECT * FROM trades
         WHERE market_id = ? OR square_id = ?
         ORDER BY timestamp ASC`,
        [marketId, marketId]
    ));
}

function resolveDerivedMarketRow(db, dm, outcome) {
    db.run(
        "UPDATE bingo_derived_markets SET status = 'resolved', resolved_outcome = ?, current_price = ? WHERE id = ?",
        [outcome, outcome, dm.id]
    );
    db.run(
        `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidv4(), dm.bingo_id, dm.id, outcome, 0, new Date().toISOString()]
    );
    return settleMarketTrades(db, dm.id, outcome);
}

/**
 * Settle all unresolved trades for a market.
 * Binary shares pay 100 coins per winning net share; progressive derived markets
 * also pay an explicit Bingo Combo Bonus (+25% line, +50% two_lines, +100% full_board).
 */
function settleMarketTrades(db, marketId, winningDirection) {
    const winning = (
        winningDirection === 1 ||
        winningDirection === '1' ||
        winningDirection === true ||
        String(winningDirection).toUpperCase() === 'YES'
    ) ? 'YES' : 'NO';

    const allTrades = getMarketTrades(db, marketId);
    const unresolved = allTrades.filter(t => {
        const side = String(t.side || 'BUY').toUpperCase();
        return Number(t.resolved || 0) === 0 && side !== 'SELL';
    });

    if (unresolved.length === 0) {
        return { totalPayout: 0, payouts: [], settledTrades: 0 };
    }

    // Market / mode metadata for labels + progressive bonus
    const derivedRow = getFirst(db.exec('SELECT * FROM bingo_derived_markets WHERE id = ?', [marketId]));
    const squareRow = derivedRow ? null : getFirst(db.exec('SELECT * FROM bingo_squares WHERE id = ?', [marketId]));
    const bingoRow = derivedRow
        ? getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [derivedRow.bingo_id]))
        : squareRow
            ? getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [squareRow.bingo_id]))
            : null;

    const marketLabel = derivedRow?.label || squareRow?.description || 'Market';
    const gameMode = normalizeGameMode(bingoRow?.game_mode);
    const bonusRate = derivedRow && gameMode === 'progressive'
        ? (PROGRESSIVE_BONUS_RATES[derivedRow.market_type] || 0)
        : 0;

    // Aggregate net shares + cash flow per user across ALL trades (BUY and SELL)
    const byUser = new Map();
    allTrades.forEach(t => {
        const uid = t.user_id;
        if (!byUser.has(uid)) {
            byUser.set(uid, {
                yes: 0,
                no: 0,
                buyCost: 0,
                sellProceeds: 0,
                unresolvedTrades: [],
            });
        }
        const u = byUser.get(uid);
        const side = String(t.side || 'BUY').toUpperCase();
        const amt = Number(t.amount) || 0;
        if (side === 'SELL') {
            u.sellProceeds += Number(t.payout ?? t.cost_coins ?? 0) || 0;
        } else {
            const cc = Number(t.cost_coins) || 0;
            u.buyCost += cc > 0 ? cc : amt * (Number(t.price_at_trade) || 0.5) * 100;
        }
        if (String(t.direction).toUpperCase() === 'NO') {
            u.no += side === 'SELL' ? -amt : amt;
        } else {
            u.yes += side === 'SELL' ? -amt : amt;
        }
    });
    unresolved.forEach(t => {
        const u = byUser.get(t.user_id);
        if (u) u.unresolvedTrades.push(t);
    });

    let totalPayout = 0;
    const payouts = [];
    const now = new Date().toISOString();

    byUser.forEach((u, userId) => {
        if (u.unresolvedTrades.length === 0) return;

        const netYes = Math.max(0, u.yes);
        const netNo = Math.max(0, u.no);
        const winningShares = winning === 'YES' ? netYes : netNo;
        const basePayout = Math.round(winningShares * 100);
        const bonus = bonusRate > 0 ? Math.round(basePayout * bonusRate) : 0;
        const payout = basePayout + bonus;

        if (payout > 0) {
            ensureUserWallet(userId, 1000);
            db.run('UPDATE wallets SET coins = coins + ? WHERE user_id = ?', [payout, userId]);

            const description = bonus > 0
                ? `Payout: ${marketLabel} (${winning}) + Bingo Combo Bonus (+${Math.round(bonusRate * 100)}%)`
                : `Payout: ${marketLabel} (${winning})`;
            db.run(
                `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [uuidv4(), userId, 'earn', payout, description, now]
            );
        }

        // Mark every unresolved trade resolved; allocate the user payout across winning-direction trades
        const winTrades = u.unresolvedTrades.filter(t => String(t.direction).toUpperCase() === winning);
        const loseTrades = u.unresolvedTrades.filter(t => String(t.direction).toUpperCase() !== winning);
        const winAmountTotal = winTrades.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

        let remaining = payout;
        winTrades.forEach((t, idx) => {
            const isLast = idx === winTrades.length - 1;
            const part = isLast
                ? remaining
                : Math.round(payout * ((Number(t.amount) || 0) / (winAmountTotal || 1)));
            remaining -= part;
            db.run('UPDATE trades SET resolved = 1, payout = ? WHERE id = ?', [Math.max(0, part), t.id]);
        });
        loseTrades.forEach(t => {
            db.run('UPDATE trades SET resolved = 1, payout = 0 WHERE id = ?', [t.id]);
        });

        const deltaProfit = Math.round(payout + u.sellProceeds - u.buyCost);
        const isWin = payout > 0;
        const isLoss = payout <= 0;
        try {
            updateLeaderboardForUser(userId, deltaProfit, isWin, isLoss);
        } catch (err) {
            console.error('Leaderboard update error:', err.message);
        }

        totalPayout += payout;
        payouts.push({
            userId,
            payout,
            basePayout,
            bonus,
            bonusRate,
            winningShares,
            direction: winning,
            marketId,
            marketLabel,
        });
    });

    return { totalPayout, payouts, settledTrades: unresolved.length };
}

function determineDerivedOutcome(dm, board, lineStatesByCode, allSquaresResolved = false) {
    switch (dm.market_type) {
        case 'row':
        case 'col':
        case 'diag': {
            const ls = lineStatesByCode.get(dm.code);
            if (!ls) return allSquaresResolved ? 0 : null;
            if (ls.state === 'completed') return 1;
            if (ls.state === 'dead') return 0;
            return allSquaresResolved ? 0 : null;
        }
        case 'two_lines': {
            if (board.completedLineCount >= 2) return 1;
            if (board.completedLineCount + board.possibleLines.length < 2) return 0;
            return null;
        }
        case 'full_board': {
            if (board.isFullBoard) return 1;
            if (board.isFullBoardDead) return 0;
            return null;
        }
        default: {
            const ls = lineStatesByCode.get(dm.code);
            if (ls) {
                if (ls.state === 'completed') return 1;
                if (ls.state === 'dead') return 0;
            }
            return null;
        }
    }
}

function markBingoResolved(db, bingoId, now) {
    db.run(
        "UPDATE bingos SET status = 'resolved', resolved_at = ?, resolution_time = ? WHERE id = ?",
        [now, now, bingoId]
    );
}

// ---------------------------------------------------------------------------
// GET /api/bingos
// ---------------------------------------------------------------------------
router.get('/', (req, res) => {
    try {
        const db = getDb();
        const bingos = getAll(db.exec('SELECT * FROM bingos ORDER BY created_at DESC'));

        let result = bingos.map(bingo => enrichBingo(db, bingo));

        const { mode, category, status, search } = req.query;

        if (mode) {
            const wantedMode = normalizeGameMode(mode);
            result = result.filter(b => b.gameMode === wantedMode);
        }
        if (category) {
            const wantedCategory = String(category).toLowerCase();
            result = result.filter(b => String(b.category || '').toLowerCase() === wantedCategory);
        }
        if (status) {
            const wantedStatus = String(status).toLowerCase();
            result = result.filter(b => String(b.status || '').toLowerCase() === wantedStatus);
        }
        if (search) {
            const q = String(search).trim().toLowerCase();
            if (q) {
                result = result.filter(b => {
                    const haystack = [
                        b.title,
                        b.description,
                        b.category,
                        b.creatorName,
                        ...(b.tags || []),
                        ...(b.squares || []).map(s => s.description),
                    ]
                        .filter(Boolean)
                        .join(' ')
                        .toLowerCase();
                    return haystack.includes(q);
                });
            }
        }

        res.json(result);
    } catch (error) {
        console.error('Get bingos error:', error);
        res.status(500).json({ error: 'Failed to get bingos' });
    }
});

// ---------------------------------------------------------------------------
// GET /api/bingos/:id
// ---------------------------------------------------------------------------
router.get('/:id', (req, res) => {
    try {
        const db = getDb();
        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [req.params.id]));
        if (!bingo) return res.status(404).json({ error: 'Bingo not found' });

        res.json(enrichBingo(db, bingo, { includeDetails: true }));
    } catch (error) {
        console.error('Get bingo error:', error);
        res.status(500).json({ error: 'Failed to get bingo' });
    }
});

// ---------------------------------------------------------------------------
// POST /api/bingos — create a full market (any valid user can create)
// ---------------------------------------------------------------------------
router.post('/', (req, res) => {
    const db = getDb();
    let transactionOpen = false;
    try {
        const {
            title,
            description,
            category,
            gameMode,
            gridSize: rawGridSize,
            creatorId,
            endsAt,
            tags,
            squares,
            currency,
        } = req.body || {};

        if (!title || !String(title).trim() || !creatorId) {
            return res.status(400).json({ error: 'Missing required fields (title, creatorId)' });
        }

        const creator = getFirst(db.exec('SELECT * FROM users WHERE id = ?', [creatorId]));
        if (!creator) {
            return res.status(404).json({ error: 'Creator user not found' });
        }

        const parsedGridSize = parseGridSize(rawGridSize);
        if (parsedGridSize !== 3 && parsedGridSize !== 4) {
            return res.status(400).json({ error: 'gridSize must be 3 (3x3) or 4 (4x4)' });
        }
        const gridSize = parsedGridSize;
        const expectedSquares = gridSize * gridSize;

        if (!Array.isArray(squares)) {
            return res.status(400).json({ error: `squares array of ${expectedSquares} items is required` });
        }
        if (squares.length !== expectedSquares) {
            return res.status(400).json({
                error: `Exactly ${expectedSquares} squares are required for a ${gridSize}x${gridSize} board`,
                expected: expectedSquares,
                received: squares.length,
            });
        }

        // Normalize squares
        const normalizedSquares = squares.map((sq, index) => {
            const isObj = sq && typeof sq === 'object';
            const desc = String(isObj ? (sq.description ?? sq.text ?? sq.title ?? '') : (sq ?? '')).trim();
            const rawProb = isObj
                ? (sq.initialProbability ?? sq.initialProb ?? sq.probability ?? sq.prob ?? 0.5)
                : 0.5;
            let prob = Number(rawProb);
            if (!Number.isFinite(prob)) prob = 0.5;
            if (prob > 1 || prob < 0) prob = 0.5;
            prob = clamp(prob, 0.04, 0.96);
            return { description: desc || `Square ${index + 1}`, initialProbability: prob };
        });

        if (normalizedSquares.some(s => !s.description)) {
            return res.status(400).json({ error: 'Every square must have a description' });
        }

        const resolvedGameMode = normalizeGameMode(gameMode);
        const bingoId = uuidv4();
        const now = new Date().toISOString();
        const tagList = Array.isArray(tags)
            ? tags.map(t => String(t).trim()).filter(Boolean)
            : typeof tags === 'string'
                ? tags.split(',').map(t => t.trim()).filter(Boolean)
                : [];

        db.run('BEGIN TRANSACTION');
        transactionOpen = true;

        db.run(
            `INSERT INTO bingos
                (id, title, description, category, creator_id, status, game_mode, grid_size, currency, ends_at, tags, total_volume, created_at)
             VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, 0, ?)`,
            [
                bingoId,
                String(title).trim(),
                description || '',
                category || 'community',
                creatorId,
                resolvedGameMode,
                gridSize,
                currency || 'coins',
                endsAt || null,
                JSON.stringify(tagList),
                now,
            ]
        );

        const squareProbs = [];

        normalizedSquares.forEach((sq, index) => {
            const squareId = uuidv4();
            const { yesShares, noShares } = sharesForProbability(sq.initialProbability, LMSR_B);
            const price = round4(lmsrPrice(yesShares, noShares, LMSR_B));
            squareProbs[index] = price;

            db.run(
                `INSERT INTO bingo_squares
                    (id, bingo_id, description, outcome_type, initial_probability, status, resolved_outcome, position,
                     yes_shares, no_shares, liquidity, current_price, volume)
                 VALUES (?, ?, ?, 'boolean', ?, 'open', NULL, ?, ?, ?, ?, ?, 0)`,
                [
                    squareId,
                    bingoId,
                    sq.description,
                    sq.initialProbability,
                    index,
                    yesShares,
                    noShares,
                    LMSR_B,
                    price,
                ]
            );

            db.run(
                `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [uuidv4(), bingoId, squareId, price, 0, now]
            );
        });

        // Derived markets (rows / cols / diagonals / two_lines / full_board)
        const definitions = getDerivedMarketDefinitions(gridSize, resolvedGameMode);
        definitions.forEach(def => {
            const positions = def.marketType === 'two_lines' ? [] : (def.positions || []);
            const probability = estimateDerivedProbability(squareProbs, def.marketType, positions);
            const { yesShares, noShares } = sharesForProbability(probability, LMSR_B);
            const price = round4(lmsrPrice(yesShares, noShares, LMSR_B));
            const derivedId = `dm_${bingoId}_${def.code}`;

            db.run(
                `INSERT INTO bingo_derived_markets
                    (id, bingo_id, market_type, code, label, square_positions, multiplier, initial_probability,
                     yes_shares, no_shares, liquidity, current_price, volume, status, resolved_outcome)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', NULL)`,
                [
                    derivedId,
                    bingoId,
                    def.marketType,
                    def.code,
                    def.label,
                    JSON.stringify(positions),
                    def.multiplier || 1.0,
                    round4(probability),
                    yesShares,
                    noShares,
                    LMSR_B,
                    price,
                ]
            );

            db.run(
                `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [uuidv4(), bingoId, derivedId, price, 0, now]
            );
        });

        db.run('COMMIT');
        transactionOpen = false;

        saveDb();

        const created = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]));
        res.status(201).json({ ...enrichBingo(db, created), success: true });
    } catch (error) {
        if (transactionOpen) {
            try { db.run('ROLLBACK'); } catch { /* ignore */ }
        }
        console.error('Create bingo error:', error);
        console.error('Request body was:', JSON.stringify(req.body, null, 2));
        res.status(500).json({ error: 'Failed to create bingo', details: error.message });
    }
});

// ---------------------------------------------------------------------------
// POST /api/bingos/:id/squares/:squareId/resolve — live incremental resolution
// ---------------------------------------------------------------------------
router.post('/:id/squares/:squareId/resolve', (req, res) => {
    try {
        const db = getDb();
        const bingoId = req.params.id;
        const squareId = req.params.squareId;
        const { outcome: rawOutcome } = req.body || {};

        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]));
        if (!bingo) return res.status(404).json({ error: 'Bingo not found' });

        if (['resolved', 'ended', 'finalized'].includes(String(bingo.status || '').toLowerCase())) {
            return res.status(400).json({ error: 'Bingo is already finalized' });
        }

        const outcome = parseOutcome(rawOutcome);
        if (outcome === null) {
            return res.status(400).json({ error: 'Outcome must be 0/1 or YES/NO' });
        }

        const square = getFirst(
            db.exec('SELECT * FROM bingo_squares WHERE id = ? AND bingo_id = ?', [squareId, bingoId])
        );
        if (!square) return res.status(404).json({ error: 'Square not found' });

        const alreadyResolved = square.status === 'resolved' || (square.resolved_outcome !== null && square.resolved_outcome !== undefined);
        if (alreadyResolved) {
            if (parseOutcome(square.resolved_outcome) !== outcome) {
                return res.status(400).json({ error: 'Square is already resolved with a different outcome' });
            }
        }

        const now = new Date().toISOString();
        const gameMode = normalizeGameMode(bingo.game_mode);
        const gridSize = Number(bingo.grid_size) || 3;
        let payoutsDistributed = 0;
        const newlyResolvedMarkets = [];

        if (!alreadyResolved) {
            db.run(
                "UPDATE bingo_squares SET status = 'resolved', resolved_outcome = ?, current_price = ? WHERE id = ?",
                [outcome, outcome, squareId]
            );
            db.run(
                `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [uuidv4(), bingoId, squareId, outcome, 0, now]
            );

            const squareSettlement = settleMarketTrades(db, squareId, outcome);
            payoutsDistributed += squareSettlement.totalPayout;
        }

        const squares = getAll(
            db.exec('SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC', [bingoId])
        );
        const board = evaluateBoardState(squares, gridSize);
        const lineStatesByCode = new Map(board.lineStates.map(ls => [ls.code, ls]));

        const derivedRows = getAll(
            db.exec('SELECT * FROM bingo_derived_markets WHERE bingo_id = ? ORDER BY rowid ASC', [bingoId])
        );

        const resolveDerived = (dm, value) => {
            const settlement = resolveDerivedMarketRow(db, dm, value);
            payoutsDistributed += settlement.totalPayout;
            newlyResolvedMarkets.push({
                ...parseDerivedMarket(dm),
                status: 'resolved',
                resolvedOutcome: value,
                outcome: value,
                payout: settlement.totalPayout,
                payouts: settlement.payouts,
            });
        };

        if (gameMode === 'first_to_line' && board.completedLineCount > 0) {
            // First completed line wins immediately; every other line is settled as NO.
            derivedRows.forEach(dm => {
                if (dm.status === 'resolved' || (dm.resolved_outcome !== null && dm.resolved_outcome !== undefined)) return;
                if (['row', 'col', 'diag'].includes(dm.market_type)) {
                    resolveDerived(dm, board.completedLines.includes(dm.code) ? 1 : 0);
                } else {
                    const determined = determineDerivedOutcome(dm, board, lineStatesByCode, true);
                    resolveDerived(dm, determined === null ? 0 : determined);
                }
            });
            markBingoResolved(db, bingoId, now);
        } else {
            derivedRows.forEach(dm => {
                if (dm.status === 'resolved' || (dm.resolved_outcome !== null && dm.resolved_outcome !== undefined)) return;
                const determined = determineDerivedOutcome(dm, board, lineStatesByCode, false);
                if (determined !== null) {
                    resolveDerived(dm, determined);
                }
            });

            if (board.openCount === 0 || board.isFullBoard) {
                // Resolve any stragglers (should already be determined once every square is known)
                derivedRows.forEach(dm => {
                    const fresh = getFirst(db.exec('SELECT * FROM bingo_derived_markets WHERE id = ?', [dm.id]));
                    if (fresh && fresh.status !== 'resolved' && (fresh.resolved_outcome === null || fresh.resolved_outcome === undefined)) {
                        resolveDerived(fresh, 0);
                    }
                });
                markBingoResolved(db, bingoId, now);
            }
        }

        saveDb();

        const updatedBingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]));
        const enriched = enrichBingo(db, updatedBingo, { includeDetails: true });

        broadcastMarketUpdate(req, {
            bingoId,
            type: 'square_resolved',
            squareId,
            outcome,
            bingo: enriched,
            newlyResolvedMarkets,
            payoutsDistributed,
        });

        res.json({
            success: true,
            bingo: enriched,
            newlyResolvedMarkets,
            payoutsDistributed,
        });
    } catch (error) {
        console.error('Square resolve error:', error);
        res.status(500).json({ error: 'Failed to resolve square', details: error.message });
    }
});

// ---------------------------------------------------------------------------
// POST /api/bingos/:id/resolve — finalize entire bingo
// ---------------------------------------------------------------------------
router.post('/:id/resolve', (req, res) => {
    try {
        const db = getDb();
        const bingoId = req.params.id;
        const { outcomeResults } = req.body || {};

        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]));
        if (!bingo) return res.status(404).json({ error: 'Bingo not found' });

        const squares = getAll(
            db.exec('SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC', [bingoId])
        );
        const gridSize = Number(bingo.grid_size) || Math.round(Math.sqrt(squares.length)) || 3;
        const now = new Date().toISOString();
        let payoutsDistributed = 0;

        const getOutcomeForSquare = (sq, index) => {
            const raw = outcomeResults;
            if (raw === null || raw === undefined) return 0; // omitted => MISS

            if (Array.isArray(raw)) {
                const objItems = raw.filter(item => item && typeof item === 'object');
                if (objItems.length > 0) {
                    const hasIds = objItems.some(item =>
                        item.squareId !== undefined || item.square_id !== undefined || item.id !== undefined
                    );
                    if (hasIds) {
                        const match = objItems.find(item =>
                            (item.squareId ?? item.square_id ?? item.id) === sq.id
                        );
                        if (match) {
                            const val = parseOutcome(match.outcome ?? match.result ?? match.value ?? match.resolvedOutcome);
                            if (val !== null) return val;
                        }
                        return 0;
                    }
                    // Object array without IDs: fall back to positional
                    const positional = raw[index];
                    if (positional && typeof positional === 'object') {
                        const val = parseOutcome(
                            positional.outcome ?? positional.result ?? positional.value ?? positional.resolvedOutcome
                        );
                        if (val !== null) return val;
                    }
                    return 0;
                }
                // Primitive array indexed by position
                const item = raw[index];
                if (item === undefined || item === null) return 0;
                const val = parseOutcome(item);
                return val !== null ? val : 0;
            }

            if (typeof raw === 'object') {
                if (Object.prototype.hasOwnProperty.call(raw, sq.id)) {
                    const val = parseOutcome(raw[sq.id]);
                    if (val !== null) return val;
                }
                if (Object.prototype.hasOwnProperty.call(raw, String(sq.position))) {
                    const val = parseOutcome(raw[String(sq.position)]);
                    if (val !== null) return val;
                }
                return 0;
            }

            const val = parseOutcome(raw);
            return val !== null ? val : 0;
        };

        squares.forEach((sq, index) => {
            const alreadyResolved = sq.status === 'resolved' || (sq.resolved_outcome !== null && sq.resolved_outcome !== undefined);
            if (alreadyResolved) return;

            const outcome = getOutcomeForSquare(sq, index);

            db.run(
                "UPDATE bingo_squares SET status = 'resolved', resolved_outcome = ?, current_price = ? WHERE id = ?",
                [outcome, outcome, sq.id]
            );
            db.run(
                `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [uuidv4(), bingoId, sq.id, outcome, 0, now]
            );

            const settlement = settleMarketTrades(db, sq.id, outcome);
            payoutsDistributed += settlement.totalPayout;
        });

        const updatedSquares = getAll(
            db.exec('SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC', [bingoId])
        );
        const board = evaluateBoardState(updatedSquares, gridSize);
        const lineStatesByCode = new Map(board.lineStates.map(ls => [ls.code, ls]));

        const derivedRows = getAll(
            db.exec('SELECT * FROM bingo_derived_markets WHERE bingo_id = ? ORDER BY rowid ASC', [bingoId])
        );
        derivedRows.forEach(dm => {
            const alreadyResolved = dm.status === 'resolved' || (dm.resolved_outcome !== null && dm.resolved_outcome !== undefined);
            if (alreadyResolved) return;
            const determined = determineDerivedOutcome(dm, board, lineStatesByCode, true);
            const settlement = resolveDerivedMarketRow(db, dm, determined === null ? 0 : determined);
            payoutsDistributed += settlement.totalPayout;
        });

        markBingoResolved(db, bingoId, now);
        saveDb();

        const updatedBingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]));
        const enriched = enrichBingo(db, updatedBingo, { includeDetails: true });

        broadcastMarketUpdate(req, {
            bingoId,
            type: 'bingo_resolved',
            bingo: enriched,
            payoutsDistributed,
        });

        res.json({
            success: true,
            bingo: enriched,
            payoutsDistributed,
        });
    } catch (error) {
        console.error('Resolve error:', error);
        res.status(500).json({ error: 'Failed to resolve bingo', details: error.message });
    }
});

export default router;
export { parseOutcome, parseOutcome as normalizeOutcome, settleMarketTrades, enrichBingo };
