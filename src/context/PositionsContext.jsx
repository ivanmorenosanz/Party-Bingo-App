import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { tradesAPI } from '../api/client';

const PositionsContext = createContext(null);

const EMPTY_SUMMARY = {
    totalInvested: 0,
    openValue: 0,
    unrealizedPnl: 0,
    realizedPnl: 0,
    totalPayout: 0,
    winRate: 0,
    activeCount: 0,
    settledCount: 0,
};

export function PositionsProvider({ children }) {
    const { user } = useAuth();
    const userId = user?.id || null;

    const [positions, setPositions] = useState([]);
    const [summary, setSummary] = useState(EMPTY_SUMMARY);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);

    const refreshPositions = useCallback(async () => {
        if (!userId) {
            setPositions([]);
            setSummary(EMPTY_SUMMARY);
            setError(null);
            return null;
        }
        setLoading(true);
        try {
            const data = await tradesAPI.getPositions(userId);
            setPositions(Array.isArray(data.positions) ? data.positions : []);
            setSummary({ ...EMPTY_SUMMARY, ...(data.summary || {}) });
            setError(null);
            return data;
        } catch (err) {
            console.warn('Failed to fetch positions:', err);
            setError(err?.message || 'Failed to load positions');
            return null;
        } finally {
            setLoading(false);
        }
    }, [userId]);

    useEffect(() => {
        refreshPositions();
    }, [refreshPositions]);

    const getPositionForMarket = useCallback((marketId, direction) => {
        if (!marketId) return null;
        const dir = direction ? String(direction).toUpperCase() : null;
        return (
            positions.find((p) => {
                const idMatch = p.marketId === marketId || p.positionId === marketId;
                if (!idMatch) return false;
                if (!dir) return true;
                return String(p.direction || p.side || '').toUpperCase() === dir;
            }) || null
        );
    }, [positions]);

    const getPositionsForBingo = useCallback(
        (bingoId) => positions.filter((p) => p.bingoId === bingoId),
        [positions]
    );

    const activePositions = useMemo(
        () => positions.filter((p) => p.status === 'open' && Number(p.netShares) > 0),
        [positions]
    );

    const activePositionsCount = useMemo(() => {
        if (Number.isFinite(Number(summary.activeCount)) && summary.activeCount > 0) {
            return Number(summary.activeCount);
        }
        return activePositions.length;
    }, [summary.activeCount, activePositions.length]);

    const value = useMemo(
        () => ({
            positions,
            summary,
            loading,
            error,
            refreshPositions,
            getPositionForMarket,
            activePositionsCount,
            // Legacy helpers (now backed by real server positions)
            getPositionsForBingo,
            getAllPositions: () => positions,
            getPortfolioValue: () => Number(summary.openValue) || 0,
            getTotalInvested: () => Number(summary.totalInvested) || 0,
        }),
        [
            positions,
            summary,
            loading,
            error,
            refreshPositions,
            getPositionForMarket,
            activePositionsCount,
            getPositionsForBingo,
        ]
    );

    return <PositionsContext.Provider value={value}>{children}</PositionsContext.Provider>;
}

export function usePositions() {
    const context = useContext(PositionsContext);
    if (!context) {
        throw new Error('usePositions must be used within a PositionsProvider');
    }
    return context;
}
