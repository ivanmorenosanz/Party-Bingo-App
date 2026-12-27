import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Hash, Loader2, User } from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import { useGame } from '../../context/GameContext';
import { useToast } from '../../context/ToastContext';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function sanitizeCode(value) {
    return String(value || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6);
}

function checkRoomExists(socket, code) {
    return new Promise((resolve) => {
        if (!socket || !socket.connected) {
            resolve({ skipped: true });
            return;
        }
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result || { exists: false });
        };
        const timer = setTimeout(() => finish({ skipped: true }), 3000);
        try {
            socket.emit('check_room', { code }, (response) => finish(response));
        } catch {
            finish({ skipped: true });
        }
    });
}

// Module-level dedupe so a reconnect/remount does not replay the same error toast.
let lastHandledNotificationId = null;

/* -------------------------------------------------------------------------- */
/* JoinRoomPage                                                               */
/* -------------------------------------------------------------------------- */

export default function JoinRoomPage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { user, loginAsGuest } = useAuth();
    const { joinRoom, socket, isConnected, notification } = useGame();
    const { toast } = useToast();

    const [code, setCode] = useState(() => sanitizeCode(searchParams.get('code') || ''));
    const [nickname, setNickname] = useState('');
    const [error, setError] = useState('');
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    const codeInputRef = useRef(null);

    useEffect(() => {
        if (codeInputRef.current) codeInputRef.current.focus();
    }, []);

    // Surface server socket errors (e.g. "Game in progress") as toasts.
    useEffect(() => {
        if (!notification || notification.id === lastHandledNotificationId) return;
        lastHandledNotificationId = notification.id;
        if (notification.type === 'error') {
            const message = String(notification.message || 'Something went wrong').replace(/^Error:\s*/i, '');
            setError(message);
            toast.error(message);
        }
    }, [notification, toast]);

    const handleCodeChange = (event) => {
        setCode(sanitizeCode(event.target.value));
        if (error) setError('');
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (busy) return;

        const normalized = sanitizeCode(code);
        if (normalized.length !== 6) {
            setError('Room codes are exactly 6 characters.');
            return;
        }

        setBusy(true);
        setError('');
        setStatus('Checking room…');

        try {
            const preflight = await checkRoomExists(socket, normalized);
            if (preflight && preflight.exists === false) {
                setError(`No room found for code ${normalized}. Double-check the code with your host.`);
                setBusy(false);
                setStatus('');
                return;
            }

            let activeUser = user;
            if (!activeUser) {
                setStatus('Starting guest session…');
                activeUser = await loginAsGuest();
            }
            if (!activeUser?.id) {
                throw new Error('Could not start a guest session. Please try again.');
            }

            const typedName = nickname.trim();
            const displayName =
                (!user && typedName) || activeUser.username || activeUser.name || 'Player';

            const player = {
                name: displayName,
                id: activeUser.id,
                userId: activeUser.id,
                isGuest: Boolean(activeUser.isGuest),
            };

            setStatus('Joining room…');
            joinRoom(normalized, player);
            navigate(`/room/${normalized}`);
        } catch (err) {
            setError(err?.message || 'Could not join the room. Please try again.');
            setBusy(false);
            setStatus('');
        }
    };

    const canSubmit = code.length === 6 && !busy;

    return (
        <div className="mx-auto w-full max-w-md">
            <Link
                to="/rooms"
                className="inline-flex items-center gap-1.5 rounded text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
                <ArrowLeft size={14} strokeWidth={2.1} aria-hidden="true" />
                Back to Live Rooms
            </Link>

            <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-7">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                    <Hash size={18} strokeWidth={2} aria-hidden="true" />
                </span>

                <h1 className="mt-4 text-[20px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)]">
                    Join a Live Room
                </h1>
                <p className="mt-1.5 text-[13px] leading-5 text-[var(--text-secondary)]">
                    Enter the 6-character invite code from your host. You will land in the lobby first,
                    and the board opens as soon as the host starts the match.
                </p>

                <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                    <div>
                        <label
                            htmlFor="join-room-code"
                            className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                        >
                            Room code
                        </label>
                        <input
                            ref={codeInputRef}
                            id="join-room-code"
                            type="text"
                            inputMode="text"
                            autoComplete="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            value={code}
                            onChange={handleCodeChange}
                            placeholder="ABC123"
                            maxLength={6}
                            aria-invalid={Boolean(error)}
                            aria-describedby={error ? 'join-room-error' : undefined}
                            className="mt-1.5 h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-center font-mono text-[24px] font-semibold uppercase leading-none tracking-[0.36em] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none sm:text-[26px]"
                            style={{ paddingLeft: 'calc(0.75rem + 0.36em)' }}
                        />
                        <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                            6 letters or numbers, case-insensitive.
                        </p>
                    </div>

                    {user ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
                            <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
                                <User size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
                                <span className="truncate">
                                    Joining as{' '}
                                    <span className="font-semibold text-[var(--text-primary)]">
                                        {user.username || 'Player'}
                                    </span>
                                </span>
                            </span>
                            {user.isGuest && (
                                <span
                                    className="inline-flex h-5 shrink-0 items-center rounded-full border border-[var(--border-subtle)] px-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]"
                                >
                                    Guest
                                </span>
                            )}
                        </div>
                    ) : (
                        <div>
                            <label
                                htmlFor="join-room-nickname"
                                className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]"
                            >
                                Display name <span className="font-normal normal-case tracking-normal">(optional)</span>
                            </label>
                            <input
                                id="join-room-nickname"
                                type="text"
                                autoComplete="nickname"
                                value={nickname}
                                onChange={(event) => setNickname(event.target.value.slice(0, 24))}
                                placeholder="How other players will see you"
                                maxLength={24}
                                className="mt-1.5 h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[var(--accent)] focus:outline-none"
                            />
                            <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                                No account needed — we will seat you with a guest session. Leave blank to use
                                the generated name.
                            </p>
                        </div>
                    )}

                    {error && (
                        <p
                            id="join-room-error"
                            role="alert"
                            className="flex items-start gap-1.5 rounded-lg border px-3 py-2.5 text-[12.5px] leading-4"
                            style={{
                                borderColor: 'color-mix(in srgb, var(--no) 40%, var(--border-subtle))',
                                backgroundColor: 'var(--no-soft)',
                                color: 'var(--no)',
                            }}
                        >
                            <AlertCircle size={14} strokeWidth={2.1} aria-hidden="true" className="mt-0.5 shrink-0" />
                            <span>{error}</span>
                        </p>
                    )}

                    <button
                        type="submit"
                        disabled={!canSubmit}
                        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {busy ? (
                            <>
                                <Loader2 size={15} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
                                {status || 'Joining…'}
                            </>
                        ) : (
                            <>
                                Join Room
                                <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />
                            </>
                        )}
                    </button>

                    {!isConnected && (
                        <p className="text-center text-[11.5px] text-[var(--gold)]">
                            Connecting to the live server — you can still submit in a moment.
                        </p>
                    )}
                </form>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4 text-[12.5px]">
                    <span className="text-[var(--text-secondary)]">Hosting instead?</span>
                    <Link
                        to="/create?tab=room"
                        className="rounded font-semibold text-[var(--text-primary)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                        Create a room
                    </Link>
                </div>
            </div>
        </div>
    );
}
