import { CheckCircle2, AlertCircle, Info, Award, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';

const TYPE_STYLES = {
    success: {
        Icon: CheckCircle2,
        color: '#10B981',
        title: 'Success',
        bar: 'bg-emerald-500',
    },
    error: {
        Icon: AlertCircle,
        color: '#EF4444',
        title: 'Something went wrong',
        bar: 'bg-red-500',
    },
    info: {
        Icon: Info,
        color: '#0EA5E9',
        title: 'Heads up',
        bar: 'bg-sky-500',
    },
    milestone: {
        Icon: Award,
        color: '#F59E0B',
        title: 'Milestone reached',
        bar: 'bg-amber-500',
    },
};

export default function ToastContainer() {
    const ctx = useToast() || {};
    const toasts = Array.isArray(ctx.toasts) ? ctx.toasts : [];
    const removeToast = ctx.removeToast;

    // Cap visible toasts to the 2 most recent so stacked notifications never flood the viewport.
    const visibleToasts = toasts.slice(-2);

    if (visibleToasts.length === 0) return null;

    return (
        <div
            aria-live="polite"
            aria-atomic="false"
            className="pointer-events-none fixed inset-x-0 top-16 z-50 flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:bottom-5 sm:right-6 sm:top-auto sm:items-end sm:px-0"
        >
            {visibleToasts.map((toast, index) => {
                const type = TYPE_STYLES[toast?.type] ? toast.type : 'info';
                const style = TYPE_STYLES[type];
                const { Icon } = style;
                const id = toast?.id ?? `toast-${index}`;
                const title = toast?.title || style.title;
                const message = toast?.message ?? toast?.description ?? '';
                const action = toast?.action;

                const dismiss = () => {
                    if (typeof removeToast === 'function') removeToast(id);
                };

                return (
                    <div
                        key={id}
                        role={type === 'error' ? 'alert' : 'status'}
                        className="pointer-events-auto relative flex w-full max-w-sm animate-scale-in items-start gap-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] py-3 pl-4 pr-3 shadow-xl shadow-black/10 sm:w-80"
                    >
                        <span className={`absolute inset-y-0 left-0 w-1 ${style.bar}`} aria-hidden="true" />
                        <span
                            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                            style={{ backgroundColor: `${style.color}1f`, color: style.color }}
                        >
                            <Icon size={16} strokeWidth={2.25} aria-hidden="true" />
                        </span>

                        <div className="min-w-0 flex-1">
                            {title && (
                                <p className="truncate text-[13px] font-semibold leading-5 text-[var(--text-primary)]">
                                    {title}
                                </p>
                            )}
                            {message && (
                                <p className="mt-0.5 break-words text-xs leading-4 text-[var(--text-secondary)]">
                                    {message}
                                </p>
                            )}
                            {action && typeof action.onClick === 'function' && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        action.onClick();
                                        dismiss();
                                    }}
                                    className="mt-1.5 text-xs font-semibold text-emerald-500 hover:text-emerald-400"
                                >
                                    {action.label || 'View'}
                                </button>
                            )}
                        </div>

                        <button
                            type="button"
                            onClick={dismiss}
                            aria-label="Dismiss notification"
                            className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                        >
                            <X size={14} strokeWidth={2.25} aria-hidden="true" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
}
