import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { usersAPI, getToken, setToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [pendingVerification, setPendingVerification] = useState(null);

    // Restore an existing session from the server (token lives in localStorage)
    useEffect(() => {
        let cancelled = false;

        const restoreSession = async () => {
            const token = getToken();
            if (token) {
                try {
                    const userData = await usersAPI.getSession();
                    if (!cancelled && userData) {
                        setUser(userData);
                    }
                } catch (error) {
                    // Only discard the token when the server explicitly rejects it
                    if (error?.status === 401 || error?.status === 403 || error?.status === 404) {
                        setToken(null);
                    }
                    if (!cancelled) setUser(null);
                }
            }
            if (!cancelled) setLoading(false);
        };

        restoreSession();
        return () => {
            cancelled = true;
        };
    }, []);

    // Throw away any stale legacy localStorage user blob from older builds
    useEffect(() => {
        try {
            localStorage.removeItem('bingo_user');
        } catch {
            // Ignore
        }
    }, []);

    const refreshUser = useCallback(async () => {
        if (!getToken()) {
            setUser(null);
            return null;
        }
        try {
            const userData = await usersAPI.getSession();
            setUser(userData);
            return userData;
        } catch (error) {
            if (error?.status === 401 || error?.status === 403 || error?.status === 404) {
                setToken(null);
                setUser(null);
            }
            return null;
        }
    }, []);

    const login = useCallback(async (email, password) => {
        const userData = await usersAPI.login(email, password);
        setUser(userData);
        return userData;
    }, []);

    const signup = useCallback(async (username, email, password) => {
        try {
            const userData = await usersAPI.signup(username, email, password);
            setUser(userData);
            return { success: true, user: userData };
        } catch (error) {
            return { success: false, error: error?.message || 'Signup failed' };
        }
    }, []);

    const loginAsGuest = useCallback(async () => {
        const userData = await usersAPI.guest();
        setUser(userData);
        return userData;
    }, []);

    const logout = useCallback(async () => {
        await usersAPI.logout();
        setUser(null);
        setPendingVerification(null);
        try {
            localStorage.removeItem('bingo_user');
        } catch {
            // Ignore
        }
    }, []);

    const updateProfile = useCallback(async (updates) => {
        if (!user?.id) throw new Error('Not authenticated');
        const updated = await usersAPI.update(user.id, updates);
        setUser((prev) => ({
            ...(prev || {}),
            ...(updated || {}),
            // Preserve coins if the server response omitted them
            coins: updated?.coins ?? prev?.coins,
        }));
        return updated;
    }, [user?.id]);

    // Legacy profile helpers — all funnel through updateProfile
    const updateAvatar = useCallback(async (cosmetic) => {
        if (!user) return;
        const newAvatar = { ...(user.avatar || {}), ...cosmetic };
        await updateProfile({ avatar: newAvatar });
    }, [user, updateProfile]);

    const addCosmetic = useCallback(async (cosmeticId) => {
        if (!user) return;
        const existing = Array.isArray(user.ownedCosmetics) ? user.ownedCosmetics : [];
        if (existing.includes(cosmeticId)) return;
        await updateProfile({ ownedCosmetics: [...existing, cosmeticId] });
    }, [user, updateProfile]);

    const addReward = useCallback(async (rewardId) => {
        if (!user) return;
        const existing = Array.isArray(user.rewards) ? user.rewards : [];
        if (existing.includes(rewardId)) return;
        await updateProfile({ rewards: [...existing, rewardId] });
    }, [user, updateProfile]);

    const updateStats = useCallback(async (stats) => {
        if (!user) return;
        const newStats = { ...(user.stats || {}), ...stats };
        await updateProfile({ stats: newStats });
    }, [user, updateProfile]);

    // Legacy email-verification stubs (signup auto-verifies on the server)
    const verifyEmail = useCallback((code) => {
        if (!pendingVerification) return { success: false, error: 'No pending verification' };
        if (code !== pendingVerification.code) return { success: false, error: 'Invalid verification code' };
        setPendingVerification(null);
        return { success: true };
    }, [pendingVerification]);

    const resendVerificationCode = useCallback(() => {
        if (!pendingVerification) return { success: false };
        const newCode = Math.floor(100000 + Math.random() * 900000).toString();
        setPendingVerification((prev) => ({ ...prev, code: newCode }));
        return { success: true, code: newCode };
    }, [pendingVerification]);

    const upgradeFromGuest = useCallback(async () => {
        await logout();
        return { needsSignup: true };
    }, [logout]);

    const isGuest = Boolean(user?.isGuest);
    const isVerified = Boolean(user?.isVerified);
    const isAuthenticated = Boolean(user);

    const value = useMemo(
        () => ({
            user,
            loading,
            isAuthenticated,
            isGuest,
            isVerified,
            pendingVerification,
            login,
            signup,
            loginAsGuest,
            logout,
            updateProfile,
            refreshUser,
            // Legacy helpers kept for existing screens
            verifyEmail,
            resendVerificationCode,
            upgradeFromGuest,
            updateAvatar,
            addCosmetic,
            addReward,
            updateStats,
        }),
        [
            user,
            loading,
            isAuthenticated,
            isGuest,
            isVerified,
            pendingVerification,
            login,
            signup,
            loginAsGuest,
            logout,
            updateProfile,
            refreshUser,
            verifyEmail,
            resendVerificationCode,
            upgradeFromGuest,
            updateAvatar,
            addCosmetic,
            addReward,
            updateStats,
        ]
    );

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-canvas">
                <div className="flex items-center gap-3 text-ink-secondary text-sm">
                    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-brand" />
                    Loading…
                </div>
            </div>
        );
    }

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}
