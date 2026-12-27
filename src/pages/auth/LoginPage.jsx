import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Coins } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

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

const INPUT_CLASS =
    'h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors focus:border-[var(--accent)] disabled:opacity-60';

const LABEL_CLASS = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]';

const GUEST_BTN =
    'inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-50';

export default function LoginPage() {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [guestBusy, setGuestBusy] = useState(false);
    const navigate = useNavigate();
    const { login, loginAsGuest } = useAuth();
    const { toast } = useToast();

    const handleLogin = async (e) => {
        e.preventDefault();
        setError('');

        if (!email || !password) {
            setError('Please fill in all fields.');
            return;
        }
        if (!email.includes('@')) {
            setError('Please enter a valid email address.');
            return;
        }

        setIsLoading(true);
        try {
            const user = await login(email, password);
            toast.success(`Signed in as ${user?.username || 'trader'}.`, 'Welcome back');
            navigate('/');
        } catch (err) {
            const errorMessage = err?.message || 'Login failed';
            if (errorMessage.includes('Invalid credentials') || errorMessage.includes('invalid')) {
                setError('Incorrect email or password. Please try again.');
            } else if (errorMessage.includes('not found') || errorMessage.includes('No account')) {
                setError('No account found with this email. Please sign up first.');
            } else if (errorMessage.includes('OFFLINE')) {
                setError('Cannot reach the server. Check your connection and try again.');
            } else {
                setError(errorMessage);
            }
        } finally {
            setIsLoading(false);
        }
    };

    const handleGuest = async () => {
        if (guestBusy) return;
        setGuestBusy(true);
        setError('');
        try {
            await loginAsGuest();
            navigate('/');
        } catch (err) {
            setError(err?.message || 'Guest mode is unavailable right now.');
        } finally {
            setGuestBusy(false);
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
                                Log In
                            </h1>
                            <p className="text-xs text-[var(--text-muted)]">
                                Sign in to trade markets and track your positions
                            </p>
                        </div>
                    </div>

                    {error && (
                        <div
                            role="alert"
                            className="mt-5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-500"
                        >
                            <AlertCircle size={14} className="mt-px shrink-0" aria-hidden="true" />
                            <span>{error}</span>
                        </div>
                    )}

                    <form onSubmit={handleLogin} className="mt-5 space-y-3.5" noValidate>
                        <div>
                            <label htmlFor="login-email" className={LABEL_CLASS}>
                                Email
                            </label>
                            <input
                                id="login-email"
                                type="email"
                                autoComplete="email"
                                placeholder="you@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className={INPUT_CLASS}
                                disabled={isLoading}
                            />
                        </div>

                        <div>
                            <label htmlFor="login-password" className={LABEL_CLASS}>
                                Password
                            </label>
                            <input
                                id="login-password"
                                type="password"
                                autoComplete="current-password"
                                placeholder="••••••••"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className={INPUT_CLASS}
                                disabled={isLoading}
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={isLoading}
                            className="mt-1.5 inline-flex h-10 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 text-[13px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isLoading ? 'Logging in…' : 'Log In'}
                        </button>
                    </form>

                    <div className="mt-5 space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                        <button type="button" onClick={handleGuest} disabled={guestBusy} className={GUEST_BTN}>
                            <Coins size={14} aria-hidden="true" />
                            {guestBusy ? 'Starting guest session…' : 'Continue as Guest (1,000 coins)'}
                        </button>
                        <Link
                            to="/"
                            className="flex h-8 items-center justify-center text-center text-[13px] font-medium text-[var(--text-secondary)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
                        >
                            Browse markets without an account
                        </Link>
                    </div>

                    <p className="mt-4 text-center text-xs text-[var(--text-muted)]">
                        Don't have an account?{' '}
                        <Link
                            to="/signup"
                            className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline"
                        >
                            Create one
                        </Link>
                    </p>
                </div>
            </div>
        </div>
    );
}
