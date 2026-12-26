/**
 * Legacy background shim.
 *
 * The old scattered cartoon-icon backdrop has been retired in favour of the
 * theme-aware AppShell canvas. This stays as a silent, zero-decoration wrapper
 * so any remaining legacy import renders cleanly.
 */
export default function BingoBackground() {
    return (
        <div
            aria-hidden="true"
            className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]"
        />
    );
}
