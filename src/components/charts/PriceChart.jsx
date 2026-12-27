import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';

/**
 * Polymarket / Kalshi style binary contract chart.
 *
 * Props:
 *   history      — [{ price, timestamp, volume }] (price is a 0..1 probability)
 *   currentPrice — live probability (0..1), anchored on the right edge
 *   label        — contract name, e.g. "Square #2" or "Row 1"
 *   subtitle     — one-line contract description
 *   status       — 'open' | 'resolved' | anything non-open shows a Settled chip
 *
 * The plot is a fixed viewBox (640×200) stretched across the card. Strokes use
 * `vector-effect: non-scaling-stroke` and dots / labels are HTML overlays so
 * they stay perfectly crisp at every width. Height never changes when the
 * user switches timeframes or hovers the chart.
 */

const VB_W = 640;
const VB_H = 200;
const PAD_L = 6;
const PAD_R = 52; // reserve room on the right for the HTML Y-axis labels
const PAD_T = 8;
const PAD_B = 8;
const PLOT_W = VB_W - PAD_L - PAD_R;
const PLOT_H = VB_H - PAD_T - PAD_B;

const TIMEFRAMES = [
  { key: '1H', ms: 60 * 60 * 1000 },
  { key: '6H', ms: 6 * 60 * 60 * 1000 },
  { key: '1D', ms: 24 * 60 * 60 * 1000 },
  { key: '1W', ms: 7 * 24 * 60 * 60 * 1000 },
  { key: 'ALL', ms: Infinity },
];

const Y_TICKS = [1, 0.75, 0.5, 0.25, 0];

const UP_COLOR = '#00C278';
const DOWN_COLOR = '#E64848';
const FLAT_COLOR = '#2E5CFF';

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0));
const priceToY = (price) => PAD_T + (1 - clamp01(price)) * PLOT_H;
const pctX = (x) => `${(x / VB_W) * 100}%`;
const pctY = (y) => `${(y / VB_H) * 100}%`;

function normalizeHistory(history, currentPrice) {
  const now = Date.now();
  const fallbackPrice = clamp01(Number.isFinite(Number(currentPrice)) ? Number(currentPrice) : 0.5);
  const list = Array.isArray(history) ? history : [];

  const points = list
    .map((pt, index) => {
      const rawPrice = Number(pt?.price ?? pt?.yesPrice ?? pt?.value);
      if (!Number.isFinite(rawPrice)) return null;
      const parsedTs =
        typeof pt?.timestamp === 'number' ? pt.timestamp : Date.parse(pt?.timestamp);
      return {
        price: clamp01(rawPrice),
        timestamp: Number.isFinite(parsedTs) ? parsedTs : now - (list.length - index) * 3600000,
        volume: Number(pt?.volume) || 0,
        synthetic: false,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);

  // Collapse duplicate timestamps (keep the latest print)
  const deduped = [];
  points.forEach((pt) => {
    if (deduped.length && deduped[deduped.length - 1].timestamp === pt.timestamp) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  });

  if (deduped.length === 0) {
    return [
      { price: fallbackPrice, timestamp: now - 3600000, volume: 0, synthetic: true },
      { price: fallbackPrice, timestamp: now, volume: 0, synthetic: true },
    ];
  }

  if (deduped.length === 1) {
    const only = deduped[0];
    const live = Number.isFinite(Number(currentPrice)) ? clamp01(currentPrice) : only.price;
    return [only, { price: live, timestamp: only.timestamp + 60000, volume: 0, synthetic: true }];
  }

  // Anchor the live price at the right edge if the history has not caught up yet
  const live = Number(currentPrice);
  if (Number.isFinite(live)) {
    const last = deduped[deduped.length - 1];
    if (Math.abs(clamp01(live) - last.price) > 1e-4) {
      deduped.push({ price: clamp01(live), timestamp: last.timestamp + 1000, volume: 0, synthetic: true });
    }
  }

  return deduped;
}

function formatStamp(point) {
  if (!point || point.synthetic) return 'Live';
  const date = new Date(point.timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function PriceChart({
  history = [],
  currentPrice = 0.5,
  label = '',
  subtitle = '',
  status = 'open',
}) {
  const gradientId = useId().replace(/:/g, '');
  const wrapRef = useRef(null);
  const [timeframe, setTimeframe] = useState('ALL');
  const [hoverIndex, setHoverIndex] = useState(null);

  const allPoints = useMemo(() => normalizeHistory(history, currentPrice), [history, currentPrice]);

  const visible = useMemo(() => {
    const tf = TIMEFRAMES.find((t) => t.key === timeframe) || TIMEFRAMES[TIMEFRAMES.length - 1];
    if (!Number.isFinite(tf.ms)) return allPoints;
    const end = allPoints[allPoints.length - 1].timestamp;
    const start = end - tf.ms;
    const inWindow = allPoints.filter((p) => p.timestamp >= start);
    if (inWindow.length === 0) return allPoints.slice(-1);
    const firstIdx = allPoints.indexOf(inWindow[0]);
    // Anchor the line with the print immediately before the window
    if (firstIdx > 0 && inWindow.length < 2) return [allPoints[firstIdx - 1], ...inWindow];
    return inWindow;
  }, [allPoints, timeframe]);

  const coords = useMemo(() => {
    const pts = visible.length === 1 ? [visible[0], visible[0]] : visible;
    const count = pts.length;
    return pts.map((p, i) => ({
      ...p,
      x: PAD_L + (i / (count - 1)) * PLOT_W,
      y: priceToY(p.price),
    }));
  }, [visible]);

  const first = coords[0];
  const last = coords[coords.length - 1];

  const linePath = useMemo(
    () => coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(2)},${c.y.toFixed(2)}`).join(' '),
    [coords]
  );
  const baselineY = VB_H - PAD_B;
  const areaPath = `${linePath} L ${last.x.toFixed(2)},${baselineY} L ${first.x.toFixed(2)},${baselineY} Z`;

  const deltaPct = (last.price - first.price) * 100;
  const isUp = deltaPct > 0.05;
  const isDown = deltaPct < -0.05;
  const trend = isUp ? 'up' : isDown ? 'down' : 'flat';
  const lineColor = trend === 'up' ? UP_COLOR : trend === 'down' ? DOWN_COLOR : FLAT_COLOR;
  const DeltaIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;
  const deltaClass =
    trend === 'up' ? 'text-emerald-500' : trend === 'down' ? 'text-rose-500' : 'text-[var(--text-muted)]';
  const deltaSign = isUp ? '+' : isDown ? '-' : '';
  const deltaMagnitude = Math.abs(deltaPct) < 0.05 ? '0.0' : Math.abs(deltaPct).toFixed(1);
  const deltaText = `${deltaSign}${deltaMagnitude}%`;
  const headlinePct = Math.round(clamp01(last.price) * 100);
  const settled = String(status || 'open').toLowerCase() !== 'open';

  const handlePointer = useCallback(
    (event) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const svgX = Math.min(PAD_L + PLOT_W, Math.max(PAD_L, ratio * VB_W));
      const index = Math.round(((svgX - PAD_L) / PLOT_W) * (coords.length - 1));
      setHoverIndex(Math.min(coords.length - 1, Math.max(0, index)));
    },
    [coords.length]
  );

  const clearHover = useCallback(() => setHoverIndex(null), []);
  const hovered = hoverIndex === null ? null : coords[Math.min(hoverIndex, coords.length - 1)];
  const tooltipLeft = hovered
    ? `${Math.min(87, Math.max(13, (hovered.x / VB_W) * 100))}%`
    : '0%';

  return (
    <section className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
      {/* Top bar: contract + headline probability + delta | timeframe switcher */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-[var(--border-subtle)] px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--text-muted)]">
              {label || 'Contract'}
            </span>
            {settled && (
              <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Settled
              </span>
            )}
          </div>

          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="text-2xl font-semibold leading-none tracking-tight text-[var(--text-primary)] tabular-nums">
              {headlinePct}% chance
            </span>
            <span
              className={`inline-flex items-center gap-0.5 text-[13px] font-semibold leading-none tabular-nums ${deltaClass}`}
            >
              <DeltaIcon size={14} strokeWidth={2.5} aria-hidden="true" />
              {deltaText}
            </span>
          </div>

          <p className="mt-2 line-clamp-1 min-h-[16px] text-[12px] leading-4 text-[var(--text-muted)]">
            {subtitle || '\u00A0'}
          </p>
        </div>

        <div
          role="group"
          aria-label="Chart timeframe"
          className="flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
        >
          {TIMEFRAMES.map((tf) => {
            const active = tf.key === timeframe;
            return (
              <button
                key={tf.key}
                type="button"
                onClick={() => {
                  setTimeframe(tf.key);
                  setHoverIndex(null);
                }}
                aria-pressed={active}
                className={`h-7 rounded-md border px-2 text-[11px] font-semibold leading-none tabular-nums transition-colors ${
                  active
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tf.key}
              </button>
            );
          })}
        </div>
      </div>

      {/* Plot area — fixed 200px height, responsive SVG + crisp HTML overlays */}
      <div
        ref={wrapRef}
        className="relative h-[200px] w-full cursor-crosshair touch-pan-y select-none"
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={clearHover}
        onPointerCancel={clearHover}
      >
        <svg
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          preserveAspectRatio="none"
          className="h-[200px] w-full"
          role="img"
          aria-label={`${label || 'Contract'} price history, ${headlinePct}% chance, ${deltaText}`}
        >
          <defs>
            <linearGradient
              id={gradientId}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={PAD_T}
              x2="0"
              y2={baselineY}
            >
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.10" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Horizontal dashed gridlines at 0 / 25 / 50 / 75 / 100 */}
          {Y_TICKS.map((tick) => {
            const y = priceToY(tick);
            return (
              <line
                key={tick}
                x1={PAD_L}
                x2={PAD_L + PLOT_W}
                y1={y}
                y2={y}
                stroke="var(--border-subtle)"
                strokeWidth="1"
                strokeDasharray="3 4"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}

          {/* Subtle vertical fill under the line */}
          <path d={areaPath} fill={`url(#${gradientId})`} />

          {/* Price line */}
          <path
            d={linePath}
            fill="none"
            stroke={lineColor}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />

          {/* Crosshair */}
          {hovered && (
            <line
              x1={hovered.x}
              x2={hovered.x}
              y1={PAD_T}
              y2={baselineY}
              stroke="var(--text-muted)"
              strokeWidth="1"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
              opacity="0.75"
            />
          )}
        </svg>

        {/* Right-side Y-axis labels */}
        <div className="pointer-events-none absolute inset-y-0 right-0 w-[52px]" aria-hidden="true">
          {Y_TICKS.map((tick) => (
            <span
              key={tick}
              className="absolute right-2 -translate-y-1/2 text-[10px] font-medium leading-none text-[var(--text-muted)] tabular-nums"
              style={{ top: pctY(priceToY(tick)) }}
            >
              {Math.round(tick * 100)}%
            </span>
          ))}
        </div>

        {/* End-point live dot */}
        <span
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-20"
          style={{ left: pctX(last.x), top: pctY(last.y), backgroundColor: lineColor }}
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--bg-card)]"
          style={{ left: pctX(last.x), top: pctY(last.y), backgroundColor: lineColor }}
          aria-hidden="true"
        />

        {/* Hovered point dot */}
        {hovered && (
          <span
            className="pointer-events-none absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--bg-card)]"
            style={{ left: pctX(hovered.x), top: pctY(hovered.y), backgroundColor: lineColor }}
            aria-hidden="true"
          />
        )}

        {/* Hover tooltip: exact cents + timestamp */}
        {hovered && (
          <div
            className="pointer-events-none absolute top-1.5 z-10 -translate-x-1/2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5"
            style={{ left: tooltipLeft }}
            role="status"
          >
            <p className="text-[13px] font-semibold leading-none text-[var(--text-primary)] tabular-nums">
              {(hovered.price * 100).toFixed(1)}¢
            </p>
            <p className="mt-1 whitespace-nowrap text-[10.5px] leading-none text-[var(--text-muted)] tabular-nums">
              {formatStamp(hovered)}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
