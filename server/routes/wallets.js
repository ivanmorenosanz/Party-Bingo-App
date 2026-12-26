import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb, saveDb, getFirst, getAll, ensureUserWallet } from '../db.js';

const router = express.Router();

const STARTING_COINS = 1000;
const TOPUP_AMOUNT = 500;
const TOPUP_CAP = 5000;

function parseAmount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n);
}

function recordTransaction(db, userId, type, amount, description) {
    db.run(
        `INSERT INTO transactions (id, user_id, type, amount, description, timestamp)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [uuidv4(), userId, type, amount, description, new Date().toISOString()]
    );
}

// GET /api/wallets/:userId
router.get('/:userId', (req, res) => {
    try {
        const db = getDb();
        const wallet = ensureUserWallet(req.params.userId, STARTING_COINS);
        if (!wallet) {
            return res.status(404).json({ error: 'Wallet not found' });
        }

        const transactions = getAll(db.exec(
            'SELECT * FROM transactions WHERE user_id = ? ORDER BY timestamp DESC LIMIT 100',
            [req.params.userId]
        ));

        res.json({
            coins: Number(wallet.coins) || 0,
            transactions: transactions.map(t => ({
                id: t.id,
                type: t.type,
                amount: t.amount,
                description: t.description,
                timestamp: t.timestamp,
            })),
        });
    } catch (error) {
        console.error('Get wallet error:', error);
        res.status(500).json({ error: 'Failed to get wallet' });
    }
});

// POST /api/wallets/:userId/earn
router.post('/:userId/earn', (req, res) => {
    try {
        const db = getDb();
        const { amount, reason } = req.body || {};
        const userId = req.params.userId;
        const value = parseAmount(amount);

        if (value === null) {
            return res.status(400).json({ error: 'Invalid amount' });
        }

        const wallet = ensureUserWallet(userId, STARTING_COINS);
        const newBalance = (Number(wallet.coins) || 0) + value;
        db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);

        recordTransaction(db, userId, 'earn', value, reason || 'Reward');

        saveDb();
        res.json({ coins: newBalance, success: true });
    } catch (error) {
        console.error('Earn coins error:', error);
        res.status(500).json({ error: 'Failed to add coins' });
    }
});

// POST /api/wallets/:userId/spend
router.post('/:userId/spend', (req, res) => {
    try {
        const db = getDb();
        const { amount, reason } = req.body || {};
        const userId = req.params.userId;
        const value = parseAmount(amount);

        if (value === null) {
            return res.status(400).json({ error: 'Invalid amount' });
        }

        // Ensure the wallet exists using the safe helper (no nonexistent columns).
        const wallet = ensureUserWallet(userId, STARTING_COINS);
        const currentCoins = Number(wallet.coins) || 0;

        if (currentCoins < value) {
            return res.status(400).json({ error: 'Insufficient coins', success: false, coins: currentCoins });
        }

        const newBalance = currentCoins - value;
        db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);

        recordTransaction(db, userId, 'spend', value, reason || 'Purchase');

        saveDb();
        res.json({ coins: newBalance, success: true });
    } catch (error) {
        console.error('Spend coins error:', error);
        res.status(500).json({ error: 'Failed to spend coins' });
    }
});

// POST /api/wallets/:userId/topup (demo faucet: +500 coins, capped at TOPUP_CAP)
router.post('/:userId/topup', (req, res) => {
    try {
        const db = getDb();
        const userId = req.params.userId;

        const wallet = ensureUserWallet(userId, STARTING_COINS);
        const currentCoins = Number(wallet.coins) || 0;

        if (currentCoins >= TOPUP_CAP) {
            return res.status(400).json({
                error: 'Top-up cap reached',
                success: false,
                coins: currentCoins,
                cap: TOPUP_CAP,
            });
        }

        const added = Math.min(TOPUP_AMOUNT, TOPUP_CAP - currentCoins);
        const newBalance = currentCoins + added;
        db.run('UPDATE wallets SET coins = ? WHERE user_id = ?', [newBalance, userId]);

        recordTransaction(db, userId, 'earn', added, `Demo faucet top-up (+${added} coins)`);

        saveDb();
        res.json({
            coins: newBalance,
            added,
            cap: TOPUP_CAP,
            success: true,
        });
    } catch (error) {
        console.error('Top-up coins error:', error);
        res.status(500).json({ error: 'Failed to top up coins' });
    }
});

export default router;
