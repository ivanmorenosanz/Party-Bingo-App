/**
 * Legacy BottomNav shim.
 *
 * Navigation now lives inside `components/layout/AppShell` (desktop left rail
 * + mobile bottom bar), so legacy pages that still render `<BottomNav />`
 * intentionally render nothing to avoid duplicate navigation bars.
 */
export default function BottomNav() {
    return null;
}
