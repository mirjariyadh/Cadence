import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Laptop,
  Trash2,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { ENERGY_DATA_UPDATED_EVENT, formatKwh } from '../lib/energyService';
import { formatBdt } from '../lib/financeService';
import { formatDecimalHours } from '../lib/formatters';
import {
  compileTodayWrapUpDigest,
  DAILY_WRAPUPS_UPDATED_EVENT,
  deleteDailyWrapUp,
  getStoredDailyWrapUps,
  upsertDailyWrapUp,
} from '../lib/productivityUtils';
import type { DailyWrapUpEntry } from '../types/models';

interface DailyWrapUpModalProps {
  open: boolean;
  onClose: () => void;
}

function formatReadableDate(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function DailyWrapUpModal({ open, onClose }: DailyWrapUpModalProps) {
  const { projects, tasks, timeEntries, activeTimer, elapsedSeconds, settings } = useWorkspace();

  const [tab, setTab] = useState<'today' | 'journal'>('today');
  const [journalEntries, setJournalEntries] = useState<DailyWrapUpEntry[]>(() =>
    getStoredDailyWrapUps()
  );
  const [energyTick, setEnergyTick] = useState(0);
  const [note, setNote] = useState('');
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);

  // Refresh stored journal entries & energy data when modal opens or storage/backup sync updates
  useEffect(() => {
    const syncEntries = () => setJournalEntries(getStoredDailyWrapUps());
    const syncEnergy = () => setEnergyTick((n) => n + 1);
    if (open) {
      syncEntries();
      syncEnergy();
      setSavedFeedback(false);
      setCopiedFeedback(false);
    }
    window.addEventListener(DAILY_WRAPUPS_UPDATED_EVENT, syncEntries);
    window.addEventListener(ENERGY_DATA_UPDATED_EVENT, syncEnergy);
    window.addEventListener('storage', syncEntries);
    window.addEventListener('storage', syncEnergy);
    return () => {
      window.removeEventListener(DAILY_WRAPUPS_UPDATED_EVENT, syncEntries);
      window.removeEventListener(ENERGY_DATA_UPDATED_EVENT, syncEnergy);
      window.removeEventListener('storage', syncEntries);
      window.removeEventListener('storage', syncEnergy);
    };
  }, [open]);

  // Compile today's live digest (including combined Desktop + Laptop energy)
  const todayDigest = useMemo(
    () =>
      compileTodayWrapUpDigest({
        projects,
        tasks,
        timeEntries,
        activeTimer,
        elapsedSeconds,
        electricityRateBdtPerKwh: settings.electricityRateBdtPerKwh,
        note,
      }),
    [
      projects,
      tasks,
      timeEntries,
      activeTimer,
      elapsedSeconds,
      settings.electricityRateBdtPerKwh,
      note,
      energyTick,
    ]
  );

  // Pre-fill note from today's previously saved journal entry when opening
  useEffect(() => {
    if (!open) return;
    const existingToday = getStoredDailyWrapUps().find(
      (item) => item.dateKey === todayDigest.dateKey
    );
    setNote(existingToday?.note || '');
  }, [open, todayDigest.dateKey]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!savedFeedback) return;
    const id = window.setTimeout(() => setSavedFeedback(false), 2400);
    return () => window.clearTimeout(id);
  }, [savedFeedback]);

  useEffect(() => {
    if (!copiedFeedback) return;
    const id = window.setTimeout(() => setCopiedFeedback(false), 2000);
    return () => window.clearTimeout(id);
  }, [copiedFeedback]);

  if (!open) return null;

  const existingTodayEntry = journalEntries.find((e) => e.dateKey === todayDigest.dateKey);

  const handleSaveToJournal = () => {
    const updated = upsertDailyWrapUp({
      ...todayDigest,
      savedAt: existingTodayEntry?.savedAt || todayDigest.savedAt,
    });
    setJournalEntries(updated);
    setSavedFeedback(true);
  };

  const handleCopyDigest = async (entry: DailyWrapUpEntry) => {
    const text = [
      `Daily Wrap-Up — ${entry.dateKey}`,
      ...entry.summaryLines.map((line) => `• ${line}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFeedback(true);
    } catch {
      // Ignore clipboard errors in restricted frames
    }
  };

  const handleDeleteEntry = (dateKey: string) => {
    const updated = deleteDailyWrapUp(dateKey);
    setJournalEntries(updated);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-[2px] no-print"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-wrapup-modal-title"
        className="w-full max-w-3xl max-h-[86vh] flex flex-col bg-white dark:bg-[#11141C] border border-slate-200 dark:border-white/[0.09] rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200/80 dark:border-white/[0.07] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="daily-wrapup-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9] truncate"
              >
                Daily Wrap-Up
              </h2>
              <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                {formatReadableDate(todayDigest.dateKey)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200/70 dark:border-slate-700"
              role="tablist"
              aria-label="Daily wrap-up view"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'today'}
                onClick={() => setTab('today')}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  tab === 'today'
                    ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-[#F1F5F9]'
                    : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'journal'}
                onClick={() => setTab('journal')}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  tab === 'journal'
                    ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-[#F1F5F9]'
                    : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                }`}
              >
                Journal{journalEntries.length > 0 ? ` (${journalEntries.length})` : ''}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Daily Wrap-Up"
              className="p-2 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
          {tab === 'today' ? (
            <>
              {/* Clean 4–5 Line Summary Card */}
              <div className="p-5 rounded-xl bg-slate-50/80 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-white/[0.07]">
                  <span className="text-[12.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#94A3B8] tabular-nums">
                    End-of-Day Digest · {todayDigest.dateKey}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyDigest(todayDigest)}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] rounded-lg transition-colors"
                  >
                    {copiedFeedback ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <ul className="space-y-2.5 text-sm leading-[1.55] text-slate-700 dark:text-[#CBD5E1]">
                  {todayDigest.summaryLines.map((line, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Compact Structured Breakdown (Hours · To-Dos · BDT Finance · Energy) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07]">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                    <Clock className="w-3.5 h-3.5 text-blue-500" />
                    <span>Active Hours</span>
                  </div>
                  <p className="mt-1.5 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-[#F1F5F9]">
                    {formatDecimalHours(todayDigest.totalActiveSeconds, 2)}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate tabular-nums">
                    {todayDigest.projectBreakdown.length > 0
                      ? `${todayDigest.projectBreakdown.length} project${todayDigest.projectBreakdown.length === 1 ? '' : 's'}`
                      : 'No time logged today'}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07]">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Completed</span>
                  </div>
                  <p className="mt-1.5 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-[#F1F5F9]">
                    {todayDigest.completedTasks.length}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                    {todayDigest.completedTasks.length === 1 ? 'To-Do done today' : 'To-Dos done today'}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07]">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                    <Wallet className="w-3.5 h-3.5 text-slate-400" />
                    <span>BDT Finance</span>
                  </div>
                  <div className="mt-1.5 space-y-0.5 font-mono tabular-nums text-sm font-medium">
                    <p className="text-rose-600 dark:text-rose-400">
                      -{formatBdt(todayDigest.bdtDebitTotal)}
                    </p>
                    <p className="text-emerald-600 dark:text-emerald-400">
                      +{formatBdt(todayDigest.bdtCreditTotal)}
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.07]">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                    <Zap className="w-3.5 h-3.5 text-amber-500" />
                    <span>Energy Used</span>
                  </div>
                  <p className="mt-1.5 font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-[#F1F5F9]">
                    {formatKwh(todayDigest.energyKwh || 0)}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate tabular-nums">
                    {todayDigest.energyKwh && todayDigest.energyKwh > 0
                      ? `~${formatBdt(todayDigest.energyCostBdt || 0)} · ${todayDigest.energyByDevice?.length || 1} device${(todayDigest.energyByDevice?.length || 1) === 1 ? '' : 's'}`
                      : 'Tracking in desktop app'}
                  </p>
                </div>
              </div>

              {/* Project Breakdown Details (when present) */}
              {todayDigest.projectBreakdown.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[12.5px] font-medium uppercase tracking-wide text-slate-500 dark:text-[#94A3B8]">
                    Hours by Project
                  </p>
                  <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06] rounded-xl border border-slate-200/70 dark:border-white/[0.07] overflow-hidden">
                    {todayDigest.projectBreakdown.map((item) => (
                      <div
                        key={item.projectId}
                        className="px-4 py-3 flex items-center justify-between gap-2 text-sm bg-white dark:bg-[#0D1016]"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="text-slate-900 dark:text-[#F1F5F9] truncate">
                            {item.projectName}
                          </span>
                        </span>
                        <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-[#CBD5E1] shrink-0">
                          {formatDecimalHours(item.seconds, 2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Combined Multi-Device Energy Breakdown (Desktop PC + Laptop) */}
              {todayDigest.energyByDevice && todayDigest.energyByDevice.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[12.5px] font-medium uppercase tracking-wide text-slate-500 dark:text-[#94A3B8]">
                    Workstation Energy by Device
                  </p>
                  <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06] rounded-xl border border-slate-200/70 dark:border-white/[0.07] overflow-hidden">
                    {todayDigest.energyByDevice.map((dev) => (
                      <div
                        key={dev.deviceId}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm bg-white dark:bg-[#0D1016]"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {dev.deviceType === 'laptop' ? (
                            <Laptop className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          ) : (
                            <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          )}
                          <span className="font-mono text-[13px] text-slate-900 dark:text-[#F1F5F9] truncate">
                            {dev.deviceId}
                          </span>
                          <span className="text-[12px] text-slate-500 dark:text-[#94A3B8] whitespace-nowrap shrink-0">
                            {dev.lastSourceLabel}
                            {dev.avgWatts > 0 ? ` · avg ${dev.avgWatts.toFixed(0)}W` : ''}
                          </span>
                        </span>
                        <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-[#CBD5E1] shrink-0">
                          {formatKwh(dev.kwh)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Optional 1-line note */}
              <div>
                <label
                  htmlFor="daily-wrapup-note"
                  className="block text-sm font-medium text-slate-700 dark:text-[#CBD5E1] mb-2"
                >
                  Optional Note (included when saving to Journal)
                </label>
                <input
                  id="daily-wrapup-note"
                  type="text"
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Quick highlight, blocker, or tomorrow's top priority..."
                  className="w-full h-10 px-3.5 text-sm bg-slate-50/70 dark:bg-[#0B0D12] text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          ) : journalEntries.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-slate-800 dark:text-[#F1F5F9]">
                No saved daily summaries yet
              </p>
              <p className="text-sm text-slate-500 dark:text-[#94A3B8]">
                Click &ldquo;Save to Journal&rdquo; on Today&apos;s Wrap-Up to archive your day.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {journalEntries.map((entry) => (
                <article
                  key={entry.dateKey}
                  className="p-5 rounded-xl bg-slate-50/70 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/[0.08] space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
                        {entry.dateKey}
                      </span>
                      <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                        {formatReadableDate(entry.dateKey)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyDigest(entry)}
                        title="Copy summary"
                        aria-label={`Copy wrap-up for ${entry.dateKey}`}
                        className="p-1.5 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEntry(entry.dateKey)}
                        title="Remove from journal"
                        aria-label={`Delete wrap-up for ${entry.dateKey}`}
                        className="p-1.5 text-slate-500 dark:text-[#94A3B8] hover:text-red-600 dark:hover:text-red-400 border border-slate-300 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <ul className="space-y-2 text-sm leading-[1.55] text-slate-700 dark:text-[#CBD5E1]">
                    {entry.summaryLines.map((line, i) => (
                      <li key={i} className="flex items-start gap-2.5">
                        <span className="mt-2.5 w-1.5 h-1.5 rounded-full bg-blue-500/80 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200/80 dark:border-white/[0.07] bg-slate-50/50 dark:bg-[#0D1017] flex items-center justify-between gap-3 shrink-0">
          <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
            {tab === 'today'
              ? existingTodayEntry
                ? `Saved for ${todayDigest.dateKey} · synced with backup file`
                : 'Saved digests sync automatically with your backup file'
              : `${journalEntries.length} saved ${journalEntries.length === 1 ? 'day' : 'days'} in journal`}
          </p>

          <div className="flex items-center gap-2 shrink-0">
            {tab === 'today' && (
              <button
                type="button"
                onClick={handleSaveToJournal}
                className={`h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  savedFeedback
                    ? 'bg-emerald-600 text-white'
                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                }`}
              >
                {savedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Saved to Journal</span>
                  </>
                ) : (
                  <>
                    <BookmarkCheck className="w-4 h-4" />
                    <span>{existingTodayEntry ? 'Update Journal' : 'Save to Journal'}</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F1F5F9] rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
