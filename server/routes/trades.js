import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb, saveDb, getFirst, getAll, ensureUserWallet } from '../db.js';
import { normalizeGameMode, LMSR_B, calculateBuyQuote, calculateSellQuote } from '../../shared/gameModes.js';

const router = express.Router();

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

function loadMarketInfo(db, marketId) {
    const sq = getFirst(db.exec('SELECT * FROM bingo_squares WHERE id = ?', [marketId]));
    if (sq) {
        return {
            kind: 'square',
            id: sq.id,
            bingoId: sq.bingo_id,
            marketType: 'square',
            code: null,
            label: sq.description,
            positions: [sq.position],
            multiplier: 1,
            status: sq.status || 'open',
            resolvedOutcome: sq.resolved_outcome === undefined ? null : sq.resolved_outcome,
            currentPrice: Number(sq.current_price ?? 0.5),
        };
    }

    const dm = getFirst(db.exec('SELECT * FROM bingo_derived_markets WHERE id = ?', [marketId]));
    if (dm) {
        let positions = safeJsonParse(dm.square_positions, []);
        if (!Array.isArray(positions)) positions = [];
        return {
            kind: 'derived',
            id: dm.id,
            bingoId: dm.bingo_id,
            marketType: dm.market_type,
            code: dm.code,
            label: dm.label,
            positions,
            multiplier: Number(dm.multiplier ?? 1),
            status: dm.status || 'open',
            resolvedOutcome: dm.resolved_outcome === undefined ? null : dm.resolved_outcome,
            currentPrice: Number(dm.current_price ?? 0.25),
        };
    }

    return null;
}

// ---------------------------------------------------------------------------
// GET /api/trades/user/:userId — trade history (squares + derived markets)
// ---------------------------------------------------------------------------
router.get('/user/:userId', (req, res) => {
    try {
        const db = getDb();
        const trades = getAll(db.exec(`
            SELECT t.*,
                   COALESCE(s.description, d.label, 'Market') AS square_description,
                   COALESCE(s.description, d.label, 'Market') AS market_label,
                   COALESCE(b.title, '') AS bingo_title,
                   b.game_mode AS game_mode
            FROM trades t
            LEFT JOIN bingo_squares s ON s.id = COALESCE(t.market_id, t.square_id)
            LEFT JOIN bingo_derived_markets d ON d.id = COALESCE(t.market_id, t.square_id)
            LEFT JOIN bingos b ON b.id = COALESCE(t.bingo_id, s.bingo_id, d.bingo_id)
            WHERE t.user_id = ?
            ORDER BY t.timestamp DESC
        `, [req.params.userId]));

        res.json(trades.map(t => ({
            ...t,
            side: String(t.side || 'BUY').toUpperCase(),
            shares: Number(t.amount) || 0,
            costCoins: Number(t.cost_coins) || 0,
            resolved: Boolean(Number(t.resolved)),
            marketLabel: t.market_label,
            gameMode: normalizeGameMode(t.game_mode),
        })));
    } catch (error) {
        console.error('Get trades error:', error);
        res.status(500).json({ error: 'Failed to get trades' });
    }
});

// ---------------------------------------------------------------------------
// GET /api/trades/positions/:userId — real server-computed portfolio positions
// ---------------------------------------------------------------------------
router.get('/positions/:userId', (req, res) => {
    try {
        const db = getDb();
        const userId = req.params.userId;

        const rows = getAll(db.exec(
            'SELECT * FROM trades WHERE user_id = ? ORDER BY timestamp ASC',
            [userId]
        ));

        // Group trades by market + direction
        const groups = new Map();
        rows.forEach(t => {
            const marketId = t.market_id || t.square_id;
            if (!marketId) return;
            const direction = String(t.direction || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES';
            const key = `${marketId}|${direction}`;
            if (!groups.has(key)) {
                groups.set(key, { marketId, direction, trades: [] });
            }
            groups.get(key).trades.push(t);
        });

        const marketCache = new Map();
        const bingoCache = new Map();

        const getMarket = (marketId) => {
            if (!marketCache.has(marketId)) marketCache.set(marketId, loadMarketInfo(db, marketId));
            return marketCache.get(marketId);
        };
        const getBingo = (bingoId) => {
            if (!bingoId) return null;
            if (!bingoCache.has(bingoId)) {
                bingoCache.set(
                    bingoId,
                    getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [bingoId]))
                );
            }
            return bingoCache.get(bingoId);
        };

        const positions = [];

        groups.forEach(({ marketId, direction, trades }) => {
            const market = getMarket(marketId);
            if (!market) return;
            const bingo = getBingo(market.bingoId);
            const gameMode = normalizeGameMode(bingo?.game_mode);

            let boughtShares = 0;
            let soldShares = 0;
            let buyCost = 0;
            let sellProceeds = 0;
            let lastTradeAt = null;

            trades.forEach(t => {
                const side = String(t.side || 'BUY').toUpperCase();
                const amount = Number(t.amount) || 0;
                const ts = t.timestamp || null;
                if (ts && (!lastTradeAt || ts > lastTradeAt)) lastTradeAt = ts;

                if (side === 'SELL') {
                    soldShares += amount;
                    sellProceeds += Number(t.payout ?? t.cost_coins ?? 0) || 0;
                } else {
                    boughtShares += amount;
                    const cc = Number(t.cost_coins) || 0;
                    buyCost += cc > 0
                        ? cc
                        : amount * (Number(t.price_at_trade) || 0.5) * 100;
                }
            });

            const netShares = Math.max(0, boughtShares - soldShares);

            const resolvedOutcome = market.resolvedOutcome !== null && market.resolvedOutcome !== undefined
                ? Number(market.resolvedOutcome)
                : null;
            const isResolved = resolvedOutcome !== null;

            const currentPrice = isResolved ? resolvedOutcome : market.currentPrice;

            const bonusRate = isResolved && gameMode === 'progressive' && market.kind === 'derived'
                ? (PROGRESSIVE_BONUS_RATES[market.marketType] || 0)
                : 0;

            const isWinningDirection = isResolved && netShares > 0 && (
                (direction === 'YES' && resolvedOutcome === 1) ||
                (direction === 'NO' && resolvedOutcome === 0)
            );

            const settledPayout = isWinningDirection
                ? Math.round(netShares * 100 * (1 + bonusRate))
                : 0;

            let status;
            if (isResolved) {
                if (netShares <= 0) status = 'closed';
                else status = isWinningDirection ? 'won' : 'lost';
            } else {
                status = netShares <= 0 ? 'closed' : 'open';
            }

            const currentValue = status === 'open'
                ? Math.round(netShares * (direction === 'YES' ? currentPrice : 1 - currentPrice) * 100)
                : isResolved
                    ? settledPayout
                    : 0;

            const avgEntryPrice = boughtShares > 0 ? buyCost / (boughtShares * 100) : 0;

            // Cost-basis split between sold and remaining shares
            const costBasisSold = boughtShares > 0 ? buyCost * (soldShares / boughtShares) : 0;
            const costBasisRemaining = buyCost - costBasisSold;

            const realizedPnl = sellProceeds - costBasisSold + (isResolved ? settledPayout - costBasisRemaining : 0);
            const unrealizedPnl = status === 'open' ? currentValue - costBasisRemaining : 0;

            positions.push({
                positionId: `${marketId}:${direction}`,
                userId,
                bingoId: market.bingoId,
                bingoTitle: bingo?.title || '',
                gameMode,
                marketId,
                marketKind: market.kind === 'square' ? 'square' : market.marketType,
                marketType: market.marketType,
                marketLabel: market.label,
                code: market.code || null,
                multiplier: market.multiplier,
                direction,
                side: direction,
                boughtShares,
                soldShares,
                netShares,
                totalInvested: Math.round(buyCost),
                realizedProceeds: Math.round(sellProceeds),
                avgEntryPrice: Math.round(avgEntryPrice * 10000) / 10000,
                currentPrice,
                currentValue,
                settledPayout,
                unrealizedPnl: Math.round(unrealizedPnl),
                realizedPnl: Math.round(realizedPnl),
                bonusRate,
                bonusPercent: Math.round(bonusRate * 100),
                status,
                resolvedOutcome,
                lastTradeAt,
            });
        });

        // Sort: open positions first, then most recent activity
        positions.sort((a, b) => {
            const aOpen = a.status === 'open' ? 0 : 1;
            const bOpen = b.status === 'open' ? 0 : 1;
            if (aOpen !== bOpen) return aOpen - bOpen;
            if (a.lastTradeAt && b.lastTradeAt) return b.lastTradeAt.localeCompare(a.lastTradeAt);
            return 0;
        });

        const summary = positions.reduce((acc, p) => {
            acc.totalInvested += p.totalInvested;
            if (p.status === 'open') {
                acc.openValue += p.currentValue;
                acc.activeCount += 1;
            } else {
                acc.settledCount += 1;
            }
            acc.unrealizedPnl += p.unrealizedPnl;
            acc.realizedPnl += p.realizedPnl;
            acc.totalPayout += p.settledPayout;
            if (p.status === 'won') acc.wins += 1;
            if (p.status === 'lost') acc.losses += 1;
            return acc;
        }, {
            totalInvested: 0,
            openValue: 0,
            unrealizedPnl: 0,
            realizedPnl: 0,
            totalPayout: 0,
            wins: 0,
            losses: 0,
            activeCount: 0,
            settledCount: 0,
        });

        const decided = summary.wins + summary.losses;
        res.json({
            positions,
            summary: {
                totalInvested: summary.totalInvested,
                openValue: summary.openValue,
                unrealizedPnl: summary.unrealizedPnl,
                realizedPnl: summary.realizedPnl,
                totalPayout: summary.totalPayout,
                winRate: decided > 0 ? Math.round((summary.wins / decided) * 10000) / 100 : 0,
                activeCount: summary.activeCount,
                settledCount: summary.settledCount,
            },
        });
    } catch (error) {
        console.error('Get positions error:', error);
        res.status(500).json({ error: 'Failed to get positions' });
    }
});

// ---------------------------------------------------------------------------
// POST /api/trades — legacy endpoint, executes LMSR trade on a square market
// ---------------------------------------------------------------------------
router.post('/', (req, res) => {
    try {
        const db = getDb();
        const { userId, squareId, direction: rawDirection, amount, shares: rawShares, side: rawSide } = req.body || {};

        if (!userId || !squareId) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const shares = Number(rawShares ?? amount);
        if (!Number.isFinite(shares) || shares <= 0) {
            return res.status(400).json({ error: 'Invalid amount' });
        }

        const direction = String(rawDirection || '').toUpperCase();
        if (direction !== 'YES' && direction !== 'NO') {
            return res.status(400).json({ error: 'Direction must be YES or NO' });
        }
        const side = String(rawSide || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';

        const square = getFirst(db.exec('SELECT * FROM bingo_squares WHERE id = ?', [squareId]));
        if (!square) return res.status(404).json({ error: 'Square not found' });

        const marketStatus = String(square.status || 'open').toLowerCase();
        if (marketStatus !== 'open' || (square.resolved_outcome !== null && square.resolved_outcome !== undefined)) {
            return res.status(400).json({ error: 'Square is not open for trading' });
        }

        const bingo = getFirst(db.exec('SELECT * FROM bingos WHERE id = ?', [square.bingo_id]));
        if (!bingo) return res.status(400).json({ error: 'Market not found' });

        if (bingo.creator_id === userId) {
            return res.status(403).json({ error: 'You cannot trade on your own market' });
        }

        if (['resolved', 'ended', 'finalized'].includes(String(bingo.status || '').toLowerCase())) {
            return res.status(400).json({ error: 'Market is not open for trading' });
        }

        if (bingo.ends_at && new Date(bingo.ends_at) < new Date()) {
            return res.status(400).json({ error: 'Market has ended. Awaiting result.' });
        }

        const qYes = Number(square.yes_shares) || 0;
        const qNo = Number(square.no_shares) || 0;
        const liquidity = Number(square.liquidity) || LMSR_B;
        const wallet = ensureUserWallet(userId, 1000);
        const walletCoins = Number(wallet?.coins) || 0;
        const now = new Date().toISOString();
        const tradeId = uuidv4();
        let quote;
        let newBalance;
        let volumeDelta;
        let newYes;
        let newNo;
        let newPrice;

        if (side === 'BUY') {
            quote = calculateBuyQuote(qYes, qNo, direction, shares, liquidity);
            if (walletCoins < quote.costCoins) {
                return res.status(400).json({ error: 'Insufficient funds', cost: quote.costCoins, balance: walletCoins });
            }
            newBalance = walletCoins - quote.costCoins;
            db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);
            newYes = quote.newYesShares;
            newNo = quote.newNoShares;
            newPrice = quote.newPrice;
            volumeDelta = quote.costCoins;

            db.run(
                `INSERT INTO trades
                    (id, user_id, bingo_id, market_id, square_id, market_kind, side, direction, amount,
                     price_at_trade, cost_coins, payout, resolved, timestamp)
                 VALUES (?, ?, ?, ?, ?, 'square', 'BUY', ?, ?, ?, ?, 0, 0, ?)`,
                [tradeId, userId, square.bingo_id, square.id, square.id, direction, shares, quote.avgPrice, quote.costCoins, now]
            );
            db.run(
                `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
                 VALUES (?, ?, 'spend', ?, ?, ?)`,
                [uuidv4(), userId, quote.costCoins, `BUY ${direction} ${shares} shares on ${square.description}`, now]
            );
        } else {
            const netRow = getFirst(db.exec(
                `SELECT COALESCE(SUM(CASE WHEN UPPER(COALESCE(side, 'BUY')) = 'SELL' THEN -amount ELSE amount END), 0) AS net
                 FROM trades WHERE user_id = ? AND UPPER(direction) = ? AND (market_id = ? OR square_id = ?)`,
                [userId, direction, square.id, square.id]
            ));
            const netShares = Math.max(0, Number(netRow?.net) || 0);
            if (shares > netShares + 1e-9) {
                return res.status(400).json({ error: 'Insufficient shares to sell', available: netShares });
            }
            quote = calculateSellQuote(qYes, qNo, direction, shares, liquidity);
            newBalance = walletCoins + quote.proceedsCoins;
            db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);
            newYes = quote.newYesShares;
            newNo = quote.newNoShares;
            newPrice = quote.newPrice;
            volumeDelta = quote.proceedsCoins;

            db.run(
                `INSERT INTO trades
                    (id, user_id, bingo_id, market_id, square_id, market_kind, side, direction, amount,
                     price_at_trade, cost_coins, payout, resolved, timestamp)
                 VALUES (?, ?, ?, ?, ?, 'square', 'SELL', ?, ?, ?, 0, ?, 1, ?)`,
                [tradeId, userId, square.bingo_id, square.id, square.id, direction, shares, quote.avgPrice, quote.proceedsCoins, now]
            );
            db.run(
                `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
                 VALUES (?, ?, 'earn', ?, ?, ?)`,
                [uuidv4(), userId, quote.proceedsCoins, `SELL ${direction} ${shares} shares on ${square.description}`, now]
            );
        }

        db.run(
            'UPDATE bingo_squares SET yes_shares = ?, no_shares = ?, current_price = ?, volume = COALESCE(volume, 0) + ? WHERE id = ?',
            [newYes, newNo, newPrice, volumeDelta, square.id]
        );
        db.run(
            'UPDATE bingos SET total_volume = COALESCE(total_volume, 0) + ? WHERE id = ?',
            [volumeDelta, square.bingo_id]
        );
        db.run(
            `INSERT INTO price_history (id, bingo_id, market_id, price, volume, timestamp)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [uuidv4(), square.bingo_id, square.id, newPrice, Math.max(1, Math.round(shares)), now]
        );

        saveDb();

        const io = req.app.get('io');
        if (io && typeof io.to === 'function') {
            try {
                io.to(`market:${square.bingo_id}`).emit('market_update', {
                    bingoId: square.bingo_id,
                    type: 'trade',
                    marketId: square.id,
                    side,
                    direction,
                    shares,
                    newPrice,
                });
            } catch (err) {
                console.error('Socket emit error:', err.message);
            }
        }

        res.status(201).json({
            success: true,
            tradeId,
            cost: quote.costCoins ?? 0,
            proceeds: quote.proceedsCoins ?? 0,
            quote,
            newBalance,
            newPrice,
            shares,
            market: {
                id: square.id,
                marketId: square.id,
                yesShares: newYes,
                noShares: newNo,
                currentPrice: newPrice,
                yesPrice: newPrice,
                noPrice: Math.round((1 - newPrice) * 10000) / 10000,
                volume: (Number(square.volume) || 0) + volumeDelta,
            },
        });
    } catch (error) {
        console.error('Place trade error:', error);
        res.status(500).json({ error: 'Failed to place trade' });
    }
});

export default router;
