import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb, saveDb, getFirst, getAll, ensureUserWallet } from '../db.js';
import {
    LMSR_B,
    normalizeGameMode,
    evaluateBoardState,
    calculateBuyQuote,
    calculateSellQuote,
} from '../../shared/gameModes.js';

const router = express.Router();

function safeJsonParse(value, fallback) {
    try {
        const parsed = JSON.parse(value);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

function round4(n) {
    return Math.round(n * 10000) / 10000;
}

function parseSquare(row) {
    const currentPrice = Number(row.current_price ?? 0.5);
    return {
        id: row.id,
        bingoId: row.bingo_id,
        position: row.position,
        description: row.description,
        initialProbability: Number(row.initial_probability ?? 0.5),
        status: row.status || 'open',
        currentPrice,
        yesPrice: currentPrice,
        noPrice: round4(1 - currentPrice),
        yesShares: Number(row.yes_shares) || 0,
        noShares: Number(row.no_shares) || 0,
        liquidity: Number(row.liquidity) || LMSR_B,
        volume: Number(row.volume) || 0,
        resolvedOutcome: row.resolved_outcome === undefined ? null : row.resolved_outcome,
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

// Resolve a market id to either a square or a derived market
function findMarket(db, marketId) {
    const square = getFirst(db.exec('SELECT * FROM bingo_squares WHERE id = ?', [marketId]));
    if (square) {
        return {
            kind: 'square',
            id: square.id,
            row: square,
            bingoId: square.bingo_id,
            marketType: 'square',
            code: null,
            label: square.description,
            multiplier: 1,
            positions: [square.position],
            status: square.status || 'open',
            resolvedOutcome: square.resolved_outcome === undefined ? null : square.resolved_outcome,
            liquidity: Number(square.liquidity) || LMSR_B,
            yesShares: Number(square.yes_shares) || 0,
            noShares: Number(square.no_shares) || 0,
            currentPrice: Number(square.current_price ?? 0.5),
            volume: Number(square.volume) || 0,
        };
    }

    const dm = getFirst(db.exec('SELECT * FROM bingo_derived_markets WHERE id = ?', [marketId]));
    if (dm) {
        let positions = safeJsonParse(dm.square_positions, []);
        if (!Array.isArray(positions)) positions = [];
        return {
            kind: 'derived',
            id: dm.id,
            row: dm,
            bingoId: dm.bingo_id,
            marketType: dm.market_type,
            code: dm.code,
            label: dm.label,
            multiplier: Number(dm.multiplier ?? 1),
            positions,
            status: dm.status || 'open',
            resolvedOutcome: dm.resolved_outcome === undefined ? null : dm.resolved_outcome,
            liquidity: Number(dm.liquidity) || LMSR_B,
            yesShares: Number(dm.yes_shares) || 0,
            noShares: Number(dm.no_shares) || 0,
            currentPrice: Number(dm.current_price ?? 0.25),
            volume: Number(dm.volume) || 0,
        };
    }

    return null;
}

function getNetShares(db, userId, marketId, direction) {
    const row = getFirst(db.exec(
        `SELECT COALESCE(SUM(CASE WHEN UPPER(COALESCE(side, 'BUY')) = 'SELL' THEN -amount ELSE amount END), 0) AS net
         FROM trades
         WHERE user_id = ? AND UPPER(direction) = ? AND (market_id = ? OR square_id = ?)`,
        [userId, direction, marketId, marketId]
    ));
    return Math.max(0, Number(row?.net) || 0);
}

function updateMarketBook(db, market, newYes, newNo, newPrice, volumeDelta) {
    if (market.kind === 'square') {
        db.run(
            `UPDATE bingo_squares
             SET yes_shares = ?, no_shares = ?, current_price = ?, volume = COALESCE(volume, 0) + ?
             WHERE id = ?`,
            [newYes, newNo, newPrice, volumeDelta, market.id]
        );
    } else {
        db.run(
            `UPDATE bingo_derived_markets
             SET yes_shares = ?, no_shares = ?, current_price = ?, volume = COALESCE(volume, 0) + ?
             WHERE id = ?`,
            [newYes, newNo, newPrice, volumeDelta, market.id]
        );
    }
    if (volumeDelta > 0) {
        db.run(
            'UPDATE bingos SET total_volume = COALESCE(total_volume, 0) + ? WHERE id = ?',
            [volumeDelta, market.bingoId]
        );
    }
}

function buildMarketPayload(market, newYes, newNo, newPrice, volumeDelta) {
    return {
        id: market.id,
        marketId: market.id,
        bingoId: market.bingoId,
        kind: market.kind,
        marketKind: market.kind === 'square' ? 'square' : market.marketType,
        marketType: market.marketType,
        code: market.code,
        label: market.label,
        description: market.kind === 'square' ? market.label : undefined,
        squarePositions: market.positions,
        multiplier: market.multiplier,
        yesShares: newYes,
        noShares: newNo,
        currentPrice: newPrice,
        yesPrice: newPrice,
        noPrice: round4(1 - newPrice),
        volume: market.volume + volumeDelta,
        liquidity: market.liquidity,
        status: 'open',
        resolvedOutcome: market.resolvedOutcome,
    };
}

function emitMarketUpdate(req, payload) {
    const io = req.app.get('io');
    if (!io) return;
    try {
        if (typeof io.to === 'function' && payload.bingoId) {
            io.to(`market:${payload.bingoId}`).emit('market_update', payload);
        }
    } catch (err) {
        console.error('Socket emit error:', err.message);
    }
}

// ---------------------------------------------------------------------------
// GET /api/markets/:bingoId — squares + derived markets + board state
// ---------------------------------------------------------------------------
router.get('/:bingoId', (req, res) => {
    try {
        const db = getDb();
        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [req.params.bingoId]));
        const rawSquares = getAll(db.exec(
            'SELECT * FROM bingo_squares WHERE bingo_id = ? ORDER BY position ASC',
            [req.params.bingoId]
        ));
        const rawDerived = getAll(db.exec(
            'SELECT * FROM bingo_derived_markets WHERE bingo_id = ? ORDER BY rowid ASC',
            [req.params.bingoId]
        ));

        if (!bingo && rawSquares.length === 0 && rawDerived.length === 0) {
            return res.status(404).json({ error: 'No squares found' });
        }

        const gridSize = Number(bingo?.grid_size) || Math.round(Math.sqrt(rawSquares.length)) || 3;
        const gameMode = normalizeGameMode(bingo?.game_mode);

        let effectiveStatus = bingo?.status || 'open';
        if (effectiveStatus === 'open' && bingo?.ends_at && new Date(bingo.ends_at) < new Date()) {
            effectiveStatus = 'pending_result';
        }

        res.json({
            bingoId: req.params.bingoId,
            bingo: bingo || null,
            gameMode,
            gridSize,
            status: effectiveStatus,
            squares: rawSquares.map(parseSquare),
            derivedMarkets: rawDerived.map(parseDerivedMarket),
            derived: {
                lines: rawDerived
                    .filter(dm => ['row', 'col', 'diag'].includes(dm.market_type))
                    .map(dm => {
                        const parsed = parseDerivedMarket(dm);
                        return {
                            index: parsed.code,
                            code: parsed.code,
                            squares: parsed.squarePositions,
                            probability: parsed.currentPrice,
                            type: parsed.marketType,
                            id: parsed.id,
                            label: parsed.label,
                        };
                    }),
                blackout: (() => {
                    const fb = rawDerived.find(dm => dm.market_type === 'full_board');
                    return fb ? Number(fb.current_price) : 0;
                })(),
            },
            boardState: evaluateBoardState(rawSquares, gridSize),
        });
    } catch (error) {
        console.error('Get markets error:', error);
        res.status(500).json({ error: 'Failed to get markets' });
    }
});

// ---------------------------------------------------------------------------
// GET /api/markets/:marketId/price — quote for squares AND derived markets
// ---------------------------------------------------------------------------
router.get('/:marketId/price', (req, res) => {
    try {
        const db = getDb();
        const market = findMarket(db, req.params.marketId);
        if (!market) {
            return res.status(404).json({ error: 'Market not found' });
        }

        let shares = Number(req.query.shares ?? req.query.amount ?? 1);
        if (!Number.isFinite(shares) || shares <= 0) shares = 1;

        let direction = String(req.query.direction || 'YES').toUpperCase();
        if (direction !== 'YES' && direction !== 'NO') direction = 'YES';

        const side = String(req.query.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';

        const qYes = market.yesShares;
        const qNo = market.noShares;
        const liquidity = market.liquidity || LMSR_B;

        const payload = {
            marketId: market.id,
            marketKind: market.kind === 'square' ? 'square' : market.marketType,
            marketType: market.marketType,
            currentPrice: market.currentPrice,
            marketStatus: market.status,
            direction,
            side,
            shares,
        };

        if (side === 'BUY') {
            const quote = calculateBuyQuote(qYes, qNo, direction, shares, liquidity);
            Object.assign(payload, quote, {
                cost: quote.costCoins,
                costCoins: quote.costCoins,
                proceeds: 0,
                proceedsCoins: 0,
                pricePerShare: quote.avgPrice,
            });
        } else {
            const quote = calculateSellQuote(qYes, qNo, direction, shares, liquidity);
            Object.assign(payload, quote, {
                cost: 0,
                costCoins: 0,
                proceeds: quote.proceedsCoins,
                proceedsCoins: quote.proceedsCoins,
                pricePerShare: quote.avgPrice,
                maxPayout: shares * 100,
            });
        }

        // Optional user context (max shares sellable / net position)
        if (req.query.userId) {
            const netYes = getNetShares(db, req.query.userId, market.id, 'YES');
            const netNo = getNetShares(db, req.query.userId, market.id, 'NO');
            payload.userPosition = {
                YES: netYes,
                NO: netNo,
                availableShares: direction === 'YES' ? netYes : netNo,
            };
        }

        res.json(payload);
    } catch (error) {
        console.error('Get price error:', error);
        res.status(500).json({ error: 'Failed to get price' });
    }
});

// ---------------------------------------------------------------------------
// POST /api/markets/:marketId/trade — unified LMSR BUY & SELL
// ---------------------------------------------------------------------------
router.post('/:marketId/trade', (req, res) => {
    try {
        const db = getDb();
        const marketId = req.params.marketId;
        const {
            userId,
            direction: rawDirection,
            side: rawSide,
            shares: rawShares,
            amount: rawAmount,
        } = req.body || {};

        const shares = Number(rawShares ?? rawAmount);
        if (!userId || !Number.isFinite(shares) || shares <= 0) {
            return res.status(400).json({ error: 'Invalid request: userId and positive shares are required' });
        }

        const direction = String(rawDirection || '').toUpperCase();
        if (direction !== 'YES' && direction !== 'NO') {
            return res.status(400).json({ error: 'Direction must be YES or NO' });
        }

        const side = String(rawSide || 'BUY').toUpperCase();
        if (side !== 'BUY' && side !== 'SELL') {
            return res.status(400).json({ error: 'Side must be BUY or SELL' });
        }

        const market = findMarket(db, marketId);
        if (!market) {
            return res.status(404).json({ error: 'Market not found' });
        }

        // Reject if market or parent bingo is already resolved
        const marketResolved = ['resolved', 'settled', 'ended', 'closed'].includes(String(market.status || '').toLowerCase())
            || (market.resolvedOutcome !== null && market.resolvedOutcome !== undefined);
        if (marketResolved) {
            return res.status(400).json({ error: 'Market is resolved and no longer tradable' });
        }

        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [market.bingoId]));
        if (!bingo) {
            return res.status(404).json({ error: 'Parent bingo not found' });
        }
        if (['resolved', 'ended', 'finalized'].includes(String(bingo.status || '').toLowerCase())) {
            return res.status(400).json({ error: 'Parent bingo is resolved and no longer tradable' });
        }

        const qYes = market.yesShares;
        const qNo = market.noShares;
        const liquidity = market.liquidity || LMSR_B;
        const now = new Date().toISOString();
        const marketKind = market.kind === 'square' ? 'square' : market.marketType;
        const squareIdForTrade = market.id; // keeps NOT NULL legacy constraint satisfied for derived markets too

        let wallet = ensureUserWallet(userId, 1000);
        const walletCoins = Number(wallet?.coins) || 0;

        let quote;
        let newBalance;
        let newYes;
        let newNo;
        let newPrice;
        let volumeDelta;
        let trade;
        let volumeMetric;

        if (side === 'BUY') {
            quote = calculateBuyQuote(qYes, qNo, direction, shares, liquidity);

            if (walletCoins < quote.costCoins) {
                return res.status(400).json({
                    error: 'Insufficient funds',
                    cost: quote.costCoins,
                    balance: walletCoins,
                });
            }

            newBalance = walletCoins - quote.costCoins;
            db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);

            newYes = quote.newYesShares;
            newNo = quote.newNoShares;
            newPrice = quote.newPrice;
            volumeDelta = quote.costCoins;
            volumeMetric = Math.max(1, Math.round(shares));

            const tradeId = uuidv4();
            db.run(
                `INSERT INTO trades
                    (id, user_id, bingo_id, market_id, square_id, market_kind, side, direction, amount,
                     price_at_trade, cost_coins, payout, resolved, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?, 'BUY', ?, ?, ?, ?, 0, 0, ?)`,
                [
                    tradeId,
                    userId,
                    market.bingoId,
                    market.id,
                    squareIdForTrade,
                    marketKind,
                    direction,
                    shares,
                    quote.avgPrice,
                    quote.costCoins,
                    now,
                ]
            );

            db.run(
                `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
                 VALUES (?, ?, 'spend', ?, ?, ?)`,
                [
                    uuidv4(),
                    userId,
                    quote.costCoins,
                    `BUY ${direction} ${shares} shares @ ${Math.round(quote.avgPrice * 100)}% on ${market.label}`,
                    now,
                ]
            );

            trade = {
                id: tradeId,
                userId,
                bingoId: market.bingoId,
                marketId: market.id,
                squareId: squareIdForTrade,
                marketKind,
                side: 'BUY',
                direction,
                shares,
                amount: shares,
                costCoins: quote.costCoins,
                proceedsCoins: 0,
                priceAtTrade: quote.avgPrice,
                payout: 0,
                resolved: false,
                timestamp: now,
            };
        } else {
            const netShares = getNetShares(db, userId, market.id, direction);
            if (shares > netShares + 1e-9) {
                return res.status(400).json({
                    error: 'Insufficient shares to sell',
                    available: netShares,
                    requested: shares,
                });
            }

            quote = calculateSellQuote(qYes, qNo, direction, shares, liquidity);

            newBalance = walletCoins + quote.proceedsCoins;
            db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);

            newYes = quote.newYesShares;
            newNo = quote.newNoShares;
            newPrice = quote.newPrice;
            volumeDelta = quote.proceedsCoins;
            volumeMetric = Math.max(1, Math.round(shares));

            const tradeId = uuidv4();
            db.run(
                `INSERT INTO trades
                    (id, user_id, bingo_id, market_id, square_id, market_kind, side, direction, amount,
                     price_at_trade, cost_coins, payout, resolved, timestamp)
                 VALUES (?, ?, ?, ?, ?, ?, 'SELL', ?, ?, ?, 0, ?, 1, ?)`,
                [
                    tradeId,
                    userId,
                    market.bingoId,
                    market.id,
                    squareIdForTrade,
                    marketKind,
                    direction,
                    shares,
                    quote.avgPrice,
                    quote.proceedsCoins,
                    now,
                ]
            );

            db.run(
                `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
                 VALUES (?, ?, 'earn', ?, ?, ?)`,
                [
                    uuidv4(),
                    userId,
                    quote.proceedsCoins,
                    `SELL ${direction} ${shares} shares @ ${Math.round(quote.avgPrice * 100)}% on ${market.label}`,
                    now,
                ]
            );

            trade = {
                id: tradeId,
                userId,
                bingoId: market.bingoId,
                marketId: market.id,
                squareId: squareIdForTrade,
                marketKind,
                side: 'SELL',
                direction,
                shares,
                amount: shares,
                costCoins: 0,
                proceedsCoins: quote.proceedsCoins,
                priceAtTrade: quote.avgPrice,
                payout: quote.proceedsCoins,
                resolved: true,
                timestamp: now,
            };
        }

        // Update market book + volume + price history
        updateMarketBook(db, market, newYes, newNo, newPrice, volumeDelta);

        db.run(
            `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), market.bingoId, market.id, newPrice, volumeMetric, now]
        );

        saveDb();

        const updatedMarket = buildMarketPayload(market, newYes, newNo, newPrice, volumeDelta);

        emitMarketUpdate(req, {
            bingoId: market.bingoId,
            type: 'trade',
            marketId: market.id,
            marketKind,
            side,
            direction,
            shares,
            trade,
            quote,
            market: updatedMarket,
            newPrice,
            yesPrice: newPrice,
            noPrice: round4(1 - newPrice),
        });

        res.json({
            success: true,
            trade,
            quote: { ...quote, side, direction, shares, avgPrice: quote.avgPrice },
            market: updatedMarket,
            newBalance,
        });
    } catch (error) {
        console.error('Trade error:', error);
        res.status(500).json({ error: 'Failed to execute trade', details: error.message });
    }
});

export default router;
