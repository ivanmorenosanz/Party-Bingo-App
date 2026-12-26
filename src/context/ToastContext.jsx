import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';

const ToastContext = createContext(null);

const AUTO_DISMISS_MS = 4000;

export function ToastProvider({ children }) {
    const [toasts, setToasts] = useState([]);
    const timersRef = useRef(new Map());
    const counterRef = useRef(0);

    const removeToast = useCallback((id) => {
        const timer = timersRef.current.get(id);
        if (timer) {
            clearTimeout(timer);
            timersRef.current.delete(id);
        }
        setToasts((prev) => prev.filter((t) => t.id !== id));
    }, []);

    const addToast = useCallback((message, type = 'info', title = '') => {
        counterRef.current += 1;
        const id = `toast_${Date.now()}_${counterRef.current}`;
        const toast = {
            id,
            message,
            type,
            title,
            createdAt: Date.now(),
        };
        setToasts((prev) => [...prev.slice(-4), toast]);
        const timer = setTimeout(() => {
            timersRef.current.delete(id);
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, AUTO_DISMISS_MS);
        timersRef.current.set(id, timer);
        return id;
    }, []);

    useEffect(() => {
        const timers = timersRef.current;
        return () => {
            timers.forEach((timer) => clearTimeout(timer));
            timers.clear();
        };
    }, []);

    const toast = useMemo(
        () => ({
            success: (message, title = 'Success') => addToast(message, 'success', title),
            error: (message, title = 'Error') => addToast(message, 'error', title),
            info: (message, title = '') => addToast(message, 'info', title),
            milestone: (message, title = 'Milestone reached') => addToast(message, 'milestone', title),
        }),
        [addToast]
    );

    const value = useMemo(
        () => ({ toasts, addToast, removeToast, toast }),
        [toasts, addToast, removeToast, toast]
    );

    return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToast() {
    const context = useContext(ToastContext);
    if (!context) {
        throw new Error('useToast must be used within a ToastProvider');
    }
    return context;
}
