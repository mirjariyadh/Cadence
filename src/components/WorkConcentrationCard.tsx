import { memo, useEffect, useMemo, useState } from 'react';
import { Activity, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import {
  buildWorkConcentrationSummary,
  CONCENTRATION_TIER_META,
  type ConcentrationGroupBy,
  type TelemetrySampleEntry,
} from '../lib/concentrationTelemetry';
import { formatHoursMinutes } from '../lib/formatters';
import type { Client, Project, Task } from '../types/models';

interface WorkConcentrationCardProps {
  entries: ReadonlyArray<TelemetrySampleEntry>;
  projects: ReadonlyArray<Project>;
  tasks: ReadonlyArray<Task>;
  clients: ReadonlyArray<Client>;
  scopeLabel: string;
  periodLabel: string;
  telemetryMode: 'global' | 'window';
  isSingleProjectScope?: boolean;
}

const GROUP_TOGGLE_OPTIONS: Array<{ value: ConcentrationGroupBy; label: string }> = [
  { value: 'projects', label: 'Projects' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'subtasks', label: 'Sub-tasks' },
];

const SEGMENT_COUNT = 20;
const INITIAL_VISIBLE_ROWS = 8;

function formatRate(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  return val >= 10 ? String(Math.round(val)) : val.toFixed(1);
}

export const WorkConcentrationCard = memo(function WorkConcentrationCard({
  entries,
  projects,
  tasks,
  clients,
  scopeLabel,
  periodLabel,
  telemetryMode,
  isSingleProjectScope = false,
}: WorkConcentrationCardProps) {
  const [groupBy, setGroupBy] = useState<ConcentrationGroupBy>(
    isSingleProjectScope ? 'tasks' : 'projects'
  );
  const [showAllRows, setShowAllRows] = useState(false);

  // When switching between All/Client scope and a Single Project scope, default to the most useful breakdown
  useEffect(() => {
    setGroupBy(isSingleProjectScope ? 'tasks' : 'projects');
    setShowAllRows(false);
  }, [isSingleProjectScope]);

  const summary = useMemo(
    () =>
      buildWorkConcentrationSummary({
        entries,
        groupBy,
        projects,
        tasks,
        clients,
      }),
    [entries, groupBy, projects, tasks, clients]
  );

  const hasLiveSample = useMemo(() => entries.some((e) => e.isLive), [entries]);
  const tierMeta = CONCENTRATION_TIER_META[summary.tier];
  const filledSegments = summary.hasTelemetry
    ? Math.min(SEGMENT_COUNT, Math.max(0, Math.round((summary.concentrationScore / 100) * SEGMENT_COUNT)))
    : 0;

  const visibleItems = showAllRows ? summary.items : summary.items.slice(0, INITIAL_VISIBLE_ROWS);
  const hiddenCount = Math.max(0, summary.items.length - visibleItems.length);

  return (
    <section
      aria-label="Work Concentration Telemetry"
      className="rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] overflow-hidden"
    >
      {/* Header & Scope Controls */}
      <div className="px-4 sm:px-5 py-3 bg-slate-50/75 dark:bg-[#111821] border-b border-slate-200/80 dark:border-[#293746] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <div className="inline-flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
            <h2 className="text-[14px] font-semibold tracking-tight text-slate-900 dark:text-[#F0F5FA]">
              Work Concentration
            </h2>
          </div>

          <span className="text-[11px] font-mono text-slate-500 dark:text-[#93A4B7] truncate">
            {scopeLabel} · {periodLabel}
          </span>

          {hasLiveSample && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] border border-sky-300/70 dark:border-[#42D5F5]/45 bg-sky-50 dark:bg-[#42D5F5]/12 text-[10px] font-mono font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-[#42D5F5]">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] animate-pulse" />
              LIVE
            </span>
          )}

          {telemetryMode === 'window' && (
            <span
              title="Running in browser preview: tracking in-window mouse and keyboard counts only (zero characters logged). Global OS hooks activate automatically in the desktop app."
              className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] border border-amber-300/80 dark:border-[#F5B942]/40 bg-amber-50/90 dark:bg-[#F5B942]/12 text-[10px] font-mono font-semibold uppercase tracking-[0.09em] text-amber-700 dark:text-[#F5B942]"
            >
              WINDOW ONLY
            </span>
          )}
        </div>

        {/* Compact Segmented Toggle: Projects | Tasks | Sub-tasks */}
        <div
          role="group"
          aria-label="Work concentration grouping"
          className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100/95 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] shrink-0"
        >
          {GROUP_TOGGLE_OPTIONS.map((opt) => {
            const active = groupBy === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setGroupBy(opt.value);
                  setShowAllRows(false);
                }}
                className={`h-6.5 px-2.5 rounded-[3px] text-[11.5px] font-mono font-medium transition-colors whitespace-nowrap border ${
                  active
                    ? 'bg-white dark:bg-[#151E28] text-sky-700 dark:text-[#42D5F5] border-slate-300/90 dark:border-[#42D5F5]/45 shadow-2xs'
                    : 'border-transparent text-slate-600 dark:text-[#93A4B7] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="px-4 sm:px-5 py-4 bg-slate-50/45 dark:bg-[#151E28] border-b border-slate-200/80 dark:border-[#293746]">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Left: Weighted Concentration Score + Tier Badge + Segmented Horizontal Bar */}
          <div className="lg:col-span-6 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`font-mono tabular-nums text-[28px] leading-none font-semibold tracking-tight ${
                    summary.hasTelemetry
                      ? tierMeta.scoreTextClass
                      : 'text-slate-400 dark:text-[#64748B]'
                  }`}
                >
                  {summary.hasTelemetry ? `${summary.concentrationScore}%` : '—'}
                </span>

                {summary.hasTelemetry ? (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-[4px] border text-[10.5px] font-mono font-semibold uppercase tracking-[0.1em] ${tierMeta.badgeClass}`}
                  >
                    {tierMeta.label}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] border border-slate-300/80 dark:border-[#293746] bg-slate-100 dark:bg-[#0B0F14] text-[10.5px] font-mono font-semibold uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                    NO TELEMETRY
                  </span>
                )}
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#93A4B7]">
                {summary.hasTelemetry
                  ? `${formatHoursMinutes(summary.telemetryDurationSeconds)} sampled`
                  : summary.totalSessions > 0
                    ? `${summary.totalSessions} legacy ${summary.totalSessions === 1 ? 'log' : 'logs'}`
                    : 'Awaiting focus timer'}
              </span>
            </div>

            {/* Segmented Horizontal Progress Bar */}
            <div
              className="mt-2.5 grid gap-[3px]"
              style={{ gridTemplateColumns: `repeat(${SEGMENT_COUNT}, minmax(0, 1fr))` }}
              role="progressbar"
              aria-label="Overall work concentration score"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={summary.hasTelemetry ? summary.concentrationScore : 0}
            >
              {Array.from({ length: SEGMENT_COUNT }).map((_, idx) => {
                const isFilled = idx < filledSegments;
                return (
                  <span
                    key={idx}
                    className={`h-2 rounded-[2px] transition-colors ${
                      isFilled
                        ? tierMeta.barClass
                        : 'bg-slate-200/90 dark:bg-[#0B0F14] border border-slate-300/40 dark:border-[#293746]/80'
                    }`}
                  />
                );
              })}
            </div>

            <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.08em] text-slate-400 dark:text-[#64748B]">
              <span>0% IDLE</span>
              <span>30% LIGHT</span>
              <span>55% STEADY</span>
              <span>80% DEEP FLOW</span>
            </div>
          </div>

          {/* Right: 3 Compact Monospace Readout Chips */}
          <div className="lg:col-span-6 grid grid-cols-3 gap-2.5">
            <div className="rounded-[4px] bg-white dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] px-3 py-2.5 min-w-0">
              <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.11em] text-slate-500 dark:text-[#64748B] truncate">
                CLICKS/MIN
              </p>
              <p className="mt-1 font-mono tabular-nums text-[17px] leading-none font-semibold text-slate-900 dark:text-[#F0F5FA]">
                {summary.hasTelemetry ? summary.clicksPerMin.toFixed(1) : '—'}
              </p>
            </div>

            <div className="rounded-[4px] bg-white dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] px-3 py-2.5 min-w-0">
              <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.11em] text-slate-500 dark:text-[#64748B] truncate">
                KEYS/MIN
              </p>
              <p className="mt-1 font-mono tabular-nums text-[17px] leading-none font-semibold text-slate-900 dark:text-[#F0F5FA]">
                {summary.hasTelemetry ? summary.keysPerMin.toFixed(1) : '—'}
              </p>
            </div>

            <div className="rounded-[4px] bg-white dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] px-3 py-2.5 min-w-0">
              <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.11em] text-slate-500 dark:text-[#64748B] truncate">
                ACTIVE RATIO %
              </p>
              <p
                className={`mt-1 font-mono tabular-nums text-[17px] leading-none font-semibold ${
                  summary.hasTelemetry
                    ? summary.activeRatioPercent >= 80
                      ? 'text-sky-600 dark:text-[#42D5F5]'
                      : summary.activeRatioPercent >= 55
                        ? 'text-emerald-600 dark:text-[#34D399]'
                        : summary.activeRatioPercent >= 30
                          ? 'text-amber-600 dark:text-[#F5B942]'
                          : 'text-slate-600 dark:text-[#94A3B8]'
                    : 'text-slate-400 dark:text-[#64748B]'
                }`}
              >
                {summary.hasTelemetry ? `${summary.activeRatioPercent}%` : '—'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Breakdown List */}
      {summary.items.length === 0 ? (
        <div className="px-5 py-7 text-center">
          <p className="text-[13px] font-medium text-slate-600 dark:text-[#93A4B7]">
            {groupBy === 'subtasks'
              ? 'No sub-task sessions logged for this scope and period.'
              : 'No time sessions logged for this scope and period yet.'}
          </p>
          <p className="mt-1 text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
            Start a Focus Timer to record privacy-safe input intensity across 15s intervals.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-[#293746]/80">
          {visibleItems.map((item) => {
            const itemTier = CONCENTRATION_TIER_META[item.tier];
            return (
              <div
                key={item.id}
                className="px-4 sm:px-5 py-2.5 grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-3 items-center hover:bg-slate-50/75 dark:hover:bg-[#151E28]/75 transition-colors"
              >
                {/* Item Name & Parent Tag */}
                <div className="md:col-span-5 min-w-0 flex items-center gap-2.5">
                  <span
                    className="w-2 h-2 rounded-[2px] shrink-0"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] truncate">
                        {item.label}
                      </p>
                      {item.isLive && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] animate-pulse shrink-0"
                          title="Active timer session included"
                        />
                      )}
                    </div>
                    <p className="text-[10.5px] font-mono uppercase tracking-[0.06em] text-slate-500 dark:text-[#64748B] truncate">
                      {item.parentTag}
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span className="tabular-nums normal-case">
                        {formatHoursMinutes(item.totalDurationSeconds)}
                      </span>
                    </p>
                  </div>
                </div>

                {item.hasTelemetry ? (
                  <>
                    {/* Mini Horizontal Intensity Bar */}
                    <div className="md:col-span-3 flex items-center gap-2 min-w-0">
                      <div
                        className="flex-1 h-2 rounded-[2px] bg-slate-200/85 dark:bg-[#0B0F14] border border-slate-300/40 dark:border-[#293746] overflow-hidden"
                        title={`Active ratio: ${item.activeRatioPercent}%`}
                      >
                        <div
                          className={`h-full rounded-[1px] transition-all duration-300 ${itemTier.barClass}`}
                          style={{ width: `${Math.min(100, Math.max(4, item.concentrationScore))}%` }}
                        />
                      </div>
                      <span className="text-[10.5px] font-mono tabular-nums text-slate-500 dark:text-[#93A4B7] w-8 text-right shrink-0">
                        {item.activeRatioPercent}%
                      </span>
                    </div>

                    {/* Compact Stats + Score Badge + Status Pill */}
                    <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5 shrink-0">
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#93A4B7] whitespace-nowrap">
                        C: {formatRate(item.clicksPerMin)}/m · K: {formatRate(item.keysPerMin)}/m
                      </span>

                      <span
                        className={`font-mono tabular-nums text-[12px] font-semibold px-1.5 py-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] min-w-[42px] text-center ${itemTier.scoreTextClass}`}
                      >
                        {item.concentrationScore}%
                      </span>

                      <span
                        className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-[4px] border text-[9.5px] font-mono font-semibold uppercase tracking-[0.07em] whitespace-nowrap min-w-[92px] ${itemTier.badgeClass}`}
                      >
                        {itemTier.label}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="md:col-span-7 flex items-center justify-between md:justify-end gap-3">
                    <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                      Legacy log · excluded from weighted average
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-100/80 dark:bg-[#0B0F14] text-[10px] font-mono uppercase tracking-[0.07em] text-slate-500 dark:text-[#64748B] whitespace-nowrap">
                      No telemetry
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Footer: Coverage & Privacy Guarantee + Show More Toggle */}
      <div className="px-4 sm:px-5 py-2 bg-slate-50/70 dark:bg-[#0B0F14]/70 border-t border-slate-200/80 dark:border-[#293746] flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-slate-500 dark:text-[#64748B]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399] shrink-0" />
          <span className="tabular-nums">
            {summary.telemetrySessions}/{summary.totalSessions} sessions with telemetry · Anonymous numeric counters only
          </span>
        </div>

        {summary.items.length > INITIAL_VISIBLE_ROWS && (
          <button
            type="button"
            onClick={() => setShowAllRows((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-mono font-medium text-sky-600 dark:text-[#42D5F5] hover:underline whitespace-nowrap"
          >
            {showAllRows ? (
              <>
                <span>Show top {INITIAL_VISIBLE_ROWS}</span>
                <ChevronUp className="w-3 h-3" />
              </>
            ) : (
              <>
                <span>Show all ({hiddenCount} more)</span>
                <ChevronDown className="w-3 h-3" />
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
});
