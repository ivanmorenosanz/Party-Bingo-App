import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Coins } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

function BrandMark({ className = 'h-10 w-10' }) {
    return (
        <svg viewBox="0 0 28 28" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
            {Array.from({ length: 9 }).map((_, index) => {
                const col = index % 3;
                const row = Math.floor(index / 3);
                return (
                    <rect
                        key={index}
                        x={col * 10}
                        y={row * 10}
                        width="8"
                        height="8"
                        rx="1.5"
                        fill={index === 4 ? 'var(--yes)' : 'var(--accent)'}
                    />
                );
            })}
        </svg>
    );
}

const GUEST_BTN =
    'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50';

const PRIMARY_BTN =
    'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

const SECONDARY_BTN =
    'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)] disabled:cursor-not-allowed disabled:opacity-50';

export default function WelcomePage() {
    const navigate = useNavigate();
    const { loginAsGuest } = useAuth();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const handleGuest = async () => {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            await loginAsGuest();
            navigate('/');
        } catch (err) {
            setError(err?.message || 'Guest mode is unavailable right now.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex min-h-[calc(100vh-96px)] items-center justify-center py-6">
            <div className="w-full max-w-md">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-7">
                    <div className="flex items-center gap-3">
                        <BrandMark />
                        <div className="min-w-0">
                            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                                PolyBingo
                            </h1>
                            <p className="text-xs text-[var(--text-muted)]">
                                Prediction markets · 3×3 boards · live rooms
                            </p>
                        </div>
                    </div>

                    <p className="mt-5 text-[13px] leading-5 text-[var(--text-secondary)]">
                        Trade YES / NO contracts on real-world outcomes, build 3×3 market boards, or play
                        live bingo rooms. Every new account starts with 1,000 coins.
                    </p>

                    {error && (
                        <div
                            role="alert"
                            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-500"
                        >
                            <AlertCircle size={14} className="mt-px shrink-0" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    )}

                    <div className="mt-6 space-y-2.5">
                        <Link to="/signup" className={PRIMARY_BTN}>
                            Get Started
                            <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                        <Link to="/login" className={SECONDARY_BTN}>
                            Log In
                        </Link>

                        <div className="flex items-center gap-3 py-1.5">
                            <span className="h-px flex-1 bg-[var(--border-subtle)]" aria-hidden="true" />
                            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                or
                            </span>
                            <span className="h-px flex-1 bg-[var(--border-subtle)]" aria-hidden="true" />
                        </div>

                        <button type="button" onClick={handleGuest} disabled={busy} className={GUEST_BTN}>
                            <Coins size={14} aria-hidden="true" />
                            {busy ? 'Starting guest session…' : 'Continue as Guest (1,000 coins)'}
                        </button>
                    </div>

                    <div className="mt-5 border-t border-[var(--border-subtle)] pt-4 text-center">
                        <Link
                            to="/"
                            className="text-[13px] font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
                        >
                            Browse markets without an account
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
