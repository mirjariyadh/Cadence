import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  AlertTriangle,
  Check,
  Copy,
  History,
  Loader2,
  Moon,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  AI_INSIGHTS_MODEL,
  AI_INSIGHTS_UPDATED_EVENT,
  computeInsightsTelemetry,
  deleteAiInsightReport,
  formatInsightReportPlainText,
  generateAiInsightReport,
  getStoredAiInsightReports,
  saveAiInsightReport,
  type AiInsightReport,
  type DailyActiveVsMiscPoint,
  type HourlyProductivityPoint,
  type ProjectCapUtilizationItem,
} from '../lib/aiInsightsService';
import { getStoredGeminiModel } from '../lib/geminiEmailService';

interface AiInsightsViewProps {
  onOpenSettings: () => void;
}

/**
 * Safely renders inline **bold** and `code` spans inside AI bullet points
 * without using raw HTML injection.
 */
function renderInlineFormattedText(text: string): React.ReactNode {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={idx}
          className="font-semibold text-slate-950 dark:text-white"
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.08] text-slate-900 dark:text-slate-100 font-mono text-[12.5px] font-medium"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function SevenDayActiveVsMiscSvgChart({
  data,
  dailyTargetHours,
}: {
  data: DailyActiveVsMiscPoint[];
  dailyTargetHours: number;
}) {
  const width = 480;
  const height = 210;
  const padTop = 26;
  const padRight = 14;
  const padBottom = 36;
  const padLeft = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxDayVal = Math.max(
    dailyTargetHours,
    ...data.map((d) => d.totalHours),
    2
  );
  const yMax = Math.ceil(maxDayVal * 1.15);
  const yFor = (hrs: number) => padTop + plotH - (hrs / yMax) * plotH;
  const targetY = yFor(dailyTargetHours);
  const step = plotW / Math.max(data.length, 1);
  const barW = Math.min(34, step * 0.56);

  const gridTicks = [0, Math.round(yMax / 2), yMax];

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[280px] block"
        role="img"
        aria-label="7-Day Active vs. Misc Hours chart"
      >
        {/* Horizontal gridlines */}
        {gridTicks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-[#293746]"
                strokeWidth={1}
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-400 dark:fill-[#93A4B7] text-[10px] font-mono"
              >
                {tick}h
              </text>
            </g>
          );
        })}

        {/* Daily target reference line */}
        {dailyTargetHours > 0 && dailyTargetHours <= yMax && (
          <g>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={targetY}
              y2={targetY}
              stroke="#42D5F5"
              strokeOpacity={0.55}
              strokeDasharray="4 4"
              strokeWidth={1.25}
            />
            <text
              x={width - padRight}
              y={targetY - 4}
              textAnchor="end"
              className="fill-cyan-700 dark:fill-[#42D5F5] text-[9.5px] font-mono font-medium"
            >
              Goal {dailyTargetHours}h
            </text>
          </g>
        )}

        {/* Stacked bars: Active (bottom) + Misc (top) */}
        {data.map((d, i) => {
          const cx = padLeft + i * step + step / 2;
          const x = cx - barW / 2;
          const activeH = (d.activeHours / yMax) * plotH;
          const miscH = (d.miscHours / yMax) * plotH;
          const activeY = padTop + plotH - activeH;
          const miscY = activeY - miscH;

          return (
            <g key={d.dateKey}>
              <title>
                {`${d.dayLabel} (${d.shortDate}): ${d.activeHours}h Active, ${d.miscHours}h Misc`}
              </title>
              {/* Active Project Hours */}
              {activeH > 0 && (
                <rect
                  x={x}
                  y={activeY}
                  width={barW}
                  height={Math.max(activeH, 2)}
                  rx={miscH > 0 ? 2 : 4}
                  className="fill-cyan-600 dark:fill-[#42D5F5]"
                />
              )}
              {/* Misc Hours */}
              {miscH > 0 && (
                <rect
                  x={x}
                  y={miscY}
                  width={barW}
                  height={Math.max(miscH, 2)}
                  rx={3}
                  className="fill-amber-500 dark:fill-[#F5B942]"
                />
              )}
              {/* Subtle zero baseline dot */}
              {d.totalHours === 0 && (
                <rect
                  x={x}
                  y={padTop + plotH - 2}
                  width={barW}
                  height={2}
                  rx={1}
                  className="fill-slate-200 dark:fill-[#293746]"
                />
              )}
              {/* Total hours label */}
              {d.totalHours > 0 && (
                <text
                  x={cx}
                  y={Math.max(12, miscY - 5)}
                  textAnchor="middle"
                  className="fill-slate-600 dark:fill-[#F0F5FA] text-[10px] font-mono font-medium"
                >
                  {d.totalHours}h
                </text>
              )}
              {/* Day label */}
              <text
                x={cx}
                y={height - 18}
                textAnchor="middle"
                className="fill-slate-700 dark:fill-[#F0F5FA] text-[10.5px] font-medium"
              >
                {d.dayLabel}
              </text>
              <text
                x={cx}
                y={height - 5}
                textAnchor="middle"
                className="fill-slate-400 dark:fill-[#93A4B7] text-[9px] font-mono"
              >
                {d.shortDate}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function HourlyProductivityStripSvgChart({
  data,
}: {
  data: HourlyProductivityPoint[];
}) {
  const width = 520;
  const height = 190;
  const padTop = 24;
  const padRight = 10;
  const padBottom = 30;
  const padLeft = 10;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxMins = Math.max(...data.map((h) => h.totalMinutes), 30);
  const step = plotW / 24;
  const barW = Math.max(8, step - 4);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[300px] block"
        role="img"
        aria-label="24-Hour Productivity and Late-Night Strip chart"
      >
        {/* Late-night zone shading: 12 AM–5 AM (0..4) and 11 PM (23) */}
        <rect
          x={padLeft}
          y={padTop}
          width={step * 5}
          height={plotH}
          rx={4}
          className="fill-rose-500/10 dark:fill-rose-500/15"
        />
        <rect
          x={padLeft + step * 23}
          y={padTop}
          width={step}
          height={plotH}
          rx={4}
          className="fill-rose-500/10 dark:fill-rose-500/15"
        />

        <text
          x={padLeft + (step * 5) / 2}
          y={padTop - 7}
          textAnchor="middle"
          className="fill-rose-600 dark:fill-rose-400 text-[9px] font-mono font-medium"
        >
          Late Night
        </text>
        <text
          x={padLeft + step * 23 + step / 2}
          y={padTop - 7}
          textAnchor="end"
          className="fill-rose-600 dark:fill-rose-400 text-[9px] font-mono font-medium"
        >
          11p+
        </text>

        {/* Baseline */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={padTop + plotH}
          y2={padTop + plotH}
          className="stroke-slate-200 dark:stroke-[#293746]"
          strokeWidth={1}
        />

        {data.map((bucket) => {
          const cx = padLeft + bucket.hour * step + step / 2;
          const x = cx - barW / 2;
          const activeH = (bucket.activeMinutes / maxMins) * (plotH - 6);
          const miscH = (bucket.miscMinutes / maxMins) * (plotH - 6);
          const activeY = padTop + plotH - activeH;
          const miscY = activeY - miscH;
          const showAxisLabel =
            bucket.hour === 0 ||
            bucket.hour === 3 ||
            bucket.hour === 6 ||
            bucket.hour === 9 ||
            bucket.hour === 12 ||
            bucket.hour === 15 ||
            bucket.hour === 18 ||
            bucket.hour === 21 ||
            bucket.hour === 23;

          return (
            <g key={bucket.hour}>
              <title>
                {`${bucket.label}: ${bucket.activeMinutes}m Active, ${bucket.miscMinutes}m Misc${
                  bucket.isLateNight ? ' (Late Night)' : ''
                }`}
              </title>
              {activeH > 0 && (
                <rect
                  x={x}
                  y={activeY}
                  width={barW}
                  height={Math.max(activeH, 2)}
                  rx={2}
                  className={
                    bucket.isLateNight
                      ? 'fill-rose-500 dark:fill-rose-400'
                      : 'fill-emerald-500 dark:fill-[#34D399]'
                  }
                />
              )}
              {miscH > 0 && (
                <rect
                  x={x}
                  y={miscY}
                  width={barW}
                  height={Math.max(miscH, 2)}
                  rx={2}
                  className="fill-amber-400 dark:fill-[#F5B942]"
                />
              )}
              {bucket.totalMinutes === 0 && (
                <rect
                  x={x}
                  y={padTop + plotH - 2}
                  width={barW}
                  height={2}
                  rx={1}
                  className="fill-slate-200 dark:fill-[#293746]"
                />
              )}
              {showAxisLabel && (
                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  className={`text-[9.5px] font-mono ${
                    bucket.isLateNight
                      ? 'fill-rose-600 dark:fill-rose-400 font-medium'
                      : 'fill-slate-500 dark:fill-[#93A4B7]'
                  }`}
                >
                  {bucket.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function ProjectCapUtilizationSvgChart({
  items,
}: {
  items: ProjectCapUtilizationItem[];
}) {
  if (items.length === 0) {
    return (
      <div className="py-10 text-center text-[13px] text-slate-500 dark:text-cadence-muted">
        No active project hours or weekly caps recorded yet.
      </div>
    );
  }

  const rowHeight = 40;
  const padTop = 8;
  const padBottom = 8;
  const width = 520;
  const height = padTop + padBottom + items.length * rowHeight;
  const barX = 8;
  const barW = width - 16;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[280px] block"
        role="img"
        aria-label="Project Cap Utilization chart"
      >
        {items.map((item, idx) => {
          const y = padTop + idx * rowHeight;
          const clampedPct = Math.min(100, Math.max(0, item.percent));
          const fillW = (clampedPct / 100) * barW;
          const isOver = item.capType !== 'none' && item.percent >= 100;
          const isWarn = item.capType !== 'none' && item.percent >= 85 && item.percent < 100;
          const barColor = isOver ? '#EF4444' : isWarn ? '#F5B942' : '#34D399';
          const shortName =
            item.projectName.length > 34
              ? `${item.projectName.slice(0, 32)}…`
              : item.projectName;
          const rightStat =
            item.capType === 'weekly'
              ? `${item.loggedHours}h / ${item.capHours}h wk (${item.percent}%)`
              : item.capType === 'budget'
                ? `${item.loggedHours}h / ${item.capHours}h budget (${item.percent}%)`
                : `${item.loggedHours}h this wk`;

          return (
            <g key={item.projectId} transform={`translate(0, ${y})`}>
              <title>
                {`${item.projectName} (${item.clientName}) — ${rightStat}`}
              </title>
              <circle cx={barX + 4} cy={10} r={4} fill={item.color || '#42D5F5'} />
              <text
                x={barX + 14}
                y={13.5}
                className="fill-slate-800 dark:fill-[#F0F5FA] text-[11.5px] font-medium"
              >
                {shortName}
              </text>
              <text
                x={width - 8}
                y={13.5}
                textAnchor="end"
                className={`text-[10.5px] font-mono font-medium ${
                  isOver
                    ? 'fill-red-600 dark:fill-red-400'
                    : isWarn
                      ? 'fill-amber-600 dark:fill-[#F5B942]'
                      : 'fill-slate-500 dark:fill-[#93A4B7]'
                }`}
              >
                {rightStat}
              </text>
              {/* Background Track */}
              <rect
                x={barX}
                y={21}
                width={barW}
                height={9}
                rx={4.5}
                className="fill-slate-100 dark:fill-[#0B0F14]"
              />
              {/* Fill Bar */}
              {fillW > 0 && (
                <rect
                  x={barX}
                  y={21}
                  width={Math.max(fillW, 6)}
                  height={9}
                  rx={4.5}
                  fill={barColor}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function AiInsightsView({ onOpenSettings }: AiInsightsViewProps) {
  const { timeEntries, tasks, projects, clients, settings } = useWorkspace();

  const [reports, setReports] = useState<AiInsightReport[]>(() => getStoredAiInsightReports());
  const [selectedReportId, setSelectedReportId] = useState<string | null>(() => {
    const stored = getStoredAiInsightReports();
    try {
      const raw = window.localStorage.getItem('cadence_tab_state_insights_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          typeof parsed?.selectedReportId === 'string' &&
          stored.some((r) => r.id === parsed.selectedReportId)
        ) {
          return parsed.selectedReportId;
        }
      }
    } catch {
      // ignore storage errors
    }
    return stored[0]?.id ?? null;
  });
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [configuredModel, setConfiguredModel] = useState(
    () => getStoredGeminiModel() || AI_INSIGHTS_MODEL
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'cadence_tab_state_insights_v1',
        JSON.stringify({ selectedReportId })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedReportId]);

  // Stay in sync when cadence-backup.json restores/merges or settings change
  useEffect(() => {
    const refreshStored = () => {
      const latest = getStoredAiInsightReports();
      setReports(latest);
      setSelectedReportId((prev) =>
        prev && latest.some((r) => r.id === prev) ? prev : latest[0]?.id ?? null
      );
    };
    const refreshSettings = () => {
      setConfiguredModel(getStoredGeminiModel() || AI_INSIGHTS_MODEL);
    };

    window.addEventListener(AI_INSIGHTS_UPDATED_EVENT, refreshStored);
    window.addEventListener('cadence:email-settings-updated', refreshSettings);
    return () => {
      window.removeEventListener(AI_INSIGHTS_UPDATED_EVENT, refreshStored);
      window.removeEventListener('cadence:email-settings-updated', refreshSettings);
    };
  }, []);

  const telemetry = useMemo(
    () =>
      computeInsightsTelemetry({
        timeEntries,
        tasks,
        projects,
        clients,
        settings,
      }),
    [timeEntries, tasks, projects, clients, settings]
  );

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    return reports.find((r) => r.id === selectedReportId) ?? reports[0];
  }, [reports, selectedReportId]);

  const handleGenerate = async () => {
    setError(null);
    setGenerating(true);
    try {
      const created = await generateAiInsightReport(telemetry);
      const updated = saveAiInsightReport(created);
      setReports(updated);
      setSelectedReportId(created.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not generate AI Insights right now. Please try again.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyReport = async () => {
    if (!activeReport) return;
    try {
      await navigator.clipboard.writeText(formatInsightReportPlainText(activeReport));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDeleteReport = (reportId: string) => {
    const updated = deleteAiInsightReport(reportId);
    setReports(updated);
    setSelectedReportId(updated[0]?.id ?? null);
  };

  const taskPaceDiff = telemetry.tasksCompletedThisWeek - telemetry.tasksCompletedLastWeek;

  // Weekly Focus Score (0–100) derived from active-vs-misc ratio, weekly target pace, and late-night discipline
  const weeklyFocusScore = useMemo(() => {
    const total7d = telemetry.totalActiveHours + telemetry.totalMiscHours;
    if (total7d <= 0) return 0;
    const focusPurity = Math.max(0, Math.min(100, 100 - telemetry.miscSharePct));
    const weeklyGoalHours = Math.max(1, telemetry.dailyTargetHours * 5);
    const goalAttainment = Math.min(100, (telemetry.totalActiveHours / weeklyGoalHours) * 100);
    const latePenalty = Math.min(18, Math.round(telemetry.lateNightMinutes / 20));
    return Math.max(0, Math.min(100, Math.round(focusPurity * 0.6 + goalAttainment * 0.4 - latePenalty)));
  }, [telemetry]);

  const insightSections = activeReport
    ? [
        {
          key: 'timeLeaks',
          title: '⏱️ সময় অপচয় ও প্রোডাক্টিভিটি (Time Leaks & Peak Hours)',
          bullets: activeReport.timeLeaksAndPeakHours,
          cardClass:
            'border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card',
          headerBg:
            'bg-cyan-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border',
          titleClass: 'text-slate-900 dark:text-cadence-cyan',
          markerClass: 'marker:text-cyan-600 dark:marker:text-cadence-cyan',
        },
        {
          key: 'workOutput',
          title: '📈 কাজের গতি ও উন্নতির জায়গা (Work Output & Improvement Areas)',
          bullets: activeReport.workOutputAndImprovement,
          cardClass:
            'border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card',
          headerBg:
            'bg-emerald-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border',
          titleClass: 'text-slate-900 dark:text-cadence-success',
          markerClass: 'marker:text-emerald-600 dark:marker:text-cadence-success',
        },
        {
          key: 'healthRhythm',
          title: '🩺 স্বাস্থ্য ও বার্নআউট সতর্কতা (Health & Work Rhythm)',
          bullets: activeReport.healthAndWorkRhythm,
          cardClass:
            'border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card',
          headerBg:
            'bg-rose-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border',
          titleClass: 'text-slate-900 dark:text-rose-400',
          markerClass: 'marker:text-rose-500 dark:marker:text-rose-400',
        },
        {
          key: 'actionPlan',
          title: '🎯 আগামী ৭ দিনের অ্যাকশন প্ল্যান (Next 7 Days Action Plan)',
          bullets: activeReport.next7DaysActionPlan,
          cardClass:
            'border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card',
          headerBg:
            'bg-amber-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border',
          titleClass: 'text-slate-900 dark:text-cadence-warning',
          markerClass: 'marker:text-amber-600 dark:marker:text-cadence-warning',
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Header & Weekly Focus Score Badge */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
        <div className="min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-cadence-cyan">
            Intelligence · Telemetry Review
          </p>
          <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-cadence-text">
              AI Insights
            </h1>
            <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
              {telemetry.periodLabel}
            </span>
          </div>
          <p className="text-[13px] text-slate-500 dark:text-cadence-muted mt-0.5">
            7-day productivity, Misc leak, cap utilization &amp; burnout telemetry with concise Bengali + English bullet analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Weekly Focus Score Badge */}
          <div className="flex items-center gap-3 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Weekly Focus Score
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-cadence-muted">
                {weeklyFocusScore >= 80
                  ? 'Optimal cadence'
                  : weeklyFocusScore >= 60
                    ? 'Steady output'
                    : weeklyFocusScore > 0
                      ? 'Needs focus guard'
                      : 'No data yet'}
              </p>
            </div>
            <div
              className={`px-2.5 py-1 rounded-md font-mono tabular-nums text-lg font-bold border ${
                weeklyFocusScore >= 80
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-cadence-success/10 dark:text-cadence-success dark:border-cadence-success/40'
                  : weeklyFocusScore >= 60
                    ? 'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cadence-cyan/10 dark:text-cadence-cyan dark:border-cadence-cyan/40'
                    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-cadence-warning/10 dark:text-cadence-warning dark:border-cadence-warning/40'
              }`}
            >
              {weeklyFocusScore}
              <span className="text-[11px] font-normal opacity-75">/100</span>
            </div>
          </div>

          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate()}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-lg text-[13.5px] font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-55 transition-colors whitespace-nowrap shadow-xs"
          >
            {generating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : activeReport ? (
              <RefreshCw className="w-3.5 h-3.5" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{generating ? 'Analyzing 7 Days...' : activeReport ? 'Generate Fresh Insights' : 'Generate AI Insights'}</span>
          </button>
        </div>
      </div>

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
            Active Project Hours (7d)
          </p>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-cadence-cyan">
            {telemetry.totalActiveHours}h
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-cadence-muted truncate">
            Peak: <span className="font-mono text-slate-700 dark:text-cadence-text">{telemetry.peakWindowLabel}</span>
          </p>
        </div>

        <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
            Misc Time (7d)
          </p>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-cadence-warning">
            {telemetry.totalMiscHours}h
            <span className="ml-1.5 text-[12.5px] font-medium text-slate-500 dark:text-cadence-muted">
              ({telemetry.miscSharePct}%)
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-cadence-muted truncate">
            Leak window: <span className="font-mono text-slate-700 dark:text-cadence-text">{telemetry.miscPeakWindowLabel}</span>
          </p>
        </div>

        <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
            Tasks Done (7d)
          </p>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-cadence-success">
            {telemetry.tasksCompletedThisWeek}
            <span className="ml-1.5 text-[12.5px] font-medium text-slate-500 dark:text-cadence-muted">
              ({taskPaceDiff >= 0 ? `+${taskPaceDiff}` : taskPaceDiff} vs prev)
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-cadence-muted truncate">
            {telemetry.openTasksTotal} open · {telemetry.overdueTasks.length} overdue
          </p>
        </div>

        <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted flex items-center gap-1">
            <Moon className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span>Late-Night &amp; Streaks</span>
          </p>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-cadence-text">
            {telemetry.lateNightMinutes}m
            <span className="ml-1.5 text-[12.5px] font-medium text-rose-600 dark:text-rose-400">
              11p+
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-cadence-muted truncate">
            Max stretch {telemetry.longestStreakMinutes}m · {telemetry.streaksOver90Count} &gt;90m
          </p>
        </div>
      </div>

      {/* 3 Visual SVG Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: 7-Day Active vs. Misc Hours */}
        <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                7-Day Active vs. Misc Hours
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-cadence-muted">
                Daily billable/project focus vs. uncategorized Misc time
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-slate-600 dark:text-cadence-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-cyan-600 dark:bg-cadence-cyan" />
                Active
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 dark:bg-cadence-warning" />
                Misc
              </span>
            </div>
          </div>
          <SevenDayActiveVsMiscSvgChart
            data={telemetry.dailySeries}
            dailyTargetHours={telemetry.dailyTargetHours}
          />
        </section>

        {/* Chart 2: 24-Hour Productivity & Late-Night Strip */}
        <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                24-Hour Productivity &amp; Late-Night Strip
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-cadence-muted">
                Hourly rhythm across the last 7 days (11:00 PM–5:00 AM highlighted)
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-slate-600 dark:text-cadence-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 dark:bg-cadence-success" />
                Focus
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                Late Night
              </span>
            </div>
          </div>
          <HourlyProductivityStripSvgChart data={telemetry.hourlyStrip} />
        </section>

        {/* Chart 3: Project Cap Utilization (full width on desktop for easy reading) */}
        <section className="lg:col-span-2 bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                Project Cap Utilization
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-cadence-muted">
                Active projects tracked against weekly hour caps or total project hour budgets
              </p>
            </div>
            <span className="text-[11.5px] font-mono text-slate-500 dark:text-cadence-muted">
              {telemetry.projectCaps.length} active{' '}
              {telemetry.projectCaps.length === 1 ? 'project' : 'projects'}
            </span>
          </div>
          <ProjectCapUtilizationSvgChart items={telemetry.projectCaps} />
        </section>
      </div>

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 dark:border-red-500/35 bg-red-50 dark:bg-red-500/10 px-4 py-3 flex items-start gap-2.5 text-[13.5px] text-red-800 dark:text-red-200"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
          <div className="min-w-0 flex-1">
            <p>{error}</p>
            {error.toLowerCase().includes('api key') && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="mt-1.5 text-[12.5px] font-semibold underline hover:no-underline"
              >
                Open Settings &amp; Backup
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bilingual Bengali + English Bullet-Point Insight Report Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-cadence-cyan shrink-0" />
            <h2 className="bilingual-insights-heading text-[15.5px] font-semibold text-slate-900 dark:text-cadence-text">
              AI Insights Summary (বাংলা + English)
            </h2>
            <span className="text-[11.5px] font-mono text-slate-400 dark:text-cadence-muted">
              {activeReport?.modelUsed || configuredModel}
            </span>
          </div>

          {activeReport && (
            <div className="flex flex-wrap items-center gap-2 max-w-full">
              {reports.length > 1 && (
                <div className="inline-flex items-center gap-1.5 max-w-full">
                  <History className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted shrink-0" />
                  <select
                    aria-label="Select saved AI insight report"
                    value={activeReport.id}
                    onChange={(e) => setSelectedReportId(e.target.value)}
                    className="h-8 max-w-[230px] px-2 text-[12.5px] font-mono bg-white dark:bg-cadence-panel text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  >
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>
                        {format(new Date(r.generatedAt), 'MMM d, h:mm a')} ({r.activeHours}h)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleCopyReport()}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-card border border-slate-300 dark:border-cadence-border transition-colors whitespace-nowrap"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleDeleteReport(activeReport.id)}
                aria-label="Delete this saved insight report"
                title="Delete saved report"
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 dark:text-cadence-muted hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-cadence-panel transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {!activeReport ? (
          <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-8 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-cadence-cyan/10 text-blue-600 dark:text-cadence-cyan flex items-center justify-center mx-auto border border-blue-200/60 dark:border-cadence-cyan/30">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="max-w-lg mx-auto space-y-1">
              <h3 className="bilingual-insights-heading text-[15px] font-semibold text-slate-900 dark:text-cadence-text">
                গত ৭ দিনের কাজের স্মার্ট অ্যানালাইসিস তৈরি করুন
              </h3>
              <p className="bilingual-insights-copy text-slate-500 dark:text-cadence-muted">
                আপনার 7-day peak focus hours, <code className="font-mono text-[12.5px]">Misc</code> time leaks, project cap এবং late-night work rhythm দেখে বাংলা + English bullet points-এ রিপোর্ট তৈরি হবে এবং <code className="font-mono text-[12.5px]">cadence-backup.json</code>-এ সেভ থাকবে।
              </p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13.5px] font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-55 transition-colors"
              >
                {generating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                <span>{generating ? 'Generating Insights...' : 'Generate AI Insights'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted">
              Saved report · Generated {format(new Date(activeReport.generatedAt), 'MMM d, yyyy · h:mm a')} · Window {activeReport.periodStartKey} to {activeReport.periodEndKey} · Synced in cadence-backup.json
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {insightSections.map((section) => (
                <article
                  key={section.key}
                  className={`rounded-xl border overflow-hidden shadow-xs flex flex-col ${section.cardClass}`}
                >
                  <header className={`px-4 py-3 ${section.headerBg}`}>
                    <h3
                      className={`bilingual-insights-heading text-[14.5px] font-semibold leading-snug ${section.titleClass}`}
                    >
                      {section.title}
                    </h3>
                  </header>
                  <div className="p-4 flex-1 bilingual-insights-copy text-slate-800 dark:text-cadence-text/95">
                    {section.bullets.length === 0 ? (
                      <p className="text-slate-500 dark:text-cadence-muted text-[13.5px]">
                        এই সেকশনের জন্য পর্যাপ্ত ডেটা পাওয়া যায়নি।
                      </p>
                    ) : (
                      <ul
                        className={`space-y-2.5 pl-4 list-disc ${section.markerClass}`}
                      >
                        {section.bullets.map((bullet, idx) => (
                          <li key={idx} className="pl-0.5 break-words">
                            {renderInlineFormattedText(bullet)}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
