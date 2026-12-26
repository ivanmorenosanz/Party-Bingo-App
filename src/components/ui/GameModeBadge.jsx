import { BarChart3, Zap, Layers, Shuffle } from 'lucide-react';

/**
 * Game mode metadata shared by badges, legends and cards.
 * Colours are tuned to read well on BOTH the light and dark theme surfaces:
 * the tint lives in the border/background/icon, while the label is blended
 * with the current theme's primary text colour via color-mix (with a safe
 * fallback colour for older browsers).
 */
export const GAME_MODE_META = {
    market_bingo: {
        label: 'Market',
        fullLabel: 'Market Bingo',
        color: '#0EA5E9', // Electric Blue
        Icon: BarChart3,
    },
    first_to_line: {
        label: 'Sprint',
        fullLabel: 'First to Line',
        color: '#10B981', // Emerald
        Icon: Zap,
    },
    progressive: {
        label: 'Progressive',
        fullLabel: 'Progressive Bingo',
        color: '#F59E0B', // Amber / Gold
        Icon: Layers,
    },
    crowd_shuffle: {
        label: 'Shuffle',
        fullLabel: 'Crowd Shuffle',
        color: '#8B5CF6', // Violet
        Icon: Shuffle,
    },
};

const MODE_ALIASES = {
    market: 'market_bingo',
    'market-bingo': 'market_bingo',
    market_bingo: 'market_bingo',
    sprint: 'first_to_line',
    first_to_line: 'first_to_line',
    'first-to-line': 'first_to_line',
    progressive: 'progressive',
    classic: 'progressive',
    blackout: 'progressive',
    shuffle: 'crowd_shuffle',
    crowd_shuffle: 'crowd_shuffle',
    'crowd-shuffle': 'crowd_shuffle',
};

export function resolveGameMode(mode) {
    const key = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
    return MODE_ALIASES[key] || 'market_bingo';
}

const SIZE_STYLES = {
    xs: { pill: 'h-5 px-1.5 text-[10px] gap-1', icon: 11 },
    sm: { pill: 'h-6 px-2 text-[11px] gap-1', icon: 12 },
    md: { pill: 'h-7 px-2.5 text-xs gap-1.5', icon: 14 },
    lg: { pill: 'h-8 px-3 text-[13px] gap-1.5', icon: 15 },
};

export default function GameModeBadge({ mode, size = 'sm', showIcon = true, className = '' }) {
    const key = resolveGameMode(mode);
    const meta = GAME_MODE_META[key];
    const { Icon, color, label } = meta;
    const dims = SIZE_STYLES[size] || SIZE_STYLES.sm;

    return (
        <span
            className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border font-semibold uppercase leading-none tracking-wide ${dims.pill} ${className}`}
            style={{
                color: 'var(--text-primary)',
                backgroundColor: `${color}1f`,
                borderColor: `${color}59`,
            }}
            title={meta.fullLabel}
        >
            {showIcon && (
                <Icon
                    size={dims.icon}
                    strokeWidth={2.25}
                    aria-hidden="true"
                    style={{ color }}
                    className="shrink-0"
                />
            )}
            <span
                className="truncate"
                style={{
                    color: `color-mix(in srgb, ${color} 74%, var(--text-primary))`,
                }}
            >
                {label}
            </span>
        </span>
    );
}
