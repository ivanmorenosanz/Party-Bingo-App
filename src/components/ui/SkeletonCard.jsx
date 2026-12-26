/**
 * Clean loading skeleton card.
 * Props: { className, lines, showBadge, showFooter }
 */
export default function SkeletonCard({ className = '', lines = 3, showBadge = true, showFooter = true }) {
    return (
        <div
            aria-hidden="true"
            className={`animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 ${className}`}
        >
            <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                    <div className="h-9 w-9 shrink-0 rounded-lg bg-[var(--bg-surface)] ring-1 ring-[var(--border-subtle)]" />
                    <div className="space-y-1.5">
                        <div className="h-3 w-28 rounded bg-[var(--bg-surface)] ring-1 ring-[var(--border-subtle)]" />
                        <div className="h-2.5 w-20 rounded bg-[var(--bg-surface)]" />
                    </div>
                </div>
                {showBadge && (
                    <div className="h-6 w-16 shrink-0 rounded-full bg-[var(--bg-surface)] ring-1 ring-[var(--border-subtle)]" />
                )}
            </div>

            <div className="mt-4 space-y-2">
                {Array.from({ length: Math.max(1, lines) }).map((_, index) => (
                    <div
                        key={index}
                        className="h-2.5 rounded bg-[var(--bg-surface)]"
                        style={{ width: index === lines - 1 ? '62%' : index % 2 === 0 ? '100%' : '86%' }}
                    />
                ))}
            </div>

            {showFooter && (
                <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
                    <div className="h-2.5 w-16 rounded bg-[var(--bg-surface)]" />
                    <div className="h-7 w-20 rounded-lg bg-[var(--bg-surface)] ring-1 ring-[var(--border-subtle)]" />
                </div>
            )}
        </div>
    );
}
