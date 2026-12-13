import { ExternalLink, FolderKanban, Mail, User } from 'lucide-react';
import {
  coerceStructuredSummary,
  type StructuredInboxSummary,
} from '../lib/geminiEmailService';

interface StructuredSummaryCardProps {
  sender: string;
  senderEmail?: string;
  matchedClientName?: string;
  matchedProjectName?: string;
  summaryText: string;
  structuredSummary?: StructuredInboxSummary;
  modelUsed?: string;
  onReadyReply: () => void;
  onDismiss: () => void;
  onOpenThread?: () => void;
  openThreadLabel?: string;
}

export function StructuredSummaryCard({
  sender,
  senderEmail,
  matchedClientName,
  matchedProjectName,
  summaryText,
  structuredSummary,
  modelUsed,
  onReadyReply,
  onDismiss,
  onOpenThread,
  openThreadLabel = 'Open Thread',
}: StructuredSummaryCardProps) {
  const data = coerceStructuredSummary(summaryText, structuredSummary, sender);
  const displayFrom = data.from || sender || 'Client';

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#141926] shadow-xs overflow-hidden">
      {/* Header Line: From: [Sender Name] + matched Project badge */}
      <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.07] bg-slate-50/80 dark:bg-[#171C2B] space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[14px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              <span className="font-medium text-slate-500 dark:text-slate-400">From: </span>
              {displayFrom}
            </span>

            {matchedProjectName && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/12 text-blue-700 dark:text-blue-300 border border-blue-500/25 text-[12px] font-semibold">
                <FolderKanban className="w-3.5 h-3.5 shrink-0" />
                <span>{matchedProjectName}</span>
              </span>
            )}

            {matchedClientName &&
              matchedClientName.toLowerCase() !== displayFrom.toLowerCase() && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/75 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 text-[12px] font-medium">
                  <User className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>{matchedClientName}</span>
                </span>
              )}
          </div>

          {modelUsed && (
            <span className="text-[11px] font-mono text-slate-400 shrink-0">{modelUsed}</span>
          )}
        </div>

        {senderEmail && (
          <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">{senderEmail}</p>
        )}
      </div>

      {/* Structured Sections: Key Points + Action Needed */}
      <div className="p-4 space-y-4 bilingual-insights-copy">
        {/* 📌 মূল বিষয় (Key Points) */}
        <section className="space-y-2">
          <h4 className="bilingual-insights-heading text-[14px] font-bold text-slate-900 dark:text-slate-100 leading-snug">
            📌 মূল বিষয় (Key Points)
          </h4>
          <ul className="space-y-2 pl-4 list-disc marker:text-blue-500 dark:marker:text-blue-400 text-slate-800 dark:text-slate-200">
            {data.keyPoints.map((point, idx) => (
              <li key={idx} className="pl-0.5">
                {point}
              </li>
            ))}
          </ul>
        </section>

        {/* ⚡ করণীয় (Action Needed) */}
        <section className="rounded-lg border border-amber-500/25 bg-amber-50/75 dark:bg-amber-500/[0.08] px-3.5 py-3 space-y-2">
          <h4 className="bilingual-insights-heading text-[14px] font-bold text-amber-900 dark:text-amber-200 leading-snug">
            ⚡ করণীয় (Action Needed)
          </h4>
          <ul className="space-y-2 pl-4 list-disc marker:text-amber-600 dark:marker:text-amber-400 text-slate-900 dark:text-slate-100">
            {data.actionNeeded.map((action, idx) => (
              <li key={idx} className="pl-0.5">
                {action}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Card Footer Actions: Ready Reply + Dismiss (+ optional Open Thread) */}
      <div className="px-4 py-3 border-t border-slate-200/75 dark:border-white/[0.07] bg-slate-50/60 dark:bg-[#111520] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onReadyReply}
            className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg text-[13px] font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>Ready Reply</span>
          </button>

          {onOpenThread && (
            <button
              type="button"
              onClick={onOpenThread}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#171C2A] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-white/[0.12] transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>{openThreadLabel}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="h-9 px-3 rounded-lg text-[13px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
