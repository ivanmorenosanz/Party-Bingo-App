/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
    content: [
        './index.html',
        './src/**/*.{js,ts,jsx,tsx}',
    ],
    theme: {
        extend: {
            colors: {
                // Semantic design tokens (CSS-variable driven, theme-aware)
                canvas: 'var(--bg-canvas)',
                surface: 'var(--bg-surface)',
                card: 'var(--bg-card)',
                'card-hover': 'var(--bg-card-hover)',
                elevated: 'var(--bg-elevated)',
                line: {
                    subtle: 'var(--border-subtle)',
                    strong: 'var(--border-strong)',
                },
                ink: {
                    DEFAULT: 'var(--text-primary)',
                    primary: 'var(--text-primary)',
                    secondary: 'var(--text-secondary)',
                    muted: 'var(--text-muted)',
                },
                yes: 'var(--yes)',
                no: 'var(--no)',
                brand: 'var(--accent)',
                gold: 'var(--gold)',
                success: 'var(--yes)',
                danger: 'var(--no)',

                // Legacy palettes kept so untouched screens keep compiling
                primary: {
                    50: '#EEF2FF',
                    100: '#E0E7FF',
                    200: '#C7D2FE',
                    300: '#A5B4FC',
                    400: '#7C93FF',
                    500: '#2E5CFF',
                    600: '#244BE0',
                    700: '#1D3BB8',
                    800: '#172E8C',
                    900: '#12225F',
                },
                accent: {
                    50: '#FFFBEB',
                    100: '#FEF3C7',
                    200: '#FDE68A',
                    300: '#FCD34D',
                    400: '#FBBF24',
                    500: '#F59E0B',
                    600: '#D97706',
                    700: '#B45309',
                    800: '#92400E',
                    900: '#78350F',
                },
            },
            fontFamily: {
                sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
                mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
            },
            animation: {
                'slide-up': 'slide-up 0.25s ease-out',
                'scale-in': 'scale-in 0.18s ease-out',
                'fade-in': 'fade-in 0.2s ease-out',
            },
            keyframes: {
                'slide-up': {
                    '0%': { transform: 'translateY(12px)', opacity: '0' },
                    '100%': { transform: 'translateY(0)', opacity: '1' },
                },
                'scale-in': {
                    '0%': { transform: 'scale(0.96)', opacity: '0' },
                    '100%': { transform: 'scale(1)', opacity: '1' },
                },
                'fade-in': {
                    '0%': { opacity: '0' },
                    '100%': { opacity: '1' },
                },
            },
        },
    },
    plugins: [],
};
