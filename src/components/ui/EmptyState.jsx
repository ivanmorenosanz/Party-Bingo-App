import { Link } from 'react-router-dom';
import { Inbox } from 'lucide-react';

/**
 * Reusable empty-state card with optional CTA.
 * Props: { icon: Icon, title, description, actionLabel, onAction, actionTo, secondaryAction, className, children }
 */
export default function EmptyState({
    icon: Icon = Inbox,
    title = 'Nothing here yet',
    description = '',
    actionLabel,
    onAction,
    actionTo,
    secondaryAction,
    className = '',
    children,
}) {
    const ctaClass =
        'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--text-primary)] px-4 text-[13px] font-semibold text-[var(--bg-canvas)] transition-opacity hover:opacity-90 active:scale-[0.98]';
    const secondaryClass =
        'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-[13px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] hover:border-[var(--text-muted)]';

    return (
        <div
            className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-10 text-center ${className}`}
        >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                <Icon size={22} strokeWidth={1.9} aria-hidden="true" />
            </span>

            <h3 className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">{title}</h3>
            {description && (
                <p className="mt-1.5 max-w-sm text-[13px] leading-5 text-[var(--text-secondary)]">
                    {description}
                </p>
            )}

            {children && <div className="mt-4 w-full">{children}</div>}

            {(actionLabel || secondaryAction) && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    {actionLabel && actionTo && (
                        <Link to={actionTo} className={ctaClass}>
                            {actionLabel}
                        </Link>
                    )}
                    {actionLabel && !actionTo && (
                        <button type="button" onClick={onAction} className={ctaClass}>
                            {actionLabel}
                        </button>
                    )}
                    {secondaryAction && secondaryAction.label && (
                        secondaryAction.to ? (
                            <Link to={secondaryAction.to} className={secondaryClass}>
                                {secondaryAction.label}
                            </Link>
                        ) : (
                            <button type="button" onClick={secondaryAction.onClick} className={secondaryClass}>
                                {secondaryAction.label}
                            </button>
                        )
                    )}
                </div>
            )}
        </div>
    );
}
