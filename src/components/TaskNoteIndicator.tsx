import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText } from 'lucide-react';

interface TaskNoteIndicatorProps {
  note: string;
  compact?: boolean;
}

interface PopoverCoords {
  left: number;
  top: number;
  placement: 'bottom' | 'top';
  maxHeight: number;
}

export function TaskNoteIndicator({ note, compact = false }: TaskNoteIndicatorProps) {
  const trimmed = note.trim();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const computePosition = useCallback((clientX?: number, clientY?: number) => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popoverWidth = 280;
    const estimatedHeight = 140;
    const margin = 12;
    const offsetX = 12;
    const offsetY = 12;

    const anchorX = typeof clientX === 'number' ? clientX : rect.right;
    const anchorY = typeof clientY === 'number' ? clientY : rect.top;

    // Default top-right relative to cursor
    let left = anchorX + offsetX;
    if (left + popoverWidth > window.innerWidth - margin) {
      left = Math.max(margin, anchorX - popoverWidth - offsetX);
    }
    if (left < margin) left = margin;

    const spaceAbove = anchorY - offsetY - margin;
    const spaceBelow = window.innerHeight - (anchorY + offsetY + 6) - margin;
    const showAbove = spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow;
    const top = showAbove ? anchorY - offsetY : anchorY + offsetY + 6;
    const maxHeight = Math.max(96, Math.min(260, showAbove ? spaceAbove : spaceBelow));

    setCoords({
      left,
      top,
      placement: showAbove ? 'top' : 'bottom',
      maxHeight,
    });
  }, []);

  const handleClose = useCallback(() => {
    setCoords(null);
  }, []);

  useEffect(() => {
    if (!coords) return;
    const onScrollOrResize = () => setCoords(null);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [coords]);

  if (!trimmed) return null;

  return (
    <>
      <span
        ref={triggerRef}
        tabIndex={0}
        aria-label="Has note — hover to preview"
        onMouseEnter={(e) => computePosition(e.clientX, e.clientY)}
        onMouseMove={(e) => computePosition(e.clientX, e.clientY)}
        onMouseLeave={handleClose}
        onFocus={() => computePosition()}
        onBlur={handleClose}
        onClick={(e) => {
          e.stopPropagation();
        }}
        className={`inline-flex items-center justify-center rounded-[5px] shrink-0 cursor-default transition-transform hover:scale-110 bg-amber-400/20 dark:bg-amber-400/20 text-amber-600 dark:text-amber-300 ring-1 ring-amber-500/40 dark:ring-amber-400/45 shadow-xs ${
          compact ? 'w-[17px] h-[17px]' : 'w-[19px] h-[19px]'
        }`}
      >
        <FileText className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} aria-hidden="true" />
      </span>

      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              maxHeight: `${coords.maxHeight}px`,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : 'none',
            }}
            className="pointer-events-none fixed z-[9999] w-[280px] flex flex-col rounded-xl border border-amber-400/45 dark:border-amber-300/30 bg-white/92 dark:bg-[#2B1B1F]/92 backdrop-blur-xl shadow-[0_14px_34px_rgba(45,18,25,0.22)] overflow-hidden"
          >
            <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-amber-500/20 dark:border-amber-300/15 bg-amber-50/75 dark:bg-amber-400/10 shrink-0">
              <FileText className="w-3 h-3 text-amber-600 dark:text-amber-300 shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-medium tracking-wide uppercase text-amber-700 dark:text-amber-200">
                Note
              </span>
            </div>
            <div className="px-3 py-2 text-[12.5px] leading-[1.45] text-[#2B1B1E] dark:text-[#F6ECE9] whitespace-pre-wrap break-words min-h-0 overflow-hidden">
              {trimmed}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
