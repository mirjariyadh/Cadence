import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (nextPage: number) => void;
  itemLabel?: string;
  className?: string;
}

export function PaginationBar({
  page,
  pageSize,
  totalItems,
  onPageChange,
  itemLabel = 'items',
  className = '',
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;

  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(totalItems, safePage * pageSize);

  return (
    <div
      className={`px-5 py-3 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-slate-500 dark:text-[#94A3B8] no-print ${className}`}
    >
      <span className="font-mono tabular-nums">
        Showing {startIndex}–{endIndex} of {totalItems} {itemLabel}
      </span>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="h-8 px-2.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-slate-700 dark:text-[#CBD5E1] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
          <span>Prev</span>
        </button>
        <span className="px-2 font-mono tabular-nums text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="h-8 px-2.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-slate-700 dark:text-[#CBD5E1] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>
    </div>
  );
}
