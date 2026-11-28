import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Stops the page behind a pop-up from scrolling (and restores it, keeping the scroll position). */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const y = window.scrollY;
    const b = document.body.style;
    const prev = { position: b.position, top: b.top, width: b.width, overflow: b.overflow };
    b.position = 'fixed'; b.top = `-${y}px`; b.width = '100%'; b.overflow = 'hidden';
    return () => {
      Object.assign(b, prev);
      window.scrollTo(0, y);
    };
  }, [active]);
}

/** Bottom sheet on phones, centred panel on wider screens. Rendered at the top of the page (a portal),
 *  so it always sits above the header and the floating nav bar. */
export function Sheet({ open, onClose, title, children, bare = false }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; bare?: boolean }) {
  useScrollLock(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <button className="absolute inset-0 bg-black/55 backdrop-blur-[2px] anim-fade" aria-label="Close" onClick={onClose} />
      <div className={`sheet-scroll anim-up relative w-full sm:max-w-md max-h-[92dvh] sm:max-h-[88dvh] overflow-y-auto overflow-x-hidden bg-surface text-ink rounded-t-3xl sm:rounded-3xl shadow-2xl ${bare ? '' : 'p-4'} pb-[calc(1.25rem+env(safe-area-inset-bottom))]`}>
        <div className="sticky top-0 z-10 flex justify-center pt-2 -mb-3.5 pointer-events-none sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-white/40 mix-blend-difference" />
        </div>
        {!bare && (
          <div className="flex items-start justify-between gap-3 mb-3 mt-2">
            <div className="text-lg font-bold">{title}</div>
            <button className="btn btn-ghost !px-2.5 !py-1" onClick={onClose} aria-label="Close">✕</button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
