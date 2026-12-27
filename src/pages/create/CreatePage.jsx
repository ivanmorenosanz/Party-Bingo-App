import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, Minus, Plus } from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import { useBingo } from '../../context/BingoContext';
import { useGame } from '../../context/GameContext';
import { useToast } from '../../context/ToastContext';
import GameModeBadge, { GAME_MODE_META } from '../../components/ui/GameModeBadge';
import {
    GAME_MODES,
    estimateDerivedProbability,
    getBoardLines,
    getDerivedMarketDefinitions,
    normalizeGameMode,
} from '../../utils/lmsr';

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

const BRAND_BLUE = '#2E5CFF';
const PROB_MIN = 20;
const PROB_MAX = 80;
const PROB_STEP = 5;
const MAX_SQUARES = 16;

const TABS = [
    { id: 'market', label: 'Prediction Market' },
    { id: 'room', label: 'Live Party Room' },
];

const GRID_OPTIONS = [
    { size: 3, label: '3×3', caption: '9 squares' },
    { size: 4, label: '4×4', caption: '16 squares' },
];

const CATEGORY_OPTIONS = ['Tech & AI', 'Crypto', 'Sports', 'Pop Culture', 'Events'];

const ENTRY_FEES = [25, 50, 100, 250];

const TIME_LIMITS = [
    { value: 0, label: 'None' },
    { value: 15, label: '15m' },
    { value: 30, label: '30m' },
    { value: 60, label: '60m' },
];

const MODE_CARDS = [
    {
        id: 'market_bingo',
        description: 'Trade squares, lines & full board with live LMSR odds.',
    },
    {
        id: 'first_to_line',
        description: 'Sprint mode: first completed row/col/diagonal settles immediately.',
    },
    {
        id: 'progressive',
        description:
            'Escalating payouts: 1 Line (+25% / 25%), 2 Lines (+50% / 30%), Full Board (+100% / 45%).',
    },
    {
        id: 'crowd_shuffle',
        description:
            'Players submit squares to a shared pool; First Line (35%) & Full Board (65%) pay out.',
    },
];

/**
 * Exact server stage splits (server/socket.js STAGE_TABLE) for live rooms.
 * Shares are fractions of the room pot.
 */
const STAGE_SPLITS = {
    market_bingo: [
        { label: 'First Line', detail: 'First completed row, column or diagonal', share: 0.3 },
        { label: 'Full Board', detail: 'Every square marked', share: 0.7 },
    ],
    first_to_line: [
        { label: 'First Line', detail: 'Settles the round immediately', share: 1 },
    ],
    progressive: [
        { label: 'First Line', detail: '1 Line · +25% bonus', share: 0.25 },
        { label: '2 Lines', detail: '+50% bonus', share: 0.3 },
        { label: 'Full Board', detail: '+100% bonus', share: 0.45 },
    ],
    crowd_shuffle: [
        { label: 'First Line', detail: 'First completed line', share: 0.35 },
        { label: 'Full Board', detail: 'All squares marked', share: 0.65 },
    ],
};

const SPLIT_BAR_COLORS = ['#2E5CFF', '#D97706', '#00A86B'];

/* -------------------------------------------------------------------------- */
/* 1-Click templates (16 squares each; 3×3 uses the first 9)                  */
/* -------------------------------------------------------------------------- */

const TEMPLATES = [
    {
        id: 'ai-keynote',
        name: 'AI Keynote',
        kicker: 'Tech & AI',
        title: 'AI Keynote: What Ships Next?',
        description:
            'Trade YES/NO on every headline moment from the flagship AI keynote, from model demos to pricing moves.',
        category: 'Tech & AI',
        tags: 'tech, ai, keynote',
        roomName: 'AI Keynote Watch Party',
        squares: [
            { text: 'A frontier model demo runs live', prob: 60 },
            { text: 'Agentic tool use announced', prob: 55 },
            { text: 'Open-weight model released', prob: 45 },
            { text: 'On-device inference shown', prob: 50 },
            { text: 'Multimodal video generation', prob: 60 },
            { text: 'Benchmark SOTA claimed', prob: 70 },
            { text: 'Enterprise pricing tier revealed', prob: 55 },
            { text: 'Safety framework update', prob: 40 },
            { text: 'Live coding agent ships', prob: 65 },
            { text: 'Context window tops 1M tokens', prob: 45 },
            { text: 'API price cut announced', prob: 50 },
            { text: 'Voice mode with live translation', prob: 55 },
            { text: 'Open-source SDK launched', prob: 65 },
            { text: 'Robotics partnership unveiled', prob: 35 },
            { text: 'Custom AI chip teased', prob: 35 },
            { text: 'Regulator questions the launch', prob: 30 },
        ],
    },
    {
        id: 'champions-matchday',
        name: 'Champions Matchday',
        kicker: 'Sports',
        title: 'Champions Matchday: Knockout Night',
        description:
            'Every goal, card and late twist in the knockout tie, priced as its own live market.',
        category: 'Sports',
        tags: 'football, sports, matchday',
        roomName: 'Champions Matchday Room',
        squares: [
            { text: 'Both teams score in the first half', prob: 50 },
            { text: 'Match goes to extra time', prob: 40 },
            { text: 'A goal from outside the box', prob: 45 },
            { text: 'VAR overturns a decision', prob: 55 },
            { text: 'Underdog takes the lead first', prob: 40 },
            { text: 'Clean sheet for the home side', prob: 35 },
            { text: 'Attendance above 60,000', prob: 70 },
            { text: 'A substitute scores', prob: 50 },
            { text: 'Final decided by penalties', prob: 30 },
            { text: 'Red card shown', prob: 25 },
            { text: 'Hat-trick scored', prob: 20 },
            { text: 'Keeper saves a penalty', prob: 25 },
            { text: 'First goal before minute 15', prob: 45 },
            { text: 'Comeback from two goals down', prob: 25 },
            { text: 'Captain lifts the trophy', prob: 70 },
            { text: 'Manager booked on the touchline', prob: 40 },
        ],
    },
    {
        id: 'crypto-catalysts',
        name: 'Crypto Catalysts',
        kicker: 'Crypto',
        title: 'Crypto Catalyst Week: What Breaks Out?',
        description:
            'Price levels, macro prints and protocol headlines that could move crypto markets this week.',
        category: 'Crypto',
        tags: 'crypto, macro, catalysts',
        roomName: 'Crypto Catalysts Room',
        squares: [
            { text: 'Bitcoin trades above $150K', prob: 45 },
            { text: 'Ethereum breaks its all-time high', prob: 40 },
            { text: 'Spot ETF daily inflows top $1B', prob: 55 },
            { text: 'A top-10 chain halts blocks', prob: 25 },
            { text: 'Stablecoin market cap hits a record', prob: 65 },
            { text: 'Major exchange lists a new L2', prob: 50 },
            { text: 'Fed cuts rates at the next meeting', prob: 55 },
            { text: 'Network fees drop 50% in a week', prob: 35 },
            { text: 'A DAO treasury tops $10B', prob: 30 },
            { text: 'Solana flips BNB by market cap', prob: 35 },
            { text: 'A sovereign fund buys Bitcoin', prob: 45 },
            { text: 'Layer-2 TVL sets a record', prob: 50 },
            { text: 'A regulator approves a new ETF', prob: 60 },
            { text: 'A meme coin enters the top 20', prob: 20 },
            { text: 'A bridge exploit tops $100M', prob: 25 },
            { text: 'Bitcoin dominance falls below 50%', prob: 40 },
        ],
    },
    {
        id: 'awards-night',
        name: 'Awards Night',
        kicker: 'Pop Culture',
        title: 'Awards Night: Speeches, Sweeps & Upsets',
        description:
            'From red-carpet moments to surprise winners, trade every beat of the awards broadcast.',
        category: 'Pop Culture',
        tags: 'awards, pop-culture, film',
        roomName: 'Awards Night Party',
        squares: [
            { text: 'Best Picture goes to a streaming release', prob: 55 },
            { text: 'Host opens with a musical number', prob: 60 },
            { text: 'A first-time winner takes Best Director', prob: 45 },
            { text: 'An acceptance speech runs over 60 seconds', prob: 70 },
            { text: 'A sequel wins a major category', prob: 40 },
            { text: 'A surprise presenter duo appears', prob: 50 },
            { text: 'A red-carpet look trends online', prob: 75 },
            { text: 'One film sweeps three or more awards', prob: 45 },
            { text: 'The audience gives a standing ovation', prob: 50 },
            { text: 'An international film wins top prize', prob: 40 },
            { text: 'A documentary wins its first award', prob: 65 },
            { text: 'The host roasts a nominee', prob: 60 },
            { text: 'A winner thanks their agent', prob: 65 },
            { text: 'A live performance gets an ovation', prob: 55 },
            { text: 'An acceptance speech goes viral', prob: 45 },
            { text: 'An upset in Best Actor', prob: 35 },
        ],
    },
];

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function pad2(value) {
    return String(value).padStart(2, '0');
}

/** Local datetime-local string defaulting to +3 days from now. */
function defaultEndsAt() {
    const date = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(
        date.getHours()
    )}:${pad2(date.getMinutes())}`;
}

function makeEmptySquares() {
    return Array.from({ length: MAX_SQUARES }, () => ({ text: '', prob: 50 }));
}

function clampProb(value) {
    const n = Math.round(Number(value) / PROB_STEP) * PROB_STEP;
    if (!Number.isFinite(n)) return 50;
    return Math.min(PROB_MAX, Math.max(PROB_MIN, n));
}

function parseStarterTiles(raw) {
    const seen = new Set();
    const tiles = [];
    String(raw || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .forEach((tile) => {
            const key = tile.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            tiles.push(tile);
        });
    return tiles.slice(0, 30);
}

function pct(prob) {
    return `${Math.round(Math.min(1, Math.max(0, Number(prob) || 0)) * 100)}%`;
}

function cents(prob) {
    return `${Math.round(Math.min(1, Math.max(0, Number(prob) || 0)) * 100)}¢`;
}

/* -------------------------------------------------------------------------- */
/* Style primitives                                                           */
/* -------------------------------------------------------------------------- */

const inputClass =
    'h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[#2E5CFF] focus:outline-none';

const textareaClass =
    'min-h-[76px] w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:border-[#2E5CFF] focus:outline-none';

const labelClass = 'mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]';

const primaryButtonClass =
    'inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#2E5CFF] px-4 text-[13.5px] font-semibold text-white transition-[filter,transform] hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)]';

function choiceClass(active) {
    return `rounded-lg border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 ${
        active
            ? 'border-[#2E5CFF] bg-[var(--accent-soft)] text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
    }`;
}

/* -------------------------------------------------------------------------- */
/* Shared UI pieces                                                           */
/* -------------------------------------------------------------------------- */

function SectionCard({ title, description, action, children }) {
    return (
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
            {(title || action) && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                        {title && (
                            <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                                {title}
                            </h2>
                        )}
                        {description && (
                            <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">{description}</p>
                        )}
                    </div>
                    {action && <div className="shrink-0">{action}</div>}
                </div>
            )}
            <div className="space-y-4 p-4 sm:p-5">{children}</div>
        </section>
    );
}

function GridSizeToggle({ value, onChange }) {
    return (
        <div
            role="group"
            aria-label="Grid size"
            className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
        >
            {GRID_OPTIONS.map((option) => {
                const active = value === option.size;
                return (
                    <button
                        key={option.size}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange(option.size)}
                        className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 ${
                            active
                                ? 'border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                                : 'border border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                        {option.label}{' '}
                        <span className="font-normal text-[var(--text-muted)]">— {option.caption}</span>
                    </button>
                );
            })}
        </div>
    );
}

function TemplatePicker({ activeId, hint, onPick }) {
    return (
        <div>
            <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    1-Click Templates
                </p>
                <span className="text-[11px] text-[var(--text-muted)]">{hint}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {TEMPLATES.map((template) => {
                    const active = activeId === template.id;
                    return (
                        <button
                            key={template.id}
                            type="button"
                            onClick={() => onPick(template)}
                            aria-pressed={active}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 ${
                                active
                                    ? 'border-[#2E5CFF] bg-[var(--accent-soft)]'
                                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                            }`}
                        >
                            <span className="min-w-0">
                                <span className="block truncate text-[12px] font-semibold text-[var(--text-primary)]">
                                    {template.name}
                                </span>
                                <span className="block truncate text-[10.5px] text-[var(--text-muted)]">
                                    {template.kicker}
                                </span>
                            </span>
                            {active && (
                                <Check
                                    size={13}
                                    strokeWidth={2.5}
                                    aria-hidden="true"
                                    className="shrink-0 text-[#2E5CFF]"
                                />
                            )}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

function SquareEditor({
    squares,
    total,
    showProbability = false,
    showErrors = false,
    onTextChange,
    onProbChange,
}) {
    return (
        <div className="grid grid-cols-1 gap-2">
            {Array.from({ length: total }).map((_, index) => {
                const square = squares[index] || { text: '', prob: 50 };
                const invalid = showErrors && !square.text.trim();
                return (
                    <div key={index} className="flex items-center gap-2">
                        <span className="w-7 shrink-0 text-right font-mono text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                            #{index + 1}
                        </span>
                        <input
                            type="text"
                            value={square.text}
                            onChange={(event) => onTextChange(index, event.target.value)}
                            placeholder={`Prediction ${index + 1}`}
                            aria-label={`Square ${index + 1}`}
                            aria-invalid={invalid || undefined}
                            className={`h-9 min-w-0 flex-1 rounded-lg border bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:outline-none ${
                                invalid
                                    ? 'border-[var(--no)]'
                                    : 'border-[var(--border-subtle)] focus:border-[#2E5CFF]'
                            }`}
                        />
                        {showProbability && (
                            <div className="flex h-9 shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                                <button
                                    type="button"
                                    aria-label={`Decrease square ${index + 1} initial probability`}
                                    onClick={() => onProbChange(index, square.prob - PROB_STEP)}
                                    disabled={square.prob <= PROB_MIN}
                                    className="flex h-full w-7 items-center justify-center rounded-l-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                    <Minus size={12} strokeWidth={2.5} aria-hidden="true" />
                                </button>
                                <span
                                    className="w-10 text-center font-mono text-[12px] font-semibold text-[var(--text-primary)] tabular-nums"
                                    aria-label={`Initial probability ${square.prob} percent`}
                                >
                                    {square.prob}%
                                </span>
                                <button
                                    type="button"
                                    aria-label={`Increase square ${index + 1} initial probability`}
                                    onClick={() => onProbChange(index, square.prob + PROB_STEP)}
                                    disabled={square.prob >= PROB_MAX}
                                    className="flex h-full w-7 items-center justify-center rounded-r-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                    <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
                                </button>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

function GameModeSelector({ mode, onChange }) {
    return (
        <div
            role="radiogroup"
            aria-label="Game mode"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
            {MODE_CARDS.map((card) => {
                const meta = GAME_MODES[card.id];
                const badgeMeta = GAME_MODE_META[card.id];
                const Icon = badgeMeta.Icon;
                const selected = mode === card.id;
                return (
                    <button
                        key={card.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => onChange(card.id)}
                        className={`flex h-full flex-col items-start rounded-xl border p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 ${
                            selected
                                ? 'border-[#2E5CFF]'
                                : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                        style={{
                            backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-card)',
                        }}
                    >
                        <span className="flex w-full items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2">
                                <span
                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                                    style={{ color: badgeMeta.color }}
                                >
                                    <Icon size={14} strokeWidth={2.25} aria-hidden="true" />
                                </span>
                                <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                    {meta.name}
                                </span>
                            </span>
                            <span
                                aria-hidden="true"
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                    selected
                                        ? 'border-[#2E5CFF]'
                                        : 'border-[var(--border-strong)]'
                                }`}
                            >
                                {selected && (
                                    <span className="h-2 w-2 rounded-full bg-[#2E5CFF]" />
                                )}
                            </span>
                        </span>
                        <span className="mt-2.5 text-[11.5px] leading-[1.45] text-[var(--text-secondary)]">
                            {card.description}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

function PreviewShell({ mode, children }) {
    return (
        <aside className="lg:sticky lg:top-6">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
                    <div className="min-w-0">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                            Live Preview
                        </p>
                        <h2 className="mt-0.5 truncate text-[13px] font-semibold text-[var(--text-primary)]">
                            {GAME_MODES[mode]?.name || 'Market Bingo'}
                        </h2>
                    </div>
                    <GameModeBadge mode={mode} size="sm" />
                </div>
                <div className="space-y-4 p-4">{children}</div>
            </div>
        </aside>
    );
}

/* -------------------------------------------------------------------------- */
/* Prediction Market preview                                                  */
/* -------------------------------------------------------------------------- */

function MarketPreview({
    gridSize,
    squares,
    mode,
    isSignedIn,
    submitting,
    onLaunch,
}) {
    const total = gridSize * gridSize;

    const derived = useMemo(() => {
        const active = squares.slice(0, total);
        const squareProbs = active.map((square) =>
            Math.min(0.96, Math.max(0.04, (Number(square?.prob) || 50) / 100))
        );
        const lineDefs = getBoardLines(gridSize);
        const lineEstimates = lineDefs.map((line) =>
            estimateDerivedProbability(squareProbs, 'line', line.positions)
        );
        const avgLine =
            lineEstimates.reduce((sum, value) => sum + value, 0) /
            Math.max(1, lineEstimates.length);
        const fullBoard = estimateDerivedProbability(
            squareProbs,
            'full_board',
            Array.from({ length: total }, (_, index) => index)
        );
        const twoLines =
            mode === 'progressive'
                ? estimateDerivedProbability(squareProbs, 'two_lines', [])
                : null;
        const definitions = getDerivedMarketDefinitions(gridSize, mode);

        return {
            squareProbs,
            lineCount: lineDefs.length,
            avgLine,
            fullBoard,
            twoLines,
            derivedCount: definitions.length,
        };
    }, [gridSize, squares, mode, total]);

    const contractParts = [`${total} squares`, `${derived.lineCount} lines`];
    if (mode === 'progressive') contractParts.push('Any 2 Lines');
    contractParts.push('Full Board');
    const contractCount = total + derived.derivedCount;
    const contractSummary = `${contractParts.join(' + ')} = ${contractCount} live LMSR contracts`;

    const oddsRows = [
        { label: 'Avg Line', value: derived.avgLine },
        ...(derived.twoLines !== null
            ? [{ label: 'Any 2 Lines', value: derived.twoLines }]
            : []),
        { label: 'Full Board', value: derived.fullBoard },
    ];

    return (
        <PreviewShell mode={mode}>
            <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Contract Matrix
                    </p>
                    <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
                        {gridSize}×{gridSize} · prices in ¢
                    </span>
                </div>
                <div
                    className="grid gap-1.5"
                    style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                >
                    {Array.from({ length: total }).map((_, index) => {
                        const square = squares[index] || { text: '', prob: 50 };
                        const text = square.text.trim();
                        return (
                            <div
                                key={index}
                                className="flex aspect-square min-w-0 flex-col justify-between overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5"
                            >
                                <p
                                    title={text || undefined}
                                    className={`line-clamp-2 text-[10px] font-medium leading-[1.25] ${
                                        text
                                            ? 'text-[var(--text-primary)]'
                                            : 'text-[var(--text-muted)]'
                                    }`}
                                >
                                    {text || `#${index + 1}`}
                                </p>
                                <p className="font-mono text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
                                    {square.prob}¢
                                </p>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div>
                <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    Derived Odds
                </p>
                <div className="divide-y divide-[var(--border-subtle)]">
                    {oddsRows.map((row) => (
                        <div
                            key={row.label}
                            className="flex items-center justify-between gap-3 py-2"
                        >
                            <span className="text-[12px] text-[var(--text-secondary)]">
                                {row.label}
                            </span>
                            <span className="flex items-baseline gap-2">
                                <span className="font-mono text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
                                    {cents(row.value)}
                                </span>
                                <span className="w-9 text-right font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                                    {pct(row.value)}
                                </span>
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)] tabular-nums">
                {contractSummary}
            </div>

            <div className="space-y-2">
                <button
                    type="button"
                    onClick={onLaunch}
                    disabled={submitting}
                    className={primaryButtonClass}
                >
                    {submitting ? 'Launching…' : 'Launch Prediction Market'}
                    {!submitting && (
                        <ArrowRight size={15} strokeWidth={2.25} aria-hidden="true" />
                    )}
                </button>
                <p className="text-center text-[11px] text-[var(--text-muted)]">
                    {isSignedIn
                        ? 'Live LMSR pricing · Yes/No shares settle at 100 coins'
                        : 'You will be signed in as a guest to launch.'}
                </p>
            </div>
        </PreviewShell>
    );
}

/* -------------------------------------------------------------------------- */
/* Live Party Room preview                                                    */
/* -------------------------------------------------------------------------- */

function RoomPreview({
    mode,
    gridSize,
    squares,
    starterTiles,
    entryType,
    entryFee,
    timeLimit,
    isSignedIn,
    creating,
    onCreate,
}) {
    const total = gridSize * gridSize;
    const stages = STAGE_SPLITS[mode] || STAGE_SPLITS.market_bingo;
    const isCrowd = mode === 'crowd_shuffle';

    return (
        <PreviewShell mode={mode}>
            <div>
                <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    Stage Payout Split
                </p>
                <div
                    className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]"
                    aria-hidden="true"
                >
                    {stages.map((stage, index) => (
                        <span
                            key={stage.label}
                            style={{
                                width: `${Math.round(stage.share * 100)}%`,
                                backgroundColor:
                                    SPLIT_BAR_COLORS[index % SPLIT_BAR_COLORS.length],
                            }}
                        />
                    ))}
                </div>
                <div className="mt-1 divide-y divide-[var(--border-subtle)]">
                    {stages.map((stage) => (
                        <div
                            key={stage.label}
                            className="flex items-center justify-between gap-3 py-2"
                        >
                            <div className="min-w-0">
                                <p className="text-[12px] font-medium text-[var(--text-primary)]">
                                    {stage.label}
                                </p>
                                <p className="text-[10.5px] text-[var(--text-muted)]">
                                    {stage.detail}
                                </p>
                            </div>
                            <span className="shrink-0 font-mono text-[12.5px] font-semibold text-[var(--text-primary)] tabular-nums">
                                {Math.round(stage.share * 100)}% pot
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Board Preview
                    </p>
                    <span className="text-[10.5px] text-[var(--text-muted)] tabular-nums">
                        {isCrowd ? `${starterTiles.length} starter tiles` : `${total} tiles`}
                    </span>
                </div>
                <div
                    className="grid gap-1.5"
                    style={{ gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))` }}
                >
                    {Array.from({ length: total }).map((_, index) => {
                        const text = isCrowd
                            ? starterTiles[index] || ''
                            : (squares[index]?.text || '').trim();
                        const openCrowdSlot = isCrowd && !text;
                        return (
                            <div
                                key={index}
                                className={`flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded-lg border p-1.5 text-center ${
                                    openCrowdSlot
                                        ? 'border-dashed border-[var(--border-strong)] bg-transparent'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                                }`}
                            >
                                <span
                                    className={`line-clamp-3 text-[9.5px] font-medium leading-[1.2] ${
                                        text
                                            ? 'text-[var(--text-primary)]'
                                            : 'text-[var(--text-muted)]'
                                    }`}
                                >
                                    {text || (openCrowdSlot ? 'Crowd tile' : `#${index + 1}`)}
                                </span>
                            </div>
                        );
                    })}
                </div>
                {isCrowd && (
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        Players submit tiles live in the lobby; the server shuffles them into each
                        board.
                    </p>
                )}
            </div>

            <dl className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                    <dt className="text-[10.5px] text-[var(--text-muted)]">Grid</dt>
                    <dd className="mt-0.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {gridSize}×{gridSize}
                    </dd>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                    <dt className="text-[10.5px] text-[var(--text-muted)]">Entry</dt>
                    <dd className="mt-0.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {entryType === 'pot' ? `${entryFee} coins` : 'Free Play'}
                    </dd>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                    <dt className="text-[10.5px] text-[var(--text-muted)]">Time Limit</dt>
                    <dd className="mt-0.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {timeLimit === 0 ? 'None' : `${timeLimit} min`}
                    </dd>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                    <dt className="text-[10.5px] text-[var(--text-muted)]">Pot Funding</dt>
                    <dd className="mt-0.5 text-[12px] font-semibold text-[var(--text-primary)] tabular-nums">
                        {entryType === 'pot' ? `${entryFee} / player` : 'No pot'}
                    </dd>
                </div>
            </dl>

            <div className="space-y-2">
                <button
                    type="button"
                    onClick={onCreate}
                    disabled={creating}
                    className={primaryButtonClass}
                >
                    {creating ? 'Creating Room…' : 'Create Live Room'}
                    {!creating && (
                        <ArrowRight size={15} strokeWidth={2.25} aria-hidden="true" />
                    )}
                </button>
                <p className="text-center text-[11px] text-[var(--text-muted)]">
                    {isSignedIn
                        ? 'Players join with a 6-character room code'
                        : 'You will be signed in as a guest to host.'}
                </p>
            </div>
        </PreviewShell>
    );
}

/* -------------------------------------------------------------------------- */
/* CreatePage                                                                 */
/* -------------------------------------------------------------------------- */

export default function CreatePage({ defaultTab = 'market' }) {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { user, loginAsGuest } = useAuth();
    const { createBingo } = useBingo();
    const { createRoom, currentGameCode, isConnected } = useGame();
    const { toast } = useToast();

    const urlTab = searchParams.get('tab');
    const initialTab =
        urlTab === 'room' || urlTab === 'market'
            ? urlTab
            : defaultTab === 'room'
                ? 'room'
                : 'market';

    const [tab, setTab] = useState(initialTab);
    const [gameMode, setGameMode] = useState(() =>
        normalizeGameMode(searchParams.get('mode') || 'market_bingo')
    );

    // Keep the tab in sync when navigation changes ?tab= while mounted.
    useEffect(() => {
        const nextUrlTab = searchParams.get('tab');
        if ((nextUrlTab === 'market' || nextUrlTab === 'room') && nextUrlTab !== tab) {
            setTab(nextUrlTab);
        }
    }, [searchParams, tab]);

    const syncQuery = (updates) => {
        const next = new URLSearchParams(searchParams);
        Object.entries(updates).forEach(([key, value]) => {
            if (value === undefined || value === null || value === '') next.delete(key);
            else next.set(key, value);
        });
        setSearchParams(next, { replace: true });
    };

    const handleTabChange = (nextTab) => {
        if (nextTab === tab) return;
        setTab(nextTab);
        syncQuery({ tab: nextTab });
    };

    const handleModeChange = (nextMode) => {
        if (nextMode === gameMode) return;
        setGameMode(nextMode);
        syncQuery({ mode: nextMode });
    };

    /* ----------------------------- Market state ---------------------------- */

    const [marketTitle, setMarketTitle] = useState('');
    const [marketDescription, setMarketDescription] = useState('');
    const [marketCategory, setMarketCategory] = useState(CATEGORY_OPTIONS[0]);
    const [marketEndsAt, setMarketEndsAt] = useState(defaultEndsAt);
    const [marketTags, setMarketTags] = useState('');
    const [marketGridSize, setMarketGridSize] = useState(3);
    const [marketSquares, setMarketSquares] = useState(makeEmptySquares);
    const [activeMarketTemplate, setActiveMarketTemplate] = useState(null);
    const [marketShowErrors, setMarketShowErrors] = useState(false);
    const [submittingMarket, setSubmittingMarket] = useState(false);

    const marketTotal = marketGridSize * marketGridSize;

    const handleMarketGridChange = (size) => {
        setMarketGridSize(size);
        setMarketShowErrors(false);
    };

    const handleMarketSquareText = (index, text) => {
        setMarketSquares((prev) =>
            prev.map((square, i) => (i === index ? { ...square, text } : square))
        );
        setActiveMarketTemplate(null);
    };

    const handleMarketSquareProb = (index, value) => {
        const prob = clampProb(value);
        setMarketSquares((prev) =>
            prev.map((square, i) => (i === index ? { ...square, prob } : square))
        );
        setActiveMarketTemplate(null);
    };

    const applyMarketTemplate = (template) => {
        setMarketSquares(template.squares.map((square) => ({ ...square })));
        setMarketTitle(template.title);
        setMarketDescription(template.description);
        setMarketCategory(template.category);
        setMarketTags(template.tags);
        setActiveMarketTemplate(template.id);
        setMarketShowErrors(false);
        toast.info(
            `${template.name} loaded for a ${marketGridSize}×${marketGridSize} board.`,
            'Template applied'
        );
    };

    const handleLaunchMarket = async () => {
        if (submittingMarket) return;

        if (!marketTitle.trim()) {
            setMarketShowErrors(true);
            toast.error('Enter a title for your market.', 'Title required');
            return;
        }

        if (!marketEndsAt) {
            setMarketShowErrors(true);
            toast.error('Choose when the market resolves.', 'Resolution time required');
            return;
        }

        const endMs = new Date(marketEndsAt).getTime();
        if (!Number.isFinite(endMs) || endMs <= Date.now()) {
            setMarketShowErrors(true);
            toast.error('Resolution time must be in the future.', 'Invalid resolution time');
            return;
        }

        const activeSquares = marketSquares.slice(0, marketTotal);
        const missingIndex = activeSquares.findIndex((square) => !square.text.trim());
        if (missingIndex !== -1) {
            setMarketShowErrors(true);
            toast.error(
                `Square #${missingIndex + 1} needs a prediction.`,
                'Complete the board'
            );
            return;
        }

        setSubmittingMarket(true);
        try {
            let creator = user;
            if (!creator) creator = await loginAsGuest();

            const payload = {
                title: marketTitle.trim(),
                description: marketDescription.trim(),
                category: marketCategory,
                gameMode,
                gridSize: marketGridSize,
                creatorId: creator?.id,
                endsAt: new Date(endMs).toISOString(),
                tags: marketTags
                    .split(',')
                    .map((tag) => tag.trim())
                    .filter(Boolean),
                currency: 'coins',
                squares: activeSquares.map((square, index) => ({
                    description: square.text.trim(),
                    initialProbability: Math.min(
                        0.96,
                        Math.max(0.04, (Number(square.prob) || 50) / 100)
                    ),
                    position: index,
                })),
            };

            const created = await createBingo(payload);
            if (!created?.id) {
                throw new Error('The server did not return the new market id.');
            }

            const contracts = marketTotal + getDerivedMarketDefinitions(marketGridSize, gameMode).length;
            toast.success(
                `${created.title || payload.title} is live with ${contracts} LMSR contracts.`,
                'Prediction market launched'
            );
            navigate(`/community/${created.id}`);
        } catch (error) {
            setSubmittingMarket(false);
            toast.error(
                error?.message || 'Could not launch the market. Please try again.',
                'Launch failed'
            );
        }
    };

    /* ------------------------------ Room state ----------------------------- */

    const [roomName, setRoomName] = useState('');
    const [roomGridSize, setRoomGridSize] = useState(3);
    const [entryType, setEntryType] = useState('free');
    const [entryFee, setEntryFee] = useState(50);
    const [timeLimit, setTimeLimit] = useState(15);
    const [starterText, setStarterText] = useState('');
    const [roomSquares, setRoomSquares] = useState(makeEmptySquares);
    const [activeRoomTemplate, setActiveRoomTemplate] = useState(null);
    const [roomShowErrors, setRoomShowErrors] = useState(false);
    const [creatingRoom, setCreatingRoom] = useState(false);

    const roomTotal = roomGridSize * roomGridSize;
    const starterTiles = useMemo(() => parseStarterTiles(starterText), [starterText]);
    const isCrowdMode = gameMode === 'crowd_shuffle';

    const awaitingCodeRef = useRef(null);
    const roomTimeoutRef = useRef(null);

    useEffect(
        () => () => {
            if (roomTimeoutRef.current) {
                clearTimeout(roomTimeoutRef.current);
                roomTimeoutRef.current = null;
            }
        },
        []
    );

    // createRoom is a socket emit; GameContext focuses the new room on room_created.
    useEffect(() => {
        if (!creatingRoom) return;
        if (currentGameCode && currentGameCode !== awaitingCodeRef.current) {
            const code = currentGameCode;
            if (roomTimeoutRef.current) {
                clearTimeout(roomTimeoutRef.current);
                roomTimeoutRef.current = null;
            }
            awaitingCodeRef.current = null;
            setCreatingRoom(false);
            toast.success(
                `Room ${code} is ready. Share the code to invite players.`,
                'Live room created'
            );
            navigate(`/room/${code}`);
        }
    }, [creatingRoom, currentGameCode, navigate, toast]);

    const handleRoomGridChange = (size) => {
        setRoomGridSize(size);
        setRoomShowErrors(false);
    };

    const handleRoomSquareText = (index, text) => {
        setRoomSquares((prev) =>
            prev.map((square, i) => (i === index ? { ...square, text } : square))
        );
        setActiveRoomTemplate(null);
    };

    const applyRoomTemplate = (template) => {
        setRoomSquares(template.squares.map((square) => ({ ...square })));
        if (!roomName.trim()) setRoomName(template.roomName);
        setActiveRoomTemplate(template.id);
        setRoomShowErrors(false);
        toast.info(
            `${template.name} loaded for a ${roomGridSize}×${roomGridSize} board.`,
            'Template applied'
        );
    };

    const handleCreateRoom = async () => {
        if (creatingRoom) return;

        if (!roomName.trim()) {
            setRoomShowErrors(true);
            toast.error('Enter a name for your room.', 'Room name required');
            return;
        }

        let items = [];
        if (isCrowdMode) {
            items = starterTiles;
        } else {
            const activeSquares = roomSquares.slice(0, roomTotal);
            const missingIndex = activeSquares.findIndex((square) => !square.text.trim());
            if (missingIndex !== -1) {
                setRoomShowErrors(true);
                toast.error(
                    `Square #${missingIndex + 1} needs a prediction.`,
                    'Complete the board'
                );
                return;
            }
            items = activeSquares.map((square) => square.text.trim());
        }

        if (!isConnected) {
            toast.error(
                'Cannot reach the live server right now. Try again in a moment.',
                'Connection offline'
            );
            return;
        }

        setCreatingRoom(true);
        awaitingCodeRef.current = currentGameCode || null;

        try {
            let creator = user;
            if (!creator) creator = await loginAsGuest();

            const roomData = {
                name: roomName.trim(),
                gameMode,
                gridSize: roomGridSize,
                entryMode: entryType === 'pot' ? 'competitive' : 'casual',
                type: entryType === 'pot' ? 'serious' : 'fun',
                entryFee: entryType === 'pot' ? entryFee : 0,
                timeLimit,
                squaresPerPlayer: 3,
                items,
                leagueId: searchParams.get('leagueId') || null,
                leagueName: searchParams.get('leagueName') || null,
            };

            const player = {
                name: creator?.username || creator?.name || 'Host',
                id: creator?.id,
                userId: creator?.id,
                isHost: true,
            };

            createRoom(roomData, player);

            roomTimeoutRef.current = setTimeout(() => {
                roomTimeoutRef.current = null;
                awaitingCodeRef.current = null;
                setCreatingRoom(false);
                toast.error(
                    'Room creation timed out. Check your connection and try again.',
                    'No response from server'
                );
            }, 8000);
        } catch (error) {
            awaitingCodeRef.current = null;
            setCreatingRoom(false);
            toast.error(
                error?.message || 'Could not create the room. Please try again.',
                'Create room failed'
            );
        }
    };

    /* -------------------------------- Render ------------------------------- */

    return (
        <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8">
            <header className="mb-6">
                <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--text-primary)] sm:text-[30px]">
                    Create
                </h1>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    Launch a live prediction market or host a real-time party room.
                </p>

                <div
                    role="tablist"
                    aria-label="Create type"
                    className="mt-5 flex items-center gap-6 border-b border-[var(--border-subtle)]"
                >
                    {TABS.map((item) => {
                        const active = tab === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => handleTabChange(item.id)}
                                className={`relative -mb-px border-b-2 px-0.5 pb-2.5 pt-1 text-[13.5px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E5CFF]/40 ${
                                    active
                                        ? 'border-[#2E5CFF] text-[var(--text-primary)]'
                                        : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                            >
                                {item.label}
                            </button>
                        );
                    })}
                </div>
            </header>

            <div className="mb-6">
                <div className="mb-2 flex items-center justify-between gap-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Game Mode
                    </h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                        {tab === 'market'
                            ? 'Sets the contract set and settlement rules'
                            : 'Sets the stage payout schedule'}
                    </span>
                </div>
                <GameModeSelector mode={gameMode} onChange={handleModeChange} />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
                {tab === 'market' ? (
                    <>
                        <div className="min-w-0 space-y-5">
                            <SectionCard
                                title="Market details"
                                description="Traders see this header on the market page."
                            >
                                <div>
                                    <label htmlFor="market-title" className={labelClass}>
                                        Title
                                    </label>
                                    <input
                                        id="market-title"
                                        type="text"
                                        value={marketTitle}
                                        onChange={(event) => setMarketTitle(event.target.value)}
                                        placeholder="e.g., AI Keynote: What Ships Next?"
                                        className={inputClass}
                                    />
                                </div>

                                <div>
                                    <label htmlFor="market-description" className={labelClass}>
                                        Short description
                                    </label>
                                    <textarea
                                        id="market-description"
                                        rows={2}
                                        value={marketDescription}
                                        onChange={(event) =>
                                            setMarketDescription(event.target.value)
                                        }
                                        placeholder="One or two lines on what traders are pricing in."
                                        className={textareaClass}
                                    />
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <label htmlFor="market-category" className={labelClass}>
                                            Category
                                        </label>
                                        <select
                                            id="market-category"
                                            value={marketCategory}
                                            onChange={(event) =>
                                                setMarketCategory(event.target.value)
                                            }
                                            className={inputClass}
                                        >
                                            {CATEGORY_OPTIONS.map((category) => (
                                                <option key={category} value={category}>
                                                    {category}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label htmlFor="market-ends-at" className={labelClass}>
                                            Resolution End
                                        </label>
                                        <input
                                            id="market-ends-at"
                                            type="datetime-local"
                                            value={marketEndsAt}
                                            onChange={(event) =>
                                                setMarketEndsAt(event.target.value)
                                            }
                                            className={inputClass}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label htmlFor="market-tags" className={labelClass}>
                                        Tags
                                    </label>
                                    <input
                                        id="market-tags"
                                        type="text"
                                        value={marketTags}
                                        onChange={(event) => setMarketTags(event.target.value)}
                                        placeholder="Comma separated, e.g. tech, ai, keynote"
                                        className={inputClass}
                                    />
                                </div>
                            </SectionCard>

                            <SectionCard
                                title="Board"
                                description="Write one sharp, verifiable prediction per square."
                                action={
                                    <GridSizeToggle
                                        value={marketGridSize}
                                        onChange={handleMarketGridChange}
                                    />
                                }
                            >
                                <TemplatePicker
                                    activeId={activeMarketTemplate}
                                    hint="Fills board, title & odds"
                                    onPick={applyMarketTemplate}
                                />

                                <div className="border-t border-[var(--border-subtle)] pt-4">
                                    <div className="mb-2 flex items-center justify-between gap-2">
                                        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                            Squares &amp; Initial Odds
                                        </p>
                                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                            {marketTotal} squares · 20–80%
                                        </span>
                                    </div>
                                    <SquareEditor
                                        squares={marketSquares}
                                        total={marketTotal}
                                        showProbability
                                        showErrors={marketShowErrors}
                                        onTextChange={handleMarketSquareText}
                                        onProbChange={handleMarketSquareProb}
                                    />
                                </div>
                            </SectionCard>
                        </div>

                        <MarketPreview
                            gridSize={marketGridSize}
                            squares={marketSquares}
                            mode={gameMode}
                            isSignedIn={Boolean(user)}
                            submitting={submittingMarket}
                            onLaunch={handleLaunchMarket}
                        />
                    </>
                ) : (
                    <>
                        <div className="min-w-0 space-y-5">
                            <SectionCard
                                title="Room setup"
                                description="Players join with a 6-character room code."
                            >
                                <div>
                                    <label htmlFor="room-name" className={labelClass}>
                                        Room Name
                                    </label>
                                    <input
                                        id="room-name"
                                        type="text"
                                        value={roomName}
                                        onChange={(event) => setRoomName(event.target.value)}
                                        placeholder="e.g., Friday Night Party"
                                        aria-invalid={
                                            (roomShowErrors && !roomName.trim()) || undefined
                                        }
                                        className={`${inputClass} ${
                                            roomShowErrors && !roomName.trim()
                                                ? 'border-[var(--no)]'
                                                : ''
                                        }`}
                                    />
                                </div>

                                <div>
                                    <p className={labelClass}>Grid Size</p>
                                    <GridSizeToggle
                                        value={roomGridSize}
                                        onChange={handleRoomGridChange}
                                    />
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <p className={labelClass}>Entry Type</p>
                                        <div className="grid grid-cols-2 gap-2">
                                            {[
                                                {
                                                    id: 'free',
                                                    label: 'Free Play',
                                                    caption: 'No entry fee',
                                                },
                                                {
                                                    id: 'pot',
                                                    label: 'Coin Pot',
                                                    caption: 'Paid entry, split pot',
                                                },
                                            ].map((option) => {
                                                const active = entryType === option.id;
                                                return (
                                                    <button
                                                        key={option.id}
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => setEntryType(option.id)}
                                                        className={`${choiceClass(active)} px-3 py-2 text-center`}
                                                    >
                                                        <span className="block text-[12.5px] font-semibold">
                                                            {option.label}
                                                        </span>
                                                        <span className="mt-0.5 block text-[10.5px] opacity-80">
                                                            {option.caption}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <div>
                                        <p className={labelClass}>Time Limit</p>
                                        <div className="grid grid-cols-4 gap-2">
                                            {TIME_LIMITS.map((option) => {
                                                const active = timeLimit === option.value;
                                                return (
                                                    <button
                                                        key={option.value}
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => setTimeLimit(option.value)}
                                                        className={`${choiceClass(active)} h-[54px] px-2 text-[12px] font-semibold tabular-nums`}
                                                    >
                                                        {option.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                {entryType === 'pot' && (
                                    <div>
                                        <p className={labelClass}>Entry Fee (coins per player)</p>
                                        <div className="grid grid-cols-4 gap-2">
                                            {ENTRY_FEES.map((fee) => {
                                                const active = entryFee === fee;
                                                return (
                                                    <button
                                                        key={fee}
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => setEntryFee(fee)}
                                                        className={`${choiceClass(active)} flex h-10 items-center justify-center gap-1 px-2 text-[12.5px] font-semibold tabular-nums`}
                                                    >
                                                        {fee}
                                                        <span className="text-[10.5px] font-normal opacity-75">
                                                            coins
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                                            Each player pays {entryFee} coins. The pot is split by
                                            the stage schedule in the preview.
                                        </p>
                                    </div>
                                )}
                            </SectionCard>

                            {isCrowdMode ? (
                                <SectionCard
                                    title="Starter tiles"
                                    description="Optional seed tiles for the shared pool."
                                >
                                    <div>
                                        <label htmlFor="room-starters" className={labelClass}>
                                            One tile per line
                                        </label>
                                        <textarea
                                            id="room-starters"
                                            rows={5}
                                            value={starterText}
                                            onChange={(event) =>
                                                setStarterText(event.target.value)
                                            }
                                            placeholder={
                                                'Best Dressed steals the red carpet\nHost opens with a musical number'
                                            }
                                            className={textareaClass}
                                        />
                                    </div>
                                    <p className="text-[11.5px] leading-relaxed text-[var(--text-muted)] tabular-nums">
                                        {starterTiles.length > 0
                                            ? `${starterTiles.length} starter ${
                                                  starterTiles.length === 1 ? 'tile' : 'tiles'
                                              } queued. `
                                            : ''}
                                        Players will also submit their own tiles live in the
                                        lobby. Up to 30 pool tiles.
                                    </p>
                                </SectionCard>
                            ) : (
                                <SectionCard
                                    title="Board"
                                    description={`${roomGridSize}×${roomGridSize} board · ${roomTotal} tiles`}
                                >
                                    <TemplatePicker
                                        activeId={activeRoomTemplate}
                                        hint="Fills board & room name"
                                        onPick={applyRoomTemplate}
                                    />

                                    <div className="border-t border-[var(--border-subtle)] pt-4">
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                                                Room Squares
                                            </p>
                                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                                {roomTotal} squares
                                            </span>
                                        </div>
                                        <SquareEditor
                                            squares={roomSquares}
                                            total={roomTotal}
                                            showProbability={false}
                                            showErrors={roomShowErrors}
                                            onTextChange={handleRoomSquareText}
                                        />
                                    </div>
                                </SectionCard>
                            )}
                        </div>

                        <RoomPreview
                            mode={gameMode}
                            gridSize={roomGridSize}
                            squares={roomSquares}
                            starterTiles={starterTiles}
                            entryType={entryType}
                            entryFee={entryFee}
                            timeLimit={timeLimit}
                            isSignedIn={Boolean(user)}
                            creating={creatingRoom}
                            onCreate={handleCreateRoom}
                        />
                    </>
                )}
            </div>
        </div>
    );
}
