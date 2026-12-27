import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

const ThemeContext = createContext(null);

const STORAGE_KEY = 'polybingo_theme';
const VALID_THEMES = ['dark', 'light'];

function readInitialTheme() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (VALID_THEMES.includes(saved)) return saved;
    } catch {
        // Storage unavailable — fall through to default
    }
    return 'dark';
}

export function ThemeProvider({ children }) {
    const [theme, setThemeState] = useState(readInitialTheme);

    const isDark = theme === 'dark';

    useEffect(() => {
        if (typeof document !== 'undefined') {
            document.documentElement.classList.toggle('dark', isDark);
        }
        try {
            localStorage.setItem(STORAGE_KEY, theme);
        } catch {
            // Ignore storage errors
        }
    }, [theme, isDark]);

    const setTheme = useCallback((next) => {
        setThemeState(VALID_THEMES.includes(next) ? next : 'dark');
    }, []);

    const toggleTheme = useCallback(() => {
        setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
    }, []);

    const value = useMemo(
        () => ({ theme, isDark, toggleTheme, setTheme }),
        [theme, isDark, toggleTheme, setTheme]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within a ThemeProvider');
    }
    return context;
}
