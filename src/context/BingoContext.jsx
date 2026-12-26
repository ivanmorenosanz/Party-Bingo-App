import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { bingosAPI } from '../api/client';

const BingoContext = createContext(null);

function parseTags(tags) {
    if (Array.isArray(tags)) return tags.filter(Boolean).map(String);
    if (typeof tags === 'string' && tags.trim()) {
        try {
            const parsed = JSON.parse(tags);
            if (Array.isArray(parsed)) return parsed.filter(Boolean).map(String);
        } catch {
            return tags.split(',').map((t) => t.trim()).filter(Boolean);
        }
    }
    return [];
}

function normalizeSquare(square, index, bingoId) {
    const currentPrice = Number(square?.currentPrice ?? square?.current_price ?? 0.5);
    const resolvedOutcome =
        square?.resolvedOutcome !== undefined
            ? square.resolvedOutcome
            : square?.resolved_outcome !== undefined
                ? square.resolved_outcome
                : null;
    return {
        ...square,
        id: square?.id,
        bingoId: square?.bingoId ?? square?.bingo_id ?? bingoId,
        description: square?.description || `Square ${index + 1}`,
        position: Number.isInteger(square?.position) ? square.position : index,
        status: square?.status || 'open',
        currentPrice,
        current_price: currentPrice,
        yesPrice: Number(square?.yesPrice ?? currentPrice),
        noPrice: Number(square?.noPrice ?? Math.round((1 - currentPrice) * 10000) / 10000),
        yesShares: Number(square?.yesShares ?? square?.yes_shares ?? 0),
        noShares: Number(square?.noShares ?? square?.no_shares ?? 0),
        liquidity: Number(square?.liquidity) || 100,
        volume: Number(square?.volume) || 0,
        resolvedOutcome,
        resolved_outcome: resolvedOutcome,
    };
}

function normalizeDerivedMarket(market, index, bingoId) {
    const currentPrice = Number(market?.currentPrice ?? market?.current_price ?? 0.25);
    return {
        ...market,
        id: market?.id,
        bingoId: market?.bingoId ?? market?.bingo_id ?? bingoId,
        marketType: market?.marketType ?? market?.market_type ?? 'row',
        code: market?.code || `M${index + 1}`,
        label: market?.label || 'Market',
        squarePositions: Array.isArray(market?.squarePositions)
            ? market.squarePositions
            : Array.isArray(market?.square_positions)
                ? market.square_positions
                : [],
        multiplier: Number(market?.multiplier ?? 1),
        currentPrice,
        yesPrice: Number(market?.yesPrice ?? currentPrice),
        noPrice: Number(market?.noPrice ?? Math.round((1 - currentPrice) * 10000) / 10000),
        yesShares: Number(market?.yesShares ?? market?.yes_shares ?? 0),
        noShares: Number(market?.noShares ?? market?.no_shares ?? 0),
        liquidity: Number(market?.liquidity) || 100,
        volume: Number(market?.volume) || 0,
        status: market?.status || 'open',
        resolvedOutcome:
            market?.resolvedOutcome !== undefined
                ? market.resolvedOutcome
                : market?.resolved_outcome !== undefined
                    ? market.resolved_outcome
                    : null,
    };
}

/**
 * Normalize a server bingo payload into the canonical UI shape.
 * Never fabricates mock fields — only renames/coerces what the API returns.
 */
export function normalizeBingo(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = raw.id;
    const gridSize = Number(raw.gridSize ?? raw.grid_size) || 3;
    const squares = Array.isArray(raw.squares)
        ? raw.squares.map((s, i) => normalizeSquare(s, i, id))
        : [];
    const derivedMarkets = Array.isArray(raw.derivedMarkets)
        ? raw.derivedMarkets.map((m, i) => normalizeDerivedMarket(m, i, id))
        : Array.isArray(raw.derived_markets)
            ? raw.derived_markets.map((m, i) => normalizeDerivedMarket(m, i, id))
            : [];

    return {
        ...raw,
        id,
        title: raw.title || 'Untitled Market',
        description: raw.description || '',
        category: raw.category || 'community',
        creatorId: raw.creatorId ?? raw.creator_id ?? null,
        creatorName: raw.creatorName ?? raw.creator ?? raw.creator_name ?? 'Unknown',
        status: raw.status || 'open',
        gameMode: raw.gameMode ?? raw.game_mode ?? 'market_bingo',
        gridSize,
        currency: raw.currency || 'coins',
        endsAt: raw.endsAt ?? raw.ends_at ?? null,
        tags: parseTags(raw.tags),
        totalVolume: Number(raw.totalVolume ?? raw.total_volume ?? 0) || 0,
        createdAt: raw.createdAt ?? raw.created_at ?? null,
        resolutionTime: raw.resolutionTime ?? raw.resolution_time ?? null,
        resolvedAt: raw.resolvedAt ?? raw.resolved_at ?? null,
        traderCount: Number(raw.traderCount ?? raw.trader_count ?? 0) || 0,
        squares,
        derivedMarkets,
        boardState: raw.boardState || raw.board_state || null,
    };
}

export function BingoProvider({ children }) {
    const [bingos, setBingos] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const refreshBingos = useCallback(async (filters = {}) => {
        setLoading(true);
        try {
            const list = await bingosAPI.getAll(filters || {});
            const normalized = (Array.isArray(list) ? list : [])
                .map(normalizeBingo)
                .filter(Boolean);
            setBingos(normalized);
            setError(null);
            return normalized;
        } catch (err) {
            setError(err?.message || 'Failed to load markets');
            return [];
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        refreshBingos();
    }, [refreshBingos]);

    const upsertBingo = useCallback((bingo) => {
        if (!bingo?.id) return;
        setBingos((prev) => {
            const idx = prev.findIndex((b) => b.id === bingo.id);
            if (idx === -1) return [bingo, ...prev];
            const next = [...prev];
            next[idx] = bingo;
            return next;
        });
    }, []);

    const getBingoById = useCallback(
        (id) => bingos.find((b) => b.id === id) || null,
        [bingos]
    );

    const fetchBingoDetail = useCallback(async (id) => {
        const data = await bingosAPI.getById(id);
        const normalized = normalizeBingo(data);
        if (normalized) upsertBingo(normalized);
        return normalized;
    }, [upsertBingo]);

    const createBingo = useCallback(async (data) => {
        const result = await bingosAPI.create(data);
        const normalized = normalizeBingo(result);
        if (normalized) upsertBingo(normalized);
        return normalized;
    }, [upsertBingo]);

    const resolveSquare = useCallback(async (bingoId, squareId, outcome) => {
        const result = await bingosAPI.resolveSquare(bingoId, squareId, { outcome });
        const normalized = normalizeBingo(result?.bingo);
        if (normalized) upsertBingo(normalized);
        return { ...result, bingo: normalized || result?.bingo };
    }, [upsertBingo]);

    const resolveBingo = useCallback(async (bingoId, outcomeResults) => {
        const result = await bingosAPI.resolve(bingoId, outcomeResults);
        const normalized = normalizeBingo(result?.bingo);
        if (normalized) upsertBingo(normalized);
        return { ...result, bingo: normalized || result?.bingo };
    }, [upsertBingo]);

    const searchBingos = useCallback((query) => {
        const q = String(query || '').trim().toLowerCase();
        if (!q) return bingos;
        return bingos.filter((b) =>
            b.title.toLowerCase().includes(q) ||
            (b.description || '').toLowerCase().includes(q) ||
            (b.creatorName || '').toLowerCase().includes(q) ||
            (b.tags || []).some((t) => String(t).toLowerCase().includes(q)) ||
            (b.squares || []).some((s) => (s.description || '').toLowerCase().includes(q))
        );
    }, [bingos]);

    const value = useMemo(
        () => ({
            bingos,
            loading,
            error,
            refreshBingos,
            getBingoById,
            fetchBingoDetail,
            createBingo,
            resolveSquare,
            resolveBingo,
            // Legacy helper
            searchBingos,
        }),
        [
            bingos,
            loading,
            error,
            refreshBingos,
            getBingoById,
            fetchBingoDetail,
            createBingo,
            resolveSquare,
            resolveBingo,
            searchBingos,
        ]
    );

    return <BingoContext.Provider value={value}>{children}</BingoContext.Provider>;
}

export function useBingo() {
    const context = useContext(BingoContext);
    if (!context) {
        throw new Error('useBingo must be used within a BingoProvider');
    }
    return context;
}
