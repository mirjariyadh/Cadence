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
  Settings,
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
import { getStoredGeminiApiKey, getStoredGeminiModel } from '../lib/geminiEmailService';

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
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth={1}
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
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
              stroke="#3B82F6"
              strokeOpacity={0.45}
              strokeDasharray="4 4"
              strokeWidth={1.25}
            />
            <text
              x={width - padRight}
              y={targetY - 4}
              textAnchor="end"
              className="fill-blue-600 dark:fill-blue-400 text-[9.5px] font-mono font-medium"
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
                  className="fill-blue-600 dark:fill-blue-500"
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
                  className="fill-amber-400 dark:fill-amber-500"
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
                  className="fill-slate-200 dark:fill-slate-700"
                />
              )}
              {/* Total hours label */}
              {d.totalHours > 0 && (
                <text
                  x={cx}
                  y={Math.max(12, miscY - 5)}
                  textAnchor="middle"
                  className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono font-medium"
                >
                  {d.totalHours}h
                </text>
              )}
              {/* Day label */}
              <text
                x={cx}
                y={height - 18}
                textAnchor="middle"
                className="fill-slate-700 dark:fill-slate-300 text-[10.5px] font-medium"
              >
                {d.dayLabel}
              </text>
              <text
                x={cx}
                y={height - 5}
                textAnchor="middle"
                className="fill-slate-400 dark:fill-slate-500 text-[9px] font-mono"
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
          className="stroke-slate-200 dark:stroke-slate-800"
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
                      : 'fill-emerald-500 dark:fill-emerald-400'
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
                  className="fill-amber-400 dark:fill-amber-500"
                />
              )}
              {bucket.totalMinutes === 0 && (
                <rect
                  x={x}
                  y={padTop + plotH - 2}
                  width={barW}
                  height={2}
                  rx={1}
                  className="fill-slate-200 dark:fill-slate-800"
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
                      : 'fill-slate-500 dark:fill-slate-400'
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
      <div className="py-10 text-center text-[13px] text-slate-500 dark:text-slate-400">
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
          const barColor = isOver ? '#DC2626' : isWarn ? '#D97706' : item.color || '#2563EB';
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
              <circle cx={barX + 4} cy={10} r={4} fill={item.color || '#2563EB'} />
              <text
                x={barX + 14}
                y={13.5}
                className="fill-slate-800 dark:fill-slate-100 text-[11.5px] font-medium"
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
                      ? 'fill-amber-600 dark:fill-amber-400'
                      : 'fill-slate-500 dark:fill-slate-400'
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
                className="fill-slate-100 dark:fill-slate-800"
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
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    () => getStoredAiInsightReports()[0]?.id ?? null
  );
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(() => Boolean(getStoredGeminiApiKey()));
  const [configuredModel, setConfiguredModel] = useState(
    () => getStoredGeminiModel() || AI_INSIGHTS_MODEL
  );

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
      setHasApiKey(Boolean(getStoredGeminiApiKey()));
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

  const insightSections = activeReport
    ? [
        {
          key: 'timeLeaks',
          title: '⏱️ সময় অপচয় ও প্রোডাক্টিভিটি (Time Leaks & Peak Hours)',
          bullets: activeReport.timeLeaksAndPeakHours,
          cardClass:
            'border-blue-200/80 dark:border-blue-500/20 bg-white dark:bg-[#131722]',
          headerBg:
            'bg-blue-50/75 dark:bg-blue-500/[0.08] border-b border-blue-100 dark:border-blue-500/15',
          titleClass: 'text-blue-950 dark:text-blue-100',
          markerClass: 'marker:text-blue-500 dark:marker:text-blue-400',
        },
        {
          key: 'workOutput',
          title: '📈 কাজের গতি ও উন্নতির জায়গা (Work Output & Improvement Areas)',
          bullets: activeReport.workOutputAndImprovement,
          cardClass:
            'border-emerald-200/80 dark:border-emerald-500/20 bg-white dark:bg-[#131722]',
          headerBg:
            'bg-emerald-50/75 dark:bg-emerald-500/[0.08] border-b border-emerald-100 dark:border-emerald-500/15',
          titleClass: 'text-emerald-950 dark:text-emerald-100',
          markerClass: 'marker:text-emerald-500 dark:marker:text-emerald-400',
        },
        {
          key: 'healthRhythm',
          title: '🩺 স্বাস্থ্য ও বার্নআউট সতর্কতা (Health & Work Rhythm)',
          bullets: activeReport.healthAndWorkRhythm,
          cardClass:
            'border-rose-200/80 dark:border-rose-500/20 bg-white dark:bg-[#131722]',
          headerBg:
            'bg-rose-50/75 dark:bg-rose-500/[0.08] border-b border-rose-100 dark:border-rose-500/15',
          titleClass: 'text-rose-950 dark:text-rose-100',
          markerClass: 'marker:text-rose-500 dark:marker:text-rose-400',
        },
        {
          key: 'actionPlan',
          title: '🎯 আগামী ৭ দিনের অ্যাকশন প্ল্যান (Next 7 Days Action Plan)',
          bullets: activeReport.next7DaysActionPlan,
          cardClass:
            'border-amber-200/90 dark:border-amber-500/25 bg-white dark:bg-[#131722]',
          headerBg:
            'bg-amber-50/80 dark:bg-amber-500/[0.1] border-b border-amber-100 dark:border-amber-500/15',
          titleClass: 'text-amber-950 dark:text-amber-100',
          markerClass: 'marker:text-amber-600 dark:marker:text-amber-400',
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Header & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-slate-100">
              AI Insights
            </h1>
            <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {telemetry.periodLabel}
            </span>
          </div>
          <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-0.5">
            7-day productivity, Misc leak, cap utilization &amp; burnout telemetry with concise Bengali + English bullet analysis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!hasApiKey && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg text-[13px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300/70 dark:border-amber-500/30 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 transition-colors whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Set Gemini Key</span>
            </button>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate()}
            className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13.5px] font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-55 transition-colors whitespace-nowrap shadow-xs"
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
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 min-w-0">
          <p className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
            Active Project Hours (7d)
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {telemetry.totalActiveHours}h
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400 truncate">
            Peak: <span className="font-mono text-slate-700 dark:text-slate-300">{telemetry.peakWindowLabel}</span>
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 min-w-0">
          <p className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
            Misc Time (7d)
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {telemetry.totalMiscHours}h
            <span className="ml-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              ({telemetry.miscSharePct}%)
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400 truncate">
            Leak window: <span className="font-mono text-slate-700 dark:text-slate-300">{telemetry.miscPeakWindowLabel}</span>
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 min-w-0">
          <p className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
            Tasks Done (7d)
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {telemetry.tasksCompletedThisWeek}
            <span className="ml-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              ({taskPaceDiff >= 0 ? `+${taskPaceDiff}` : taskPaceDiff} vs prev)
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400 truncate">
            {telemetry.openTasksTotal} open · {telemetry.overdueTasks.length} overdue
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 min-w-0">
          <p className="text-[12px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Moon className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span>Late-Night &amp; Streaks</span>
          </p>
          <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {telemetry.lateNightMinutes}m
            <span className="ml-1.5 text-[12.5px] font-medium text-rose-600 dark:text-rose-400">
              11p+
            </span>
          </p>
          <p className="mt-1 text-[12px] text-slate-500 dark:text-slate-400 truncate">
            Max stretch {telemetry.longestStreakMinutes}m · {telemetry.streaksOver90Count} &gt;90m
          </p>
        </div>
      </div>

      {/* 3 Visual SVG Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: 7-Day Active vs. Misc Hours */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                7-Day Active vs. Misc Hours
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                Daily billable/project focus vs. uncategorized Misc time
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 dark:bg-blue-500" />
                Active
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-400 dark:bg-amber-500" />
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
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                24-Hour Productivity &amp; Late-Night Strip
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                Hourly rhythm across the last 7 days (11:00 PM–5:00 AM highlighted)
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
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
        <section className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Project Cap Utilization
              </h2>
              <p className="text-[12px] text-slate-500 dark:text-slate-400">
                Active projects tracked against weekly hour caps or total project hour budgets
              </p>
            </div>
            <span className="text-[11.5px] font-mono text-slate-500 dark:text-slate-400">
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
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="bilingual-insights-heading text-[15.5px] font-semibold text-slate-900 dark:text-slate-100">
              AI Insights Summary (বাংলা + English)
            </h2>
            <span className="text-[11.5px] font-mono text-slate-400 dark:text-slate-500">
              {activeReport?.modelUsed || configuredModel}
            </span>
          </div>

          {activeReport && (
            <div className="flex flex-wrap items-center gap-2 max-w-full">
              {reports.length > 1 && (
                <div className="inline-flex items-center gap-1.5 max-w-full">
                  <History className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    aria-label="Select saved AI insight report"
                    value={activeReport.id}
                    onChange={(e) => setSelectedReportId(e.target.value)}
                    className="h-8 max-w-[230px] px-2 text-[12.5px] font-mono bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg"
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
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg text-[12.5px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 transition-colors whitespace-nowrap"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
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
                className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {!activeReport ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="max-w-lg mx-auto space-y-1">
              <h3 className="bilingual-insights-heading text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                গত ৭ দিনের কাজের স্মার্ট অ্যানালাইসিস তৈরি করুন
              </h3>
              <p className="bilingual-insights-copy text-slate-500 dark:text-slate-400">
                আপনার 7-day peak focus hours, <code className="font-mono text-[12.5px]">Misc</code> time leaks, project cap এবং late-night work rhythm দেখে বাংলা + English bullet points-এ রিপোর্ট তৈরি হবে এবং <code className="font-mono text-[12.5px]">cadence-backup.json</code>-এ সেভ থাকবে।
              </p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13.5px] font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-55 transition-colors"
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
            <p className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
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
                  <div className="p-4 flex-1 bilingual-insights-copy text-slate-800 dark:text-slate-200">
                    {section.bullets.length === 0 ? (
                      <p className="text-slate-500 dark:text-slate-400 text-[13.5px]">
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
