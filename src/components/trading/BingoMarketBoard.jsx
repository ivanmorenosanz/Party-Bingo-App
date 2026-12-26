import { Fragment, useMemo, useState } from 'react';
import {
  evaluateBoardState,
  getBoardLines,
  getDerivedMarketDefinitions,
  normalizeGameMode,
} from '../../utils/lmsr';

/**
 * Polymarket-Bingo Interactive Contract Matrix.
 *
 * Props:
 *   bingo            — normalized bingo (squares + derivedMarkets + gridSize + gameMode)
 *   selectedMarketId — id of the selected square or derived market
 *   onSelectMarket   — (marketId) => void, called when a cell / line tile is clicked
 *   positions        — user's positions (used for the tiny 5Y / 3N holding pills)
 *
 * Layout: n×n square cells + a Row rail (R1..Rn) on the right + a Column rail
 * (C1..Cn) underneath + a diagonals / milestones bar (D1, D2, Any 2 Lines, Full
 * Board). Hovering or selecting a line highlights its constituent squares so
 * the bingo geometry is obvious at a glance.
 */

// Keyed by milestone / line code (D1, D2, TWO_LINES, FULL_BOARD)
const MILESTONE_BONUS_LABEL = {
  D1: '+25%',
  D2: '+25%',
  TWO_LINES: '+50%',
  FULL_BOARD: '+100%',
};

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0));

function fmtShares(value) {
  const n = Number(value) || 0;
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function getSquareState(square) {
  if (!square) return 'open';
  const out = square.resolvedOutcome ?? square.resolved_outcome;
  if (out === 1 || out === true || square.status === 'yes') return 'hit';
  if (out === 0 || out === false || square.status === 'no') return 'miss';
  return 'open';
}

function getDerivedState(market) {
  if (!market) return 'open';
  const out = market.resolvedOutcome ?? market.resolved_outcome;
  if (out === 1 || out === true) return 'hit';
  if (out === 0 || out === false) return 'miss';
  if (['resolved', 'settled', 'closed'].includes(String(market.status || '').toLowerCase())) return 'miss';
  return 'open';
}

function getDerivedBadge(code, derivedState, boardState) {
  if (derivedState === 'hit') return { label: 'HIT', tone: 'hit' };
  if (derivedState === 'miss') return { label: 'MISS', tone: 'miss' };

  if (code === 'FULL_BOARD') {
    return boardState?.isFullBoardDead ? { label: 'DEAD', tone: 'dead' } : null;
  }
  if (code === 'TWO_LINES') {
    const completed = boardState?.completedLineCount || 0;
    const possible = boardState?.possibleLines?.length || 0;
    return completed + possible < 2 ? { label: 'DEAD', tone: 'dead' } : null;
  }

  const lineState = (boardState?.lineStates || []).find((line) => line.code === code)?.state;
  if (lineState === 'completed') return { label: 'HIT', tone: 'hit' };
  if (lineState === 'dead') return { label: 'DEAD', tone: 'dead' };
  return null;
}

function badgeClasses(tone, compact = false) {
  const base = compact
    ? 'rounded px-1 py-px text-[8.5px] font-bold uppercase leading-none'
    : 'rounded px-1 py-px text-[9px] font-bold uppercase leading-none';
  if (tone === 'hit') return `${base} bg-emerald-500/15 text-emerald-500`;
  if (tone === 'miss') return `${base} bg-rose-500/15 text-rose-500`;
  return `${base} bg-[var(--bg-card)] text-[var(--text-muted)]`;
}

function lineToneClasses({ isSelected, isHovered, badge }) {
  const classes = [];
  if (isSelected) {
    classes.push('border-[#2E5CFF] bg-[#2E5CFF]/[0.07]');
  } else if (isHovered) {
    classes.push('border-amber-500/70 bg-amber-500/[0.06]');
  } else if (badge?.tone === 'hit') {
    classes.push('border-emerald-500/50 bg-emerald-500/[0.06] hover:border-emerald-500/70');
  } else if (badge?.tone === 'miss') {
    classes.push('border-rose-500/35 bg-rose-500/[0.04] hover:border-rose-500/50');
  } else {
    classes.push('border-[var(--border-subtle)] hover:border-[var(--border-strong)]');
  }
  return classes.join(' ');
}

/* -------------------------------------------------------------------------- */
/* Square cell                                                                */
/* -------------------------------------------------------------------------- */

function SquareCell({
  square,
  index,
  state,
  holding,
  isSelected,
  isHoverHighlight,
  isSelectedHighlight,
  compact,
  onSelect,
}) {
  const price = clamp01(Number(square.currentPrice ?? square.yesPrice ?? 0.5));
  const pct = Math.round(price * 100);
  const noPct = 100 - pct;
  const hit = state === 'hit';
  const miss = state === 'miss';
  const resolved = hit || miss;
  const interactive = Boolean(square.id);
  const holdYes = Number(holding?.YES) || 0;
  const holdNo = Number(holding?.NO) || 0;

  const classes = [];
  if (hit) classes.push('border-emerald-500/50 bg-emerald-500/[0.06]');
  else if (miss) classes.push('border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70');
  else
    classes.push(
      'border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]'
    );

  if (isSelected) {
    classes.push('border-[#2E5CFF] bg-[#2E5CFF]/[0.04] ring-2 ring-inset ring-[#2E5CFF] hover:bg-[#2E5CFF]/[0.06]');
  } else if (isHoverHighlight) {
    classes.push('bg-amber-500/[0.05] ring-1 ring-inset ring-amber-500/80');
  } else if (isSelectedHighlight) {
    classes.push('bg-[#2E5CFF]/[0.03] ring-1 ring-inset ring-[#2E5CFF]/60');
  }

  return (
    <button
      type="button"
      onClick={() => interactive && onSelect?.()}
      disabled={!interactive}
      aria-pressed={isSelected}
      aria-label={`Square ${index + 1}: ${square.description}, ${pct}% chance${
        hit ? ', resolved HIT' : miss ? ', resolved MISS' : ''
      }`}
      className={`relative flex ${
        compact ? 'min-h-[104px] p-2 sm:min-h-[118px]' : 'min-h-[122px] p-2.5 sm:min-h-[140px] sm:p-3'
      } flex-col overflow-hidden rounded-lg border text-left transition-colors duration-100 disabled:cursor-default ${classes.join(' ')}`}
    >
      {/* Top row: index + holding pills + resolved badge */}
      <div className="flex min-h-[16px] items-center justify-between gap-1">
        <span className="text-[10px] font-semibold uppercase leading-none tracking-wide text-[var(--text-muted)] tabular-nums">
          #{index + 1}
        </span>
        <span className="flex items-center gap-1">
          {holdYes > 0 && (
            <span
              className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1 py-px text-[10px] font-semibold leading-none text-emerald-500 tabular-nums"
              title={`You hold ${fmtShares(holdYes)} YES shares`}
            >
              {fmtShares(holdYes)}Y
            </span>
          )}
          {holdNo > 0 && (
            <span
              className="rounded border border-rose-500/40 bg-rose-500/10 px-1 py-px text-[10px] font-semibold leading-none text-rose-500 tabular-nums"
              title={`You hold ${fmtShares(holdNo)} NO shares`}
            >
              {fmtShares(holdNo)}N
            </span>
          )}
          {resolved && (
            <span
              className={`rounded px-1 py-px text-[9px] font-bold uppercase leading-none tracking-wide ${
                hit ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/10 text-rose-500'
              }`}
            >
              {hit ? 'HIT' : 'MISS'}
            </span>
          )}
        </span>
      </div>

      {/* Description — 2 line clamp */}
      <p
        className={`mt-1.5 line-clamp-2 ${
          compact ? 'text-[11px] sm:text-[12px]' : 'text-[12px] sm:text-[13px]'
        } font-medium leading-tight ${
          miss
            ? 'text-[var(--text-muted)] line-through decoration-rose-400/70'
            : 'text-[var(--text-primary)]'
        }`}
      >
        {square.description}
      </p>

      {/* Probability + cents micro-line */}
      <div className="mt-auto pt-2">
        <p
          className={`${
            compact ? 'text-[17px]' : 'text-[19px]'
          } font-semibold leading-none tracking-tight tabular-nums ${
            hit ? 'text-emerald-500' : miss ? 'text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
          }`}
        >
          {pct}%
        </p>
        <p className="mt-1.5 text-[10.5px] font-medium leading-tight text-[var(--text-secondary)] tabular-nums">
          {resolved ? (hit ? 'Resolved YES · 100¢' : 'Resolved NO · 0¢') : `Y ${pct}¢ · N ${noPct}¢`}
        </p>
      </div>

      {/* Subtle 2px bottom probability bar */}
      <span
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[var(--border-subtle)]/70"
        aria-hidden="true"
      >
        <span
          className="absolute inset-y-0 left-0"
          style={{
            width: `${hit ? 100 : miss ? 0 : pct}%`,
            backgroundColor: hit ? '#00C278' : miss ? '#E64848' : '#2E5CFF',
          }}
        />
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Row / Column rail tile                                                     */
/* -------------------------------------------------------------------------- */

function RailTile({ code, market, boardState, isSelected, isHovered, variant = 'row', onSelect, onHover, onLeave }) {
  const derivedState = getDerivedState(market);
  const badge = getDerivedBadge(code, derivedState, boardState);
  const hasMarket = Boolean(market?.id);
  const price = clamp01(Number(market?.currentPrice ?? market?.yesPrice ?? 0));
  const pct = Math.round(price * 100);
  const isCol = variant === 'col';

  return (
    <button
      type="button"
      onClick={() => hasMarket && onSelect?.(code)}
      onMouseEnter={() => hasMarket && onHover?.(code)}
      onMouseLeave={() => onLeave?.()}
      onFocus={() => hasMarket && onHover?.(code)}
      onBlur={() => onLeave?.()}
      disabled={!hasMarket}
      aria-pressed={isSelected}
      title={market?.label ? `${market.label} — ${pct}% chance` : code}
      className={`relative flex w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border px-1.5 py-1.5 text-center transition-colors duration-100 disabled:cursor-default ${
        isCol ? 'h-[58px]' : 'h-full min-h-[64px]'
      } ${lineToneClasses({ isSelected, isHovered, badge })}`}
    >
      <span className="flex items-center gap-1 leading-none">
        <span
          className={`text-[10.5px] font-bold uppercase tracking-wide ${
            isSelected ? 'text-[#2E5CFF]' : 'text-[var(--text-secondary)]'
          }`}
        >
          {code}
        </span>
        {badge && <span className={badgeClasses(badge.tone, true)}>{badge.label}</span>}
      </span>
      <span
        className={`text-[15px] font-semibold leading-none tabular-nums ${
          badge?.tone === 'hit'
            ? 'text-emerald-500'
            : badge?.tone === 'miss' || badge?.tone === 'dead'
              ? 'text-[var(--text-muted)]'
              : 'text-[var(--text-primary)]'
        }`}
      >
        {hasMarket ? `${pct}%` : '—'}
      </span>
      <span className="text-[9.5px] font-medium leading-none text-[var(--text-muted)] tabular-nums">
        {hasMarket ? `${pct}¢` : '\u00A0'}
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Diagonals & milestones bar tile                                            */
/* -------------------------------------------------------------------------- */

function MilestoneTile({
  code,
  displayCode,
  label,
  market,
  boardState,
  isSelected,
  isHovered,
  bonusLabel,
  onSelect,
  onHover,
  onLeave,
}) {
  const derivedState = getDerivedState(market);
  const badge = getDerivedBadge(code, derivedState, boardState);
  const hasMarket = Boolean(market?.id);
  const price = clamp01(Number(market?.currentPrice ?? market?.yesPrice ?? 0));
  const pct = Math.round(price * 100);
  const noPct = 100 - pct;

  return (
    <button
      type="button"
      onClick={() => hasMarket && onSelect?.(code)}
      onMouseEnter={() => hasMarket && onHover?.(code)}
      onMouseLeave={() => onLeave?.()}
      onFocus={() => hasMarket && onHover?.(code)}
      onBlur={() => onLeave?.()}
      disabled={!hasMarket}
      aria-pressed={isSelected}
      title={`${label} — ${pct}% chance`}
      className={`flex min-w-[150px] flex-1 basis-[calc(50%-0.25rem)] items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors duration-100 disabled:cursor-default sm:basis-0 ${lineToneClasses(
        { isSelected, isHovered, badge }
      )}`}
    >
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] font-semibold leading-none text-[var(--text-primary)]">
            {displayCode}
          </span>
          {bonusLabel && (
            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[9.5px] font-semibold leading-none text-amber-500 tabular-nums">
              {bonusLabel}
            </span>
          )}
          {badge && <span className={badgeClasses(badge.tone)}>{badge.label}</span>}
        </span>
        <span className="mt-1.5 block truncate text-[11px] leading-4 text-[var(--text-muted)]">{label}</span>
      </span>
      <span className="shrink-0 text-right">
        <span
          className={`block text-[17px] font-semibold leading-none tabular-nums ${
            badge?.tone === 'hit'
              ? 'text-emerald-500'
              : badge?.tone === 'miss' || badge?.tone === 'dead'
                ? 'text-[var(--text-muted)]'
                : 'text-[var(--text-primary)]'
          }`}
        >
          {hasMarket ? `${pct}%` : '—'}
        </span>
        <span className="mt-1.5 block text-[10px] font-medium leading-none text-[var(--text-muted)] tabular-nums">
          {hasMarket ? `Y ${pct}¢ · N ${noPct}¢` : '\u00A0'}
        </span>
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Board                                                                      */
/* -------------------------------------------------------------------------- */

export default function BingoMarketBoard({ bingo, selectedMarketId, onSelectMarket, positions = [] }) {
  const [hoverCode, setHoverCode] = useState(null);

  const n = Math.max(2, Math.min(5, Math.floor(Number(bingo?.gridSize) || 3)));
  const total = n * n;
  const compact = n >= 4;
  const gameMode = normalizeGameMode(bingo?.gameMode);
  const isProgressive = gameMode === 'progressive';

  const squares = useMemo(() => {
    const list = Array.isArray(bingo?.squares) ? bingo.squares : [];
    const byPosition = new Map();
    list.forEach((square, index) => {
      if (!square) return;
      const pos = Number.isInteger(square.position) ? square.position : index;
      if (pos >= 0 && pos < total) byPosition.set(pos, square);
    });
    return Array.from({ length: total }, (_, pos) =>
      byPosition.get(pos) || {
        id: null,
        position: pos,
        description: `Square ${pos + 1}`,
        currentPrice: 0.5,
        yesPrice: 0.5,
        noPrice: 0.5,
        status: 'open',
        resolvedOutcome: null,
      }
    );
  }, [bingo?.squares, total]);

  const derivedMarkets = useMemo(
    () => (Array.isArray(bingo?.derivedMarkets) ? bingo.derivedMarkets : []),
    [bingo?.derivedMarkets]
  );

  const marketByCode = useMemo(
    () => new Map(derivedMarkets.map((market) => [market.code, market])),
    [derivedMarkets]
  );

  const boardState = useMemo(() => evaluateBoardState(squares, n), [squares, n]);

  // Aggregate net shares per market & direction for the tiny holding pills
  const holdings = useMemo(() => {
    const map = new Map();
    const bingoId = bingo?.id;
    (Array.isArray(positions) ? positions : []).forEach((position) => {
      if (!position) return;
      if (position.bingoId && bingoId && String(position.bingoId) !== String(bingoId)) return;
      const net = Number(position.netShares);
      if (!Number.isFinite(net) || net <= 0) return;
      const marketId = position.marketId;
      if (!marketId) return;
      const dir = String(position.direction || position.side || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES';
      if (!map.has(marketId)) map.set(marketId, { YES: 0, NO: 0 });
      map.get(marketId)[dir] += net;
    });
    return map;
  }, [positions, bingo?.id]);

  const definitionPositions = useMemo(() => {
    const map = new Map();
    getDerivedMarketDefinitions(n, gameMode).forEach((def) => {
      if (def.code === 'TWO_LINES') return;
      map.set(def.code, def.positions || []);
    });
    return map;
  }, [n, gameMode]);

  const { selectedCode, selectedCells, hoverCells } = useMemo(() => {
    const completedSet = new Set(boardState.completedLines || []);
    const cellsFor = (code) => {
      if (!code) return [];
      if (code === 'TWO_LINES') {
        return getBoardLines(n)
          .filter((line) => completedSet.has(line.code))
          .flatMap((line) => line.positions);
      }
      const dm = marketByCode.get(code);
      if (dm && Array.isArray(dm.squarePositions) && dm.squarePositions.length) {
        return dm.squarePositions;
      }
      return definitionPositions.get(code) || [];
    };

    const selectedDerived = derivedMarkets.find(
      (market) => market.id === selectedMarketId || market.code === selectedMarketId
    );
    const activeCode = selectedDerived?.code || (marketByCode.has(selectedMarketId) ? selectedMarketId : null);
    return {
      selectedCode: activeCode,
      selectedCells: new Set(activeCode ? cellsFor(activeCode) : []),
      hoverCells: new Set(hoverCode ? cellsFor(hoverCode) : []),
    };
  }, [boardState, derivedMarkets, selectedMarketId, hoverCode, marketByCode, definitionPositions, n]);

  if (!bingo) return null;

  const selectDerived = (code) => {
    const market = marketByCode.get(code);
    if (market?.id) onSelectMarket?.(market.id);
  };
  const hoverLine = (code) => setHoverCode(code);
  const clearHover = () => setHoverCode(null);

  const milestoneItems = [
    { code: 'D1', displayCode: 'D1 ↘', label: 'Main Diagonal' },
    { code: 'D2', displayCode: 'D2 ↙', label: 'Anti Diagonal' },
    ...(isProgressive || marketByCode.has('TWO_LINES')
      ? [{ code: 'TWO_LINES', displayCode: 'Any 2 Lines', label: 'Two completed lines' }]
      : []),
    { code: 'FULL_BOARD', displayCode: 'Full Board', label: `Blackout · All ${total} squares` },
  ];

  const railGridStyle = {
    gridTemplateColumns: `repeat(${n}, minmax(0, 1fr)) clamp(68px, 16%, 96px)`,
  };

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--border-subtle)] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            Contract Matrix
          </h2>
          <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)] tabular-nums">
            {n}×{n}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-[2px] border border-[#2E5CFF] bg-[#2E5CFF]/20"
              aria-hidden="true"
            />
            Selected
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-[2px] border border-amber-500 bg-amber-500/20"
              aria-hidden="true"
            />
            Hovered line
          </span>
          <span className="hidden sm:inline">Hover a rail to trace its squares</span>
        </div>
      </div>

      <div className="p-3 sm:p-4">
        {/* Matrix: n×n cells + right Row rail + bottom Column rail */}
        <div className="grid gap-1.5 sm:gap-2" style={railGridStyle}>
          {Array.from({ length: n }).map((_, row) => {
            const rowCode = `R${row + 1}`;
            return (
              <Fragment key={`row-${row}`}>
                {Array.from({ length: n }).map((__, col) => {
                  const pos = row * n + col;
                  const square = squares[pos];
                  const state = getSquareState(square);
                  const isSelected = Boolean(square.id) && square.id === selectedMarketId;
                  return (
                    <SquareCell
                      key={square.id || `pos-${pos}`}
                      square={square}
                      index={pos}
                      state={state}
                      holding={holdings.get(square.id)}
                      isSelected={isSelected}
                      isHoverHighlight={hoverCells.has(pos)}
                      isSelectedHighlight={selectedCells.has(pos)}
                      compact={compact}
                      onSelect={() => onSelectMarket?.(square.id)}
                    />
                  );
                })}
                <RailTile
                  code={rowCode}
                  market={marketByCode.get(rowCode)}
                  boardState={boardState}
                  isSelected={selectedCode === rowCode}
                  isHovered={hoverCode === rowCode}
                  variant="row"
                  onSelect={selectDerived}
                  onHover={hoverLine}
                  onLeave={clearHover}
                />
              </Fragment>
            );
          })}

          {/* Bottom Column rail */}
          {Array.from({ length: n }).map((_, col) => {
            const colCode = `C${col + 1}`;
            return (
              <RailTile
                key={colCode}
                code={colCode}
                market={marketByCode.get(colCode)}
                boardState={boardState}
                isSelected={selectedCode === colCode}
                isHovered={hoverCode === colCode}
                variant="col"
                onSelect={selectDerived}
                onHover={hoverLine}
                onLeave={clearHover}
              />
            );
          })}

          {/* Corner status cell */}
          <div
            className="flex h-[58px] flex-col items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-1.5 text-center"
            aria-label={`${boardState.hitCount} of ${total} squares hit, ${boardState.completedLineCount} lines completed`}
          >
            <span className="text-[13px] font-semibold leading-none text-[var(--text-primary)] tabular-nums">
              {boardState.hitCount}/{total}
            </span>
            <span className="mt-1 text-[9px] font-semibold uppercase leading-none tracking-wide text-[var(--text-muted)]">
              HIT · {boardState.completedLineCount} {boardState.completedLineCount === 1 ? 'LINE' : 'LINES'}
            </span>
          </div>
        </div>

        {/* Diagonals & Milestones Bar */}
        <div className="mt-3 flex flex-wrap gap-2">
          {milestoneItems.map((item) => (
            <MilestoneTile
              key={item.code}
              code={item.code}
              displayCode={item.displayCode}
              label={item.label}
              market={marketByCode.get(item.code)}
              boardState={boardState}
              isSelected={selectedCode === item.code}
              isHovered={hoverCode === item.code}
              bonusLabel={isProgressive ? MILESTONE_BONUS_LABEL[item.code] || null : null}
              onSelect={selectDerived}
              onHover={hoverLine}
              onLeave={clearHover}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
