import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

/**
 * Minimal clean page-header shim for legacy pages that still import
 * `components/navigation/Header`. It keeps the `title`, `showBack` and
 * `backPath` props working inside the AppShell without the old gradient hero.
 */
export default function Header({ title, showBack = false, backPath, children, className = '' }) {
    const navigate = useNavigate();

    const handleBack = () => {
        if (backPath) navigate(backPath);
        else navigate(-1);
    };

    return (
        <div className={`mb-5 flex items-center justify-between gap-3 ${className}`}>
            <div className="flex min-w-0 items-center gap-2.5">
                {showBack && (
                    <button
                        type="button"
                        onClick={handleBack}
                        aria-label="Go back"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                    >
                        <ArrowLeft size={17} strokeWidth={2.25} aria-hidden="true" />
                    </button>
                )}
                {title && (
                    <h1 className="truncate text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl">
                        {title}
                    </h1>
                )}
            </div>
            {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
        </div>
    );
}
