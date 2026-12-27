import { useMemo, useState } from 'react';
import { CheckCircle2, Info, Loader2, Lock, XCircle } from 'lucide-react';
import { bingosAPI } from '../../api/client';
import { normalizeBingo } from '../../context/BingoContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { evaluateBoardState, formatCoins } from '../../utils/lmsr';

/**
 * Resolution Console.
 *
 * Props:
 *   bingo      — normalized bingo
 *   onResolved — (apiResponse) => void, called with the resolveSquare / resolve payload
 *
 * The market creator can resolve at any time. Any other signed-in user can flip
 * on "Enable Host / Demo Resolution Mode" to test live resolution on seeded or
 * community markets (the backend allows it; this is the explicit UI affordance).
 */

const RESOLVED_STATUSES = ['resolved', 'ended', 'finalized'];

function getSquareState(square) {
  const out = square?.resolvedOutcome ?? square?.resolved_outcome;
  if (out === 1 || out === true || square?.status === 'yes') return 'hit';
  if (out === 0 || out === false || square?.status === 'no') return 'miss';
  return 'open';
}

export default function ResolveConsole({ bingo, onResolved }) {
  const { user } = useAuth();
  const { toast } = useToast();

  const [hostMode, setHostMode] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [finalizing, setFinalizing] = useState(false);
  const [confirmFinalize, setConfirmFinalize] = useState(false);

  const n = Math.max(2, Math.floor(Number(bingo?.gridSize) || 3));
  const total = n * n;

  const squares = useMemo(() => {
    const list = Array.isArray(bingo?.squares) ? [...bingo.squares] : [];
    return list.sort((a, b) => (Number(a?.position) || 0) - (Number(b?.position) || 0));
  }, [bingo?.squares]);

  const board = useMemo(() => evaluateBoardState(squares, n), [squares, n]);

  const isFinalized = RESOLVED_STATUSES.includes(String(bingo?.status || '').toLowerCase());
  const isCreator = Boolean(
    user?.id && bingo?.creatorId && String(user.id) === String(bingo.creatorId)
  );
  const canResolve = !isFinalized && Boolean(user?.id) && (isCreator || hostMode);
  const busy = Boolean(busyKey) || finalizing;

  const openSquares = useMemo(
    () => squares.filter((square) => getSquareState(square) === 'open'),
    [squares]
  );

  const unsettledDerived = useMemo(
    () =>
      (Array.isArray(bingo?.derivedMarkets) ? bingo.derivedMarkets : []).filter((market) => {
        const out = market?.resolvedOutcome ?? market?.resolved_outcome;
        if (out === 0 || out === 1 || out === false || out === true) return false;
        return !['resolved', 'settled', 'closed'].includes(String(market?.status || '').toLowerCase());
      }).length,
    [bingo?.derivedMarkets]
  );

  const hitCount = board.hitCount || 0;
  const completedLines = board.completedLineCount || 0;
  const fullBoardStatus = board.isFullBoard ? 'Hit' : board.isFullBoardDead ? 'Dead' : 'Alive';

  const resolveOne = async (square, outcome) => {
    if (!canResolve || busy || !square?.id) return;
    const key = `${square.id}:${outcome}`;
    setBusyKey(key);
    try {
      const res = await bingosAPI.resolveSquare(bingo.id, square.id, {
        userId: user?.id,
        outcome,
      });
      if (typeof onResolved === 'function') onResolved(res);

      const newly = Array.isArray(res?.newlyResolvedMarkets) ? res.newlyResolvedMarkets : [];
      const payout = Number(res?.payoutsDistributed) || 0;
      const position = (Number.isInteger(square.position) ? square.position : 0) + 1;
      const squareLabel = `#${position} ${outcome === 1 ? 'HIT' : 'MISS'}`;

      if (newly.length > 0) {
        const lines = newly
          .map((market) => {
            const value = market?.resolvedOutcome ?? market?.outcome;
            const verdict = value === 1 || value === true ? 'HIT' : 'MISS';
            return `${market?.label || market?.code || 'Contract'} ${verdict}`;
          })
          .join(' · ');
        toast.milestone(
          `${squareLabel} — ${lines} · ${formatCoins(payout)} coins paid out`,
          'Lines settled'
        );
      } else {
        toast.success(
          `${squareLabel} — no new lines completed · ${formatCoins(payout)} coins paid out`,
          'Square resolved'
        );
      }
    } catch (err) {
      toast.error(
        err?.message === 'OFFLINE'
          ? 'Network unavailable — the square was not resolved.'
          : err?.message || 'Could not resolve this square.',
        'Resolution failed'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const finalizeMarket = async () => {
    if (!canResolve || finalizing) return;
    setFinalizing(true);
    try {
      // Keep resolved HITs as YES, mark every open (or already missed) square as MISS
      const outcomeResults = squares.map((square) => ({
        squareId: square.id,
        outcome: getSquareState(square) === 'hit' ? 1 : 0,
      }));
      const res = await bingosAPI.resolve(bingo.id, { outcomeResults });
      if (typeof onResolved === 'function') onResolved(res);

      const payout = Number(res?.payoutsDistributed) || 0;
      const finalBingo = res?.bingo ? normalizeBingo(res.bingo) : null;
      const finalBoard =
        finalBingo?.boardState ||
        (finalBingo ? evaluateBoardState(finalBingo.squares, finalBingo.gridSize || n) : board);
      const linesHit = finalBoard?.completedLineCount || 0;

      toast.milestone(
        `Market finalized — ${linesHit} completed line${linesHit === 1 ? '' : 's'} · ${formatCoins(payout)} coins paid out`,
        'Market finalized'
      );
      setConfirmFinalize(false);
    } catch (err) {
      toast.error(
        err?.message === 'OFFLINE'
          ? 'Network unavailable — the market was not finalized.'
          : err?.message || 'Could not finalize this market.',
        'Finalization failed'
      );
    } finally {
      setFinalizing(false);
    }
  };

  return (
    <div className="p-4 sm:p-5">
      {/* Header + live board status */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
              Resolution Console
            </h3>
            {isCreator && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-500">
                Creator
              </span>
            )}
          </div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">
              {hitCount}/{total} Hit
            </span>
            <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">
              {completedLines} {completedLines === 1 ? 'Line' : 'Lines'} Completed
            </span>
            <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-[var(--text-primary)]">
              Full Board {fullBoardStatus}
            </span>
          </p>
        </div>

        {!isFinalized && !isCreator && (
          <button
            type="button"
            role="switch"
            aria-checked={hostMode}
            onClick={() => setHostMode((value) => !value)}
            className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-[11.5px] font-semibold transition-colors ${
              hostMode
                ? 'border-amber-500/60 bg-amber-500/10 text-amber-500'
                : 'border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span
              className={`relative h-4 w-7 rounded-full transition-colors ${
                hostMode ? 'bg-amber-500' : 'bg-[var(--border-strong)]'
              }`}
              aria-hidden="true"
            >
              <span
                className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${
                  hostMode ? 'left-3.5' : 'left-0.5'
                }`}
              />
            </span>
            Enable Host / Demo Resolution Mode
          </button>
        )}
      </div>

      {/* Access / state notice */}
      {isFinalized ? (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/[0.06] px-3 py-2.5 text-[12.5px] font-medium text-emerald-500">
          <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
          Market finalized — every square and derived contract has been settled.
        </div>
      ) : !user?.id ? (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-[12.5px] text-[var(--text-secondary)]">
          <Lock size={14} className="shrink-0" aria-hidden="true" />
          Sign in to resolve squares and finalize this market.
        </div>
      ) : !canResolve ? (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Only the market creator can resolve squares. Turn on{' '}
            <span className="font-semibold text-[var(--text-primary)]">
              Host / Demo Resolution Mode
            </span>{' '}
            to test live resolution on this market.
          </span>
        </div>
      ) : !isCreator && hostMode ? (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/[0.06] px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-500">
          <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Demo resolution is on — any signed-in user can settle squares on this market. Results are
            written to the live board and settle real positions.
          </span>
        </div>
      ) : null}

      {/* Square resolver grid */}
      {squares.length === 0 ? (
        <p className="mt-6 text-[12.5px] text-[var(--text-muted)]">
          No squares found for this market.
        </p>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {squares.map((square, index) => {
            const state = getSquareState(square);
            const position = Number.isInteger(square.position) ? square.position : index;
            const hitBusy = busyKey === `${square.id}:1`;
            const missBusy = busyKey === `${square.id}:0`;
            return (
              <div
                key={square.id || `square-${position}`}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${
                  state === 'hit'
                    ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
                    : state === 'miss'
                      ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-card)]'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase leading-none tracking-wide text-[var(--text-muted)] tabular-nums">
                    #{position + 1}
                  </p>
                  <p
                    className={`mt-1 line-clamp-2 text-[12px] font-medium leading-tight ${
                      state === 'miss'
                        ? 'text-[var(--text-muted)] line-through decoration-rose-400/70'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {square.description}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {state !== 'open' ? (
                    <span
                      className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-bold uppercase tracking-wide ${
                        state === 'hit'
                          ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-500'
                          : 'border-rose-500/35 bg-rose-500/[0.07] text-rose-500'
                      }`}
                    >
                      {state === 'hit' ? (
                        <CheckCircle2 size={12} aria-hidden="true" />
                      ) : (
                        <XCircle size={12} aria-hidden="true" />
                      )}
                      {state === 'hit' ? 'HIT' : 'MISS'}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => resolveOne(square, 1)}
                        disabled={!canResolve || busy}
                        aria-label={`Mark square ${position + 1} as HIT`}
                        className="inline-flex h-8 min-w-[52px] items-center justify-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-500/10 px-2.5 text-[11.5px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {hitBusy ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          'HIT'
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveOne(square, 0)}
                        disabled={!canResolve || busy}
                        aria-label={`Mark square ${position + 1} as MISS`}
                        className="inline-flex h-8 min-w-[52px] items-center justify-center gap-1 rounded-md border border-rose-500/50 bg-rose-500/10 px-2.5 text-[11.5px] font-semibold text-rose-500 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {missBusy ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          'MISS'
                        )}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Footer: status + finalize */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
        <p className="text-[12px] text-[var(--text-secondary)] tabular-nums">
          {isFinalized
            ? `All ${total} squares settled`
            : `${openSquares.length} open square${openSquares.length === 1 ? '' : 's'} · ${unsettledDerived} derived contract${unsettledDerived === 1 ? '' : 's'} unsettled`}
        </p>

        {!isFinalized &&
          (confirmFinalize ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={finalizeMarket}
                disabled={!canResolve || finalizing}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E64848] px-3 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {finalizing && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {finalizing
                  ? 'Finalizing…'
                  : `Confirm — Mark ${openSquares.length} Open MISS`}
              </button>
              <button
                type="button"
                onClick={() => setConfirmFinalize(false)}
                disabled={finalizing}
                className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-[12.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-45"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmFinalize(true)}
              disabled={!canResolve || finalizing}
              className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--text-muted)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Finalize Entire Market
            </button>
          ))}
      </div>
    </div>
  );
}
