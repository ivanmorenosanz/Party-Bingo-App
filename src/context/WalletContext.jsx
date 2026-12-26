import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { walletsAPI } from '../api/client';

const WalletContext = createContext(null);

export function WalletProvider({ children }) {
    const { user } = useAuth();
    const userId = user?.id || null;

    const [coins, setCoins] = useState(0);
    const [transactions, setTransactions] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const refreshWallet = useCallback(async () => {
        if (!userId) {
            setCoins(0);
            setTransactions([]);
            setError(null);
            return null;
        }
        setLoading(true);
        try {
            const data = await walletsAPI.get(userId);
            setCoins(Number(data.coins) || 0);
            setTransactions(data.transactions || []);
            setError(null);
            return data;
        } catch (err) {
            console.warn('Failed to fetch wallet:', err);
            setError(err?.message || 'Failed to load wallet');
            return null;
        } finally {
            setLoading(false);
        }
    }, [userId]);

    // Load wallet whenever the authenticated user changes
    useEffect(() => {
        refreshWallet();
    }, [refreshWallet]);

    /**
     * Apply an authoritative balance returned by a server mutation
     * (trade response `newBalance`, earn/spend/topup response `coins`).
     * This NEVER triggers another wallet mutation, so there is no double-charge.
     */
    const syncBalance = useCallback((newBalance) => {
        const next = Number(newBalance);
        if (Number.isFinite(next)) {
            setCoins(next);
        }
    }, []);

    const earnCoins = useCallback(async (amount, reason = 'Reward') => {
        if (!userId) return false;
        const value = Number(amount);
        if (!Number.isFinite(value) || value <= 0) return false;
        try {
            const data = await walletsAPI.earn(userId, value, reason);
            if (data?.coins !== undefined) syncBalance(data.coins);
            refreshWallet();
            return true;
        } catch (err) {
            console.warn('Failed to earn coins:', err);
            return false;
        }
    }, [userId, syncBalance, refreshWallet]);

    const spendCoins = useCallback(async (amount, reason = 'Purchase') => {
        if (!userId) return false;
        const value = Number(amount);
        if (!Number.isFinite(value) || value <= 0) return false;
        if (coins < value) return false;
        try {
            const data = await walletsAPI.spend(userId, value, reason);
            if (data?.coins !== undefined) syncBalance(data.coins);
            refreshWallet();
            return data?.success !== false;
        } catch (err) {
            // Server rejected (e.g. insufficient coins) — resync with authoritative balance if provided
            if (err?.data?.coins !== undefined) syncBalance(err.data.coins);
            console.warn('Failed to spend coins:', err);
            return false;
        }
    }, [userId, coins, syncBalance, refreshWallet]);

    const topupCoins = useCallback(async () => {
        if (!userId) return { success: false, error: 'Not authenticated' };
        try {
            const data = await walletsAPI.topup(userId);
            if (data?.coins !== undefined) syncBalance(data.coins);
            refreshWallet();
            return { ...data, success: data?.success !== false };
        } catch (err) {
            if (err?.data?.coins !== undefined) syncBalance(err.data.coins);
            return {
                success: false,
                error: err?.message || 'Top-up failed',
                ...(err?.data || {}),
            };
        }
    }, [userId, syncBalance, refreshWallet]);

    const canAfford = useCallback((amount) => coins >= Number(amount || 0), [coins]);

    const value = useMemo(
        () => ({
            coins,
            transactions,
            loading,
            error,
            refreshWallet,
            syncBalance,
            earnCoins,
            spendCoins,
            topupCoins,
            canAfford,
            // Legacy read-only field (cash economy was never wired to the backend)
            cash: 0,
        }),
        [
            coins,
            transactions,
            loading,
            error,
            refreshWallet,
            syncBalance,
            earnCoins,
            spendCoins,
            topupCoins,
            canAfford,
        ]
    );

    return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
    const context = useContext(WalletContext);
    if (!context) {
        throw new Error('useWallet must be used within a WalletProvider');
    }
    return context;
}
