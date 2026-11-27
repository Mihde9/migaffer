import { useEffect, type ReactNode } from 'react';

/** Bottom sheet on phones, centred panel on wider screens. */
export function Sheet({ open, onClose, title, children, bare = false }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; bare?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <button className="absolute inset-0 bg-black/50" aria-label="Close" onClick={onClose} />
      <div className={`relative w-full sm:max-w-md max-h-[90vh] overflow-y-auto overflow-x-hidden overscroll-contain bg-surface text-ink rounded-t-3xl sm:rounded-3xl shadow-2xl ${bare ? '' : 'p-4'} pb-[calc(1rem+env(safe-area-inset-bottom))]`}>
        {!bare && <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line sm:hidden" />}
        {!bare && (
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="text-lg font-bold">{title}</div>
            <button className="btn btn-ghost !px-2.5 !py-1" onClick={onClose} aria-label="Close">✕</button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
