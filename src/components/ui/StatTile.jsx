import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

const ACCENTS = {
    emerald: '#10B981',
    green: '#10B981',
    sky: '#0EA5E9',
    blue: '#0EA5E9',
    amber: '#F59E0B',
    gold: '#F59E0B',
    violet: '#8B5CF6',
    purple: '#8B5CF6',
    red: '#EF4444',
    rose: '#EF4444',
    slate: '#94A3B8',
};

function resolveColor(accent) {
    if (!accent) return 'var(--text-muted)';
    return ACCENTS[accent] || accent;
}

function formatDelta(delta) {
    if (delta === null || delta === undefined || delta === '') return null;
    if (typeof delta === 'number') {
        if (!Number.isFinite(delta)) return null;
        const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
        return `${sign}${Math.abs(delta).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    }
    return String(delta);
}

/**
 * Compact financial KPI tile.
 * Props: { label, value, subtext, delta, icon: Icon, accent }
 */
export default function StatTile({ label, value, subtext, delta, icon: Icon, accent = 'emerald', className = '' }) {
    const color = resolveColor(accent);
    const deltaText = formatDelta(delta);
    const deltaNumber = typeof delta === 'number' ? delta : null;
    const isPositive = deltaNumber !== null ? deltaNumber > 0 : typeof delta === 'string' && delta.trim().startsWith('+');
    const isNegative = deltaNumber !== null ? deltaNumber < 0 : typeof delta === 'string' && delta.trim().startsWith('-');
    const DeltaIcon = isPositive ? TrendingUp : isNegative ? TrendingDown : Minus;
    const deltaColor = isPositive ? '#10B981' : isNegative ? '#EF4444' : 'var(--text-muted)';

    return (
        <div
            className={`flex min-w-0 flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 ${className}`}
        >
            <div className="flex items-start justify-between gap-2">
                <p className="truncate text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    {label}
                </p>
                {Icon && (
                    <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                        style={{
                            color: `color-mix(in srgb, ${color} 78%, var(--text-primary))`,
                            backgroundColor: `${color}1f`,
                            border: `1px solid ${color}40`,
                        }}
                    >
                        <Icon size={14} strokeWidth={2.25} aria-hidden="true" />
                    </span>
                )}
            </div>

            <div className="mt-2 flex min-w-0 items-baseline gap-2">
                <span className="truncate text-xl font-semibold leading-tight tracking-tight text-[var(--text-primary)] tabular-nums sm:text-2xl">
                    {value ?? '—'}
                </span>
                {deltaText !== null && (
                    <span
                        className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold tabular-nums"
                        style={{ color: deltaColor }}
                    >
                        <DeltaIcon size={12} strokeWidth={2.5} aria-hidden="true" />
                        {deltaText}
                    </span>
                )}
            </div>

            {subtext && (
                <p className="mt-1 truncate text-xs text-[var(--text-muted)]">{subtext}</p>
            )}
        </div>
    );
}
