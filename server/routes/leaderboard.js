import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb, saveDb, getFirst, getAll, parseUserRow } from '../db.js';

const router = express.Router();

const DEFAULT_AVATAR = {
    character: 'warrior',
    frame: 'default',
    background: 'purple',
    badge: null,
    effect: null,
};

function parseAvatar(raw) {
    if (!raw) return { ...DEFAULT_AVATAR };
    if (typeof raw === 'object') return raw;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : { ...DEFAULT_AVATAR };
    } catch {
        return { ...DEFAULT_AVATAR };
    }
}

function formatEntry(e, index) {
    const wins = Number(e.wins) || 0;
    const losses = Number(e.losses) || 0;
    const totalPredictions = Number(e.total_predictions) || (wins + losses);
    const winRate = e.win_rate !== null && e.win_rate !== undefined
        ? Number(e.win_rate)
        : (wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0);

    return {
        rank: index + 1,
        userId: e.user_id,
        username: e.username || 'Anonymous',
        avatar: parseAvatar(e.avatar),
        score: Math.round((Number(e.score) || 0) * 100) / 100,
        netProfit: Number(e.net_profit) || 0,
        wins,
        losses,
        totalPredictions,
        winRate: Math.round(winRate * 100) / 100,
        currentStreak: Number(e.current_streak) || 0,
    };
}

// Scoring functions (kept for /refresh)
const MAX_PROFIT_LOG = 5;

const calculateProfitScore = (netProfit) => {
    const profitLog = Math.log10(Math.max(netProfit, 1));
    return Math.min((profitLog / MAX_PROFIT_LOG) * 100, 100);
};

const calculateWinRateScore = (wins, total) => {
    if (total < 10) return 0;
    return (wins / total) * 100;
};

const calculateActivityScore = (total) => {
    return Math.min(Math.log2(total + 1) * 10, 100);
};

const calculateStreakBonus = (streak) => {
    return Math.min(streak * 2, 20);
};

const calculateScore = (stats) => {
    const { netProfit = 0, wins = 0, losses = 0, currentStreak = 0 } = stats;
    const total = wins + losses;

    return (
        (calculateProfitScore(netProfit) * 0.40) +
        (calculateWinRateScore(wins, total) * 0.35) +
        (calculateActivityScore(total) * 0.15) +
        (calculateStreakBonus(currentStreak) * 0.10)
    );
};

// GET /api/leaderboard?timeframe=weekly
router.get('/', (req, res) => {
    try {
        const db = getDb();
        const timeframe = req.query.timeframe || 'weekly';

        let rows = getAll(db.exec(
            `SELECT l.*, u.avatar AS avatar
             FROM leaderboard l
             LEFT JOIN users u ON u.id = l.user_id
             WHERE l.timeframe = ?
             ORDER BY l.score DESC, l.win_rate DESC, l.net_profit DESC, l.wins DESC
             LIMIT 50`,
            [timeframe]
        ));

        // Fallback: if the requested timeframe has no rows yet, aggregate from all_time
        if (rows.length === 0 && timeframe !== 'all_time') {
            const fallback = getAll(db.exec(
                `SELECT l.*, u.avatar AS avatar
                 FROM leaderboard l
                 LEFT JOIN users u ON u.id = l.user_id
                 WHERE l.timeframe = 'all_time'
                 ORDER BY l.score DESC, l.win_rate DESC, l.net_profit DESC, l.wins DESC
                 LIMIT 50`
            ));
            if (fallback.length > 0) rows = fallback;
        }

        const entries = rows.map((e, index) => formatEntry(e, index));

        res.json({
            timeframe,
            entries,
        });
    } catch (error) {
        console.error('Get leaderboard error:', error);
        res.status(500).json({ error: 'Failed to get leaderboard' });
    }
});

// GET /api/leaderboard/user/:userId
router.get('/user/:userId', (req, res) => {
    try {
        const db = getDb();
        const timeframe = req.query.timeframe || 'weekly';

        const entry = getFirst(db.exec(
            `SELECT l.*, u.avatar AS avatar
             FROM leaderboard l
             LEFT JOIN users u ON u.id = l.user_id
             WHERE l.user_id = ? AND l.timeframe = ?`,
            [req.params.userId, timeframe]
        ));

        if (!entry) {
            return res.json({ rank: null, entry: null });
        }

        const rankResult = getFirst(db.exec(
            `SELECT COUNT(*) AS rank FROM leaderboard
             WHERE timeframe = ? AND (score > ? OR (score = ? AND net_profit > ?))`,
            [timeframe, entry.score, entry.score, entry.net_profit]
        ));

        const rank = (Number(rankResult?.rank) || 0) + 1;

        let formatted = formatEntry(entry, 0);
        formatted = { ...formatted, rank };

        res.json({
            rank,
            entry: formatted,
        });
    } catch (error) {
        console.error('Get user leaderboard error:', error);
        res.status(500).json({ error: 'Failed to get user leaderboard' });
    }
});

// POST /api/leaderboard/refresh (Admin/Dev - recalculate all scores)
router.post('/refresh', (req, res) => {
    try {
        const db = getDb();
        const timeframe = req.body?.timeframe || 'weekly';

        const users = getAll(db.exec('SELECT * FROM users'));

        users.forEach(userRow => {
            const user = parseUserRow(userRow);
            const ursStats = user.stats?.urs || { correctTrades: 0, totalTrades: 0, resolvedTrades: 0 };

            const stats = {
                netProfit: (ursStats.correctTrades || 0) * 50,
                wins: ursStats.correctTrades || 0,
                losses: Math.max(0, (ursStats.resolvedTrades || 0) - (ursStats.correctTrades || 0)),
                currentStreak: user.stats?.currentStreak || 0,
            };

            const score = calculateScore(stats);
            const total = stats.wins + stats.losses;
            const winRate = total > 0 ? (stats.wins / total) * 100 : 0;

            db.run(`
                INSERT INTO leaderboard (id, user_id, username, timeframe, score, net_profit, wins, losses, total_predictions, win_rate, current_streak, last_updated)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, timeframe) DO UPDATE SET
                    username = excluded.username,
                    score = excluded.score,
                    net_profit = excluded.net_profit,
                    wins = excluded.wins,
                    losses = excluded.losses,
                    total_predictions = excluded.total_predictions,
                    win_rate = excluded.win_rate,
                    current_streak = excluded.current_streak,
                    last_updated = excluded.last_updated
            `, [
                uuidv4(),
                user.id,
                user.username,
                timeframe,
                score,
                stats.netProfit,
                stats.wins,
                stats.losses,
                total,
                winRate,
                stats.currentStreak,
                new Date().toISOString()
            ]);
        });

        saveDb();
        res.json({ success: true, message: `Refreshed ${users.length} entries for ${timeframe}` });
    } catch (error) {
        console.error('Refresh leaderboard error:', error);
        res.status(500).json({ error: 'Failed to refresh leaderboard' });
    }
});

export default router;
