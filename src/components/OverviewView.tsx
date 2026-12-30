import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  DollarSign,
  FolderPlus,
  ListPlus,
  Mail,
  Pause,
  Play,
  Plus,
  Square,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { buildWeeklyReport, getWeekBounds } from '../lib/analytics';
import { getProjectTrackingLockReason } from '../lib/autoTrackerUtils';
import {
  createDefaultCadenceFilter,
  hasActiveCadenceFilter,
  resolveFilterDateBounds,
  toReportPeriodParams,
  type CadenceFilterState,
} from '../lib/filterSystem';
import {
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatShortDate,
  formatTimerClock,
  getDeadlineMeta,
  toDateKey,
} from '../lib/formatters';
import {
  computeWeeklyCapProgress,
  getProjectStalenessInfo,
  resolveClientForProject,
} from '../lib/productivityUtils';
import {
  hasActivityTelemetry,
  type TelemetrySampleEntry,
} from '../lib/concentrationTelemetry';
import {
  type CheckInDraftRequest,
  type InspectableEntity,
  type Task,
  type TaskPriority,
  type TimeEntry,
  type WorkspaceTab,
} from '../types/models';
import { PriorityFlagButton, PriorityFlagLabel } from './PriorityFlag';
import type { TaskQuadMenuRequest } from './TaskQuadMenu';
import { UnifiedFilterBar } from './UnifiedFilterBar';
import { WorkConcentrationCard } from './WorkConcentrationCard';

interface OverviewViewProps {
  selectedProjectId: string | 'all';
  selectedClientId?: string | null;
  onNavigate: (tab: WorkspaceTab) => void;
  onFocusProject?: (projectId: string) => void;
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onStartTaskTimer: (task: Task) => void;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenTaskQuadMenu?: (req: TaskQuadMenuRequest) => void;
  onOpenAddProject?: () => void;
  onQuickAddTask?: () => void;
}

function CircularProgressRing({
  percent,
  size = 164,
  strokeWidth = 9,
}: {
  percent: number;
  size?: number;
  strokeWidth?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = (size - strokeWidth - 10) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;
  const angleRad = ((clamped / 100) * 360 - 90) * (Math.PI / 180);
  const cx = size / 2;
  const cy = size / 2;
  const dotX = cx + radius * Math.cos(angleRad);
  const dotY = cy + radius * Math.sin(angleRad);

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Weekly target completion: ${Math.round(percent)}%`}
    >
      <svg width={size} height={size} className="overflow-visible">
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.20)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${cx} ${cy})`}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
        {clamped > 0 && clamped < 100 && (
          <circle
            cx={dotX}
            cy={dotY}
            r={5.5}
            fill="#6E2038"
            stroke="#FFFFFF"
            strokeWidth={2.5}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-mono tabular-nums text-[34px] leading-none font-bold text-white tracking-tight">
          {Math.round(percent)}%
        </span>
        <span className="mt-1.5 text-[11px] font-medium text-white/75">
          weekly goal
        </span>
      </div>
    </div>
  );
}

function MiniSparkline({
  values,
  stroke = '#8A2C46',
  fillColor = 'rgba(138, 44, 70, 0.14)',
  height = 38,
}: {
  values: number[];
  stroke?: string;
  fillColor?: string;
  height?: number;
}) {
  const safeValues = values.length >= 2 ? values : [0, ...(values.length === 1 ? values : [0])];
  const width = 120;
  const padY = 4;
  const minVal = Math.min(...safeValues, 0);
  const maxVal = Math.max(...safeValues, 1);
  const range = Math.max(maxVal - minVal, 1);

  const pts = safeValues.map((v, i) => {
    const x = (i / (safeValues.length - 1)) * width;
    const y = height - padY - ((v - minVal) / range) * (height - padY * 2);
    return { x, y };
  });

  // Smooth cubic Bezier path
  let linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const cx = ((prev.x + curr.x) / 2).toFixed(1);
    linePath += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
  }

  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full h-9 overflow-visible"
      aria-hidden="true"
    >
      <path d={areaPath} fill={fillColor} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return toDateKey(dt);
}

export function OverviewView({
  selectedProjectId,
  selectedClientId = null,
  onNavigate,
  onFocusProject,
  onOpenManualEntry,
  onStartTaskTimer,
  onOpenWrapUp,
  onDraftCheckIn,
  onInspectItem,
  onOpenTaskQuadMenu,
  onOpenAddProject,
  onQuickAddTask,
}: OverviewViewProps) {
  const { isDark } = useTheme();
  const {
    dataLoading,
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    liveActivity,
    telemetryMode,
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
    setTaskStatus,
    updateTaskPriority,
    loadSampleWorkspace,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const savedOverviewRef = useRef<Record<string, unknown> | null | undefined>(undefined);
  if (savedOverviewRef.current === undefined) {
    try {
      const raw = window.localStorage.getItem('cadence_tab_state_overview_v1');
      const parsed = raw ? JSON.parse(raw) : null;
      savedOverviewRef.current =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
    } catch {
      savedOverviewRef.current = null;
    }
  }
  const savedOverview = savedOverviewRef.current;

  const [filter, setFilter] = useState<CadenceFilterState>(() => {
    const fallback = createDefaultCadenceFilter(todayKey, 'week');
    const raw = savedOverview?.filter;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
    const obj = raw as Record<string, unknown>;
    const validPresets = new Set(['all', 'today', 'yesterday', 'week', 'month', 'single', 'custom']);
    const validLogged = new Set(['all', 'yes', 'no']);
    const validBilling = new Set(['all', 'billable', 'non_billable']);
    const validStatus = new Set(['all', 'todo', 'in_progress', 'review', 'done']);
    const validPriority = new Set(['all', 'low', 'medium', 'high']);
    return {
      datePreset:
        typeof obj.datePreset === 'string' && validPresets.has(obj.datePreset)
          ? (obj.datePreset as CadenceFilterState['datePreset'])
          : fallback.datePreset,
      singleDate:
        typeof obj.singleDate === 'string' ? obj.singleDate.slice(0, 32) : fallback.singleDate,
      dateFrom: typeof obj.dateFrom === 'string' ? obj.dateFrom.slice(0, 32) : fallback.dateFrom,
      dateTo: typeof obj.dateTo === 'string' ? obj.dateTo.slice(0, 32) : fallback.dateTo,
      loggedHours:
        typeof obj.loggedHours === 'string' && validLogged.has(obj.loggedHours)
          ? (obj.loggedHours as CadenceFilterState['loggedHours'])
          : fallback.loggedHours,
      billing:
        typeof obj.billing === 'string' && validBilling.has(obj.billing)
          ? (obj.billing as CadenceFilterState['billing'])
          : fallback.billing,
      status:
        typeof obj.status === 'string' && validStatus.has(obj.status)
          ? (obj.status as CadenceFilterState['status'])
          : fallback.status,
      priority:
        typeof obj.priority === 'string' && validPriority.has(obj.priority)
          ? (obj.priority as CadenceFilterState['priority'])
          : fallback.priority,
    };
  });
  const [rightQueueTab, setRightQueueTab] = useState<'priority' | 'sessions'>(() =>
    savedOverview?.rightQueueTab === 'sessions' ? 'sessions' : 'priority'
  );
  const [seeding, setSeeding] = useState(false);
  const [selectedScheduleDateKey, setSelectedScheduleDateKey] = useState<string>(todayKey);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const createMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!createMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (createMenuRef.current && !createMenuRef.current.contains(e.target as Node)) {
        setCreateMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCreateMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [createMenuOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'cadence_tab_state_overview_v1',
        JSON.stringify({ filter, rightQueueTab })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [filter, rightQueueTab]);

  const handleFilterChange = (patch: Partial<CadenceFilterState>) => {
    setFilter((prev) => ({ ...prev, ...patch }));
  };

  const resetOverviewFilter = () => {
    setFilter(createDefaultCadenceFilter(todayKey, 'week'));
  };

  const hasCustomFilter = hasActiveCadenceFilter(filter, 'week');

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const isAllScope = selectedProjectId === 'all';
  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) || null : null;
  const scopedClient = useMemo(
    () => resolveClientForProject(scopedProject, clients),
    [scopedProject, clients]
  );
  const selectedSidebarClient = useMemo(() => {
    if (scopedProject || !selectedClientId || selectedClientId === '__unassigned__') return null;
    return clients.find((c) => c.id === selectedClientId) || null;
  }, [scopedProject, selectedClientId, clients]);
  const isUnassignedClientScope = !scopedProject && selectedClientId === '__unassigned__';
  const effectiveClientFilter =
    !scopedProject && selectedClientId ? selectedClientId : 'all';

  const scopedProjectIds = useMemo(() => {
    if (scopedProject) return new Set<string>([scopedProject.id]);
    if (selectedSidebarClient) {
      const ids = new Set<string>();
      for (const proj of projects) {
        if (resolveClientForProject(proj, clients)?.id === selectedSidebarClient.id) {
          ids.add(proj.id);
        }
      }
      return ids;
    }
    if (isUnassignedClientScope) {
      const ids = new Set<string>();
      for (const proj of projects) {
        if (!resolveClientForProject(proj, clients)) {
          ids.add(proj.id);
        }
      }
      return ids;
    }
    return null; // All Projects
  }, [scopedProject, selectedSidebarClient, isUnassignedClientScope, projects, clients]);

  const concentrationScopeLabel = scopedProject
    ? scopedProject.name
    : selectedSidebarClient
      ? selectedSidebarClient.name
      : isUnassignedClientScope
        ? 'Personal / Internal'
        : 'All Projects';

  const [replyHistoryVersion, setReplyHistoryVersion] = useState(0);
  useEffect(() => {
    const bump = () => setReplyHistoryVersion((v) => v + 1);
    window.addEventListener('cadence:email-settings-updated', bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener('cadence:email-settings-updated', bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const scopedWeeklyCap = useMemo(() => {
    if (!scopedProject) return null;
    return computeWeeklyCapProgress({
      project: scopedProject,
      client: scopedClient,
      projects,
      timeEntries,
      activeTimer,
      elapsedSeconds,
      workweekStart: settings.workweekStart,
    });
  }, [
    scopedProject,
    scopedClient,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    settings.workweekStart,
  ]);

  const scopedStaleness = useMemo(() => {
    void replyHistoryVersion;
    if (!scopedProject) return null;
    return getProjectStalenessInfo({
      project: scopedProject,
      timeEntries,
      activeTimer,
    });
  }, [scopedProject, timeEntries, activeTimer, replyHistoryVersion]);

  const activeDateBounds = useMemo(
    () => resolveFilterDateBounds(filter, todayKey, settings.workweekStart ?? 'monday'),
    [filter, todayKey, settings.workweekStart]
  );

  const report = useMemo(() => {
    const periodParams = toReportPeriodParams(filter, todayKey);
    return buildWeeklyReport(new Date(), timeEntries, tasks, projects, settings, {
      periodMode: periodParams.periodMode,
      customStart: periodParams.customStart,
      customEnd: periodParams.customEnd,
      clientId: effectiveClientFilter,
      projectId: isAllScope ? 'all' : selectedProjectId,
      billable: filter.billing,
      taskStatus: filter.status,
      taskPriority: filter.priority,
      clients,
    });
  }, [
    timeEntries,
    tasks,
    projects,
    settings,
    filter,
    todayKey,
    effectiveClientFilter,
    isAllScope,
    selectedProjectId,
    clients,
  ]);

  // Quantize live duration to 5s steps so WorkConcentrationCard doesn't recompute on every 1s clock tick
  const quantizedLiveSeconds =
    activeTimer && elapsedSeconds > 0
      ? Math.max(1, Math.floor(elapsedSeconds / 5) * 5 || elapsedSeconds)
      : 0;

  // Concentration telemetry samples for the active scope & period (saved logs + live running session)
  const concentrationEntries = useMemo<TelemetrySampleEntry[]>(() => {
    const samples: TelemetrySampleEntry[] = report.weekEntries.map((entry) => ({
      projectId: entry.projectId,
      taskId: entry.taskId,
      subTaskId: entry.subTaskId,
      description: entry.description,
      durationSeconds: entry.durationSeconds,
      activity: entry.activity,
    }));

    const activeTask = activeTimer?.taskId ? taskMap.get(activeTimer.taskId) : undefined;
    const liveMatchesFilters =
      !activeTimer ||
      ((filter.billing === 'all' ||
        (filter.billing === 'billable' ? activeTimer.billable : !activeTimer.billable)) &&
        (filter.status === 'all' || (activeTask && activeTask.status === filter.status)) &&
        (filter.priority === 'all' || (activeTask && activeTask.priority === filter.priority)));

    if (
      activeTimer &&
      liveMatchesFilters &&
      quantizedLiveSeconds > 0 &&
      todayKey >= report.weekStart &&
      todayKey <= report.weekEnd &&
      (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
    ) {
      const hasLiveStats = hasActivityTelemetry(liveActivity);
      samples.unshift({
        projectId: activeTimer.projectId,
        taskId: activeTimer.taskId,
        subTaskId: activeTimer.subTaskId,
        description: activeTimer.description,
        durationSeconds: quantizedLiveSeconds,
        activity: hasLiveStats ? liveActivity : undefined,
        isLive: true,
      });
    }

    return samples;
  }, [
    report.weekEntries,
    report.weekStart,
    report.weekEnd,
    activeTimer,
    quantizedLiveSeconds,
    todayKey,
    scopedProjectIds,
    liveActivity,
    filter.billing,
    filter.status,
    filter.priority,
    taskMap,
  ]);

  // KPI 1: Today's total hours in current scope (saved + live)
  const todayStats = useMemo(() => {
    let seconds = 0;
    let sessions = 0;
    for (const entry of timeEntries) {
      if (entry.archived || entry.dateKey !== todayKey) continue;
      if (scopedProjectIds && !scopedProjectIds.has(entry.projectId)) continue;
      seconds += entry.durationSeconds;
      sessions += 1;
    }
    const isLiveInScope = Boolean(
      activeTimer &&
        !activeTimer.isPaused &&
        (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
    );
    if (activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))) {
      seconds += elapsedSeconds;
    }
    return { seconds, sessions, isLiveInScope };
  }, [timeEntries, todayKey, scopedProjectIds, activeTimer, elapsedSeconds]);

  // KPI 2: Weekly Target % (respects project/client weekly cap when set, else settings.weeklyTargetHours)
  const weeklyTargetStats = useMemo(() => {
    if (scopedWeeklyCap && scopedWeeklyCap.capHours > 0) {
      return {
        loggedHours: scopedWeeklyCap.loggedHours,
        targetHours: scopedWeeklyCap.capHours,
        percent: Math.round(scopedWeeklyCap.percent),
        tone: scopedWeeklyCap.tone,
      };
    }
    const { startKey, endKey } = getWeekBounds(new Date(), settings.workweekStart ?? 'monday');
    let weekSeconds = 0;
    for (const entry of timeEntries) {
      if (entry.archived) continue;
      if (entry.dateKey < startKey || entry.dateKey > endKey) continue;
      if (scopedProjectIds && !scopedProjectIds.has(entry.projectId)) continue;
      weekSeconds += entry.durationSeconds;
    }
    if (activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))) {
      weekSeconds += elapsedSeconds;
    }
    const targetHours = Math.max(1, settings.weeklyTargetHours || 40);
    const loggedHours = weekSeconds / 3600;
    const percent = Math.round((loggedHours / targetHours) * 100);
    return {
      loggedHours,
      targetHours,
      percent,
      tone: percent >= 100 ? ('emerald' as const) : ('cyan' as const),
    };
  }, [
    scopedWeeklyCap,
    settings.workweekStart,
    settings.weeklyTargetHours,
    timeEntries,
    scopedProjectIds,
    activeTimer,
    elapsedSeconds,
  ]);

  // KPI 4: Active running projects count
  const activeRunningProjectsCount = useMemo(
    () =>
      projects.filter(
        (p) =>
          p.status === 'active' &&
          !p.completed &&
          !p.isSystemMisc &&
          (!scopedProjectIds || scopedProjectIds.has(p.id))
      ).length,
    [projects, scopedProjectIds]
  );

  // Stacked chart data: Active/Billable Project Hours (#42D5F5) vs Misc Hours (#F5B942)
  const projectVsMiscChartData = useMemo(() => {
    const bucketMap = new Map<string, { projectSeconds: number; miscSeconds: number }>();
    for (const day of report.dailySeries) {
      bucketMap.set(day.dateKey, { projectSeconds: 0, miscSeconds: 0 });
    }
    for (const entry of report.weekEntries) {
      const bucket = bucketMap.get(entry.dateKey);
      if (!bucket) continue;
      const proj = projectMap.get(entry.projectId);
      if (proj?.isSystemMisc) {
        bucket.miscSeconds += entry.durationSeconds;
      } else {
        bucket.projectSeconds += entry.durationSeconds;
      }
    }
    return report.dailySeries.map((day) => {
      const bucket = bucketMap.get(day.dateKey) ?? { projectSeconds: 0, miscSeconds: 0 };
      return {
        dateKey: day.dateKey,
        dayLabel: day.dayLabel,
        projectHours: Number((bucket.projectSeconds / 3600).toFixed(2)),
        miscHours: Number((bucket.miscSeconds / 3600).toFixed(2)),
      };
    });
  }, [report.dailySeries, report.weekEntries, projectMap]);

  const totalMiscSecondsInPeriod = useMemo(
    () =>
      report.weekEntries.reduce((sum, entry) => {
        const proj = projectMap.get(entry.projectId);
        return sum + (proj?.isSystemMisc ? entry.durationSeconds : 0);
      }, 0),
    [report.weekEntries, projectMap]
  );

  const scopedAllTasks = useMemo(
    () =>
      tasks.filter((t) => {
        if (t.archived) return false;
        if (scopedProjectIds && !scopedProjectIds.has(t.projectId)) return false;
        if (isAllScope) {
          const proj = projectMap.get(t.projectId);
          if (proj?.status === 'archived' || proj?.completed) return false;
        }
        return true;
      }),
    [tasks, projectMap, isAllScope, scopedProjectIds]
  );

  // Logged seconds per task within active date + billing bounds (matches Focus)
  const taskLoggedInScopeMap = useMemo(() => {
    const map = new Map<string, number>();
    const billableMap = new Map<string, number>();
    const nonBillableMap = new Map<string, number>();
    const inDateRange = (dateKey?: string) =>
      !activeDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= activeDateBounds.startKey &&
        dateKey! <= activeDateBounds.endKey);

    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId || !inDateRange(entry.dateKey)) continue;
      if (entry.billable) {
        billableMap.set(entry.taskId, (billableMap.get(entry.taskId) ?? 0) + entry.durationSeconds);
      } else {
        nonBillableMap.set(
          entry.taskId,
          (nonBillableMap.get(entry.taskId) ?? 0) + entry.durationSeconds
        );
      }
      if (
        filter.billing === 'all' ||
        (filter.billing === 'billable' ? entry.billable : !entry.billable)
      ) {
        map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.durationSeconds);
      }
    }
    if (activeTimer?.taskId && elapsedSeconds > 0 && inDateRange(todayKey)) {
      if (activeTimer.billable) {
        billableMap.set(
          activeTimer.taskId,
          (billableMap.get(activeTimer.taskId) ?? 0) + elapsedSeconds
        );
      } else {
        nonBillableMap.set(
          activeTimer.taskId,
          (nonBillableMap.get(activeTimer.taskId) ?? 0) + elapsedSeconds
        );
      }
      if (
        filter.billing === 'all' ||
        (filter.billing === 'billable' ? activeTimer.billable : !activeTimer.billable)
      ) {
        map.set(activeTimer.taskId, (map.get(activeTimer.taskId) ?? 0) + elapsedSeconds);
      }
    }
    return { map, billableMap, nonBillableMap };
  }, [timeEntries, activeTimer, elapsedSeconds, activeDateBounds, todayKey, filter.billing]);

  const taskMatchesBilling = (task: Task): boolean => {
    if (filter.billing === 'all') return true;
    const bSec = taskLoggedInScopeMap.billableMap.get(task.id) ?? 0;
    const nbSec = taskLoggedInScopeMap.nonBillableMap.get(task.id) ?? 0;
    if (filter.billing === 'billable') {
      return bSec > 0 || (nbSec === 0 && task.billable !== false);
    }
    return nbSec > 0 || (bSec === 0 && task.billable === false);
  };

  const overviewFilterCounts = useMemo(() => {
    let loggedYes = 0;
    let loggedNo = 0;
    let billableCount = 0;
    let nonBillableCount = 0;
    const statusCounts = {
      all: 0,
      in_progress: 0,
      review: 0,
      todo: 0,
      done: 0,
    };
    const priorityCounts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 };

    for (const t of scopedAllTasks) {
      const hasLogged = (taskLoggedInScopeMap.map.get(t.id) ?? 0) > 0;
      if (hasLogged) loggedYes += 1;
      else loggedNo += 1;

      const bSec = taskLoggedInScopeMap.billableMap.get(t.id) ?? 0;
      const nbSec = taskLoggedInScopeMap.nonBillableMap.get(t.id) ?? 0;
      if (bSec > 0 || (nbSec === 0 && t.billable !== false)) billableCount += 1;
      if (nbSec > 0 || (bSec === 0 && t.billable === false)) nonBillableCount += 1;

      statusCounts.all += 1;
      statusCounts[t.status] += 1;
      priorityCounts[t.priority] += 1;
    }

    return {
      logged: { all: scopedAllTasks.length, yes: loggedYes, no: loggedNo },
      billing: {
        all: scopedAllTasks.length,
        billable: billableCount,
        nonBillable: nonBillableCount,
      },
      status: statusCounts,
      priority: priorityCounts,
    };
  }, [scopedAllTasks, taskLoggedInScopeMap]);

  const openTasks = useMemo(() => {
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return scopedAllTasks
      .filter((t) => {
        if (filter.status === 'all') {
          if (t.status === 'done') return false;
        } else if (t.status !== filter.status) {
          return false;
        }
        if (filter.priority !== 'all' && t.priority !== filter.priority) return false;
        if (!taskMatchesBilling(t)) return false;
        if (filter.loggedHours !== 'all') {
          const hasLogged = (taskLoggedInScopeMap.map.get(t.id) ?? 0) > 0;
          if (filter.loggedHours === 'yes' ? !hasLogged : hasLogged) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (priorityRank[a.priority] !== priorityRank[b.priority]) {
          return priorityRank[a.priority] - priorityRank[b.priority];
        }
        return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      })
      .slice(0, 6);
  }, [scopedAllTasks, filter, taskLoggedInScopeMap]);

  const scopedTaskBreakdown = useMemo(() => {
    if (!scopedProject) {
      return {
        todo: 0,
        inProgress: 0,
        review: 0,
        done: 0,
        open: 0,
        total: 0,
        overdue: 0,
      };
    }
    let todo = 0;
    let inProgress = 0;
    let review = 0;
    let done = 0;
    let overdue = 0;

    for (const t of tasks) {
      if (t.archived || t.projectId !== scopedProject.id) continue;
      if (t.status === 'done') {
        done += 1;
      } else {
        if (t.status === 'in_progress') inProgress += 1;
        else if (t.status === 'review') review += 1;
        else todo += 1;
        if (t.dueDate && t.dueDate < todayKey) {
          overdue += 1;
        }
      }
    }

    const open = todo + inProgress + review;
    return {
      todo,
      inProgress,
      review,
      done,
      open,
      total: open + done,
      overdue,
    };
  }, [scopedProject, tasks, todayKey]);

  // Compact list of active projects with deadlines or high priority (All / Client view)
  const priorityProjects = useMemo(() => {
    if (!isAllScope) return [];
    const activeRunning = projects.filter(
      (p) =>
        p.status === 'active' &&
        !p.completed &&
        !p.isSystemMisc &&
        (!scopedProjectIds || scopedProjectIds.has(p.id))
    );

    const evaluated = activeRunning
      .map((project) => {
        const deadlineMeta = getDeadlineMeta(project.deadline, false);
        const isHigh = project.priority === 'high';
        let tier = 99;
        if (deadlineMeta?.tone === 'overdue') tier = 0;
        else if (deadlineMeta?.tone === 'soon') tier = 1;
        else if (isHigh) tier = 2;
        else if (deadlineMeta) tier = 3;
        return { project, deadlineMeta, isHigh, tier };
      })
      .filter((item) => item.tier < 99)
      .sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (a.deadlineMeta && b.deadlineMeta) {
          const cmp = a.deadlineMeta.dateKey.localeCompare(b.deadlineMeta.dateKey);
          if (cmp !== 0) return cmp;
        }
        return a.project.name.localeCompare(b.project.name);
      });

    return evaluated.slice(0, 4);
  }, [isAllScope, projects, scopedProjectIds]);

  const dailyGoalHours = settings?.dailyTargetHours ?? 8;

  const chartYAxisMax = useMemo(() => {
    const maxDailyHours = projectVsMiscChartData.reduce(
      (max, d) => Math.max(max, d.projectHours + d.miscHours),
      0
    );
    return Math.max(8, dailyGoalHours, Math.ceil(maxDailyHours / 2) * 2);
  }, [projectVsMiscChartData, dailyGoalHours]);

  const scopedDeadlineMeta = scopedProject
    ? getDeadlineMeta(
        scopedProject.deadline,
        scopedProject.status === 'archived' || Boolean(scopedProject.completed)
      )
    : null;

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await loadSampleWorkspace();
    } finally {
      setSeeding(false);
    }
  };

  // --- Bento Dashboard derived metrics (real workspace records) ---
  const greetingText = useMemo(() => {
    const hour = new Date().getHours();
    const salutation =
      hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    return `${salutation}, Mirja`;
  }, []);

  const todayFormattedLong = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    });
  }, [todayKey]);

  const activeAttentionCount = useMemo(() => {
    return scopedAllTasks.filter((t) => t.status !== 'done').length;
  }, [scopedAllTasks]);

  const bentoStats = useMemo(() => {
    const last7Keys: string[] = [];
    const prev7Keys = new Set<string>();
    for (let i = 6; i >= 0; i -= 1) {
      last7Keys.push(addDaysToDateKey(todayKey, -i));
    }
    for (let i = 13; i >= 7; i -= 1) {
      prev7Keys.add(addDaysToDateKey(todayKey, -i));
    }
    const last7Set = new Set(last7Keys);

    // Tasks done last 7 days vs prior 7 days
    const doneByDay = new Map<string, number>();
    last7Keys.forEach((k) => doneByDay.set(k, 0));
    let doneLast7 = 0;
    let donePrev7 = 0;
    for (const t of tasks) {
      if (t.archived || t.status !== 'done') continue;
      if (scopedProjectIds && !scopedProjectIds.has(t.projectId)) continue;
      const doneDateRaw = t.completedAt || t.updatedAt;
      if (!doneDateRaw) continue;
      const dk = doneDateRaw.slice(0, 10);
      if (last7Set.has(dk)) {
        doneLast7 += 1;
        doneByDay.set(dk, (doneByDay.get(dk) ?? 0) + 1);
      } else if (prev7Keys.has(dk)) {
        donePrev7 += 1;
      }
    }
    const doneDelta = doneLast7 - donePrev7;
    const doneSpark = last7Keys.map((k) => doneByDay.get(k) ?? 0);

    // Active projects sparkline (distinct active projects touched per day over last 7 days)
    const activeProjSet = new Set<string>();
    const activeProjByDay = new Map<string, Set<string>>();
    last7Keys.forEach((k) => activeProjByDay.set(k, new Set<string>()));

    // Revenue last 30 days vs prior 30 days (6 buckets of 5 days for smooth sparkline)
    const last30Start = addDaysToDateKey(todayKey, -29);
    const prev30Start = addDaysToDateKey(todayKey, -59);
    const prev30End = addDaysToDateKey(todayKey, -30);
    let revLast30 = 0;
    let revPrev30 = 0;
    const revBuckets = [0, 0, 0, 0, 0, 0];

    // Hours last 7 days vs prior 7 days
    const hoursByDay = new Map<string, number>();
    last7Keys.forEach((k) => hoursByDay.set(k, 0));
    let secLast7 = 0;
    let secPrev7 = 0;

    const lifetimeSecondsByProject = new Map<string, number>();
    for (const e of timeEntries) {
      if (e.archived) continue;
      lifetimeSecondsByProject.set(
        e.projectId,
        (lifetimeSecondsByProject.get(e.projectId) ?? 0) + e.durationSeconds
      );
    }

    const rateForProject = (projectId: string) => {
      const p = projectMap.get(projectId);
      if (!p) return settings.defaultHourlyRate || 0;
      if (p.billingType === 'fixed') {
        const hrs = (lifetimeSecondsByProject.get(projectId) ?? 0) / 3600;
        return hrs > 0 ? (p.fixedAmount || 0) / hrs : 0;
      }
      if (typeof p.hourlyRate === 'number' && p.hourlyRate > 0) return p.hourlyRate;
      return settings.defaultHourlyRate || 0;
    };

    for (const entry of timeEntries) {
      if (entry.archived) continue;
      if (scopedProjectIds && !scopedProjectIds.has(entry.projectId)) continue;
      const dk = entry.dateKey;
      const proj = projectMap.get(entry.projectId);

      if (last7Set.has(dk)) {
        secLast7 += entry.durationSeconds;
        hoursByDay.set(dk, (hoursByDay.get(dk) ?? 0) + entry.durationSeconds / 3600);
        if (proj && !proj.isSystemMisc && proj.status === 'active' && !proj.completed) {
          activeProjSet.add(proj.id);
          activeProjByDay.get(dk)?.add(proj.id);
        }
      } else if (prev7Keys.has(dk)) {
        secPrev7 += entry.durationSeconds;
      }

      if (entry.billable) {
        const rate = rateForProject(entry.projectId);
        const amount = (entry.durationSeconds / 3600) * rate;
        if (dk >= last30Start && dk <= todayKey) {
          revLast30 += amount;
          const idx = Math.max(
            0,
            Math.min(5, Math.floor((last7Keys.length + 22 - Math.max(0, Math.round((new Date(todayKey).getTime() - new Date(dk).getTime()) / 86400000))) / 5))
          );
          revBuckets[idx] += amount;
        } else if (dk >= prev30Start && dk <= prev30End) {
          revPrev30 += amount;
        }
      }
    }

    if (activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))) {
      secLast7 += elapsedSeconds;
      hoursByDay.set(todayKey, (hoursByDay.get(todayKey) ?? 0) + elapsedSeconds / 3600);
      if (activeTimer.billable) {
        const liveAmt = (elapsedSeconds / 3600) * rateForProject(activeTimer.projectId);
        revLast30 += liveAmt;
        revBuckets[5] += liveAmt;
      }
    }

    const revDeltaPct =
      revPrev30 > 0
        ? Math.round(((revLast30 - revPrev30) / revPrev30) * 100)
        : revLast30 > 0
          ? 100
          : 0;

    const hoursDeltaPct =
      secPrev7 > 0
        ? Math.round(((secLast7 - secPrev7) / secPrev7) * 100)
        : secLast7 > 0
          ? 100
          : 0;

    const activeProjSpark = last7Keys.map((k) => activeProjByDay.get(k)?.size ?? 0);
    const hoursSpark = last7Keys.map((k) => Number((hoursByDay.get(k) ?? 0).toFixed(2)));

    return {
      doneLast7,
      doneDelta,
      doneSpark,
      revLast30,
      revDeltaPct,
      revBuckets,
      activeTouchedCount: activeProjSet.size,
      activeProjSpark,
      secLast7,
      hoursDeltaPct,
      hoursSpark,
    };
  }, [
    tasks,
    timeEntries,
    projectMap,
    clients,
    settings.defaultHourlyRate,
    todayKey,
    scopedProjectIds,
    activeTimer,
    elapsedSeconds,
  ]);

  // 7-day horizontal date strip centered around the current week starting today-1
  const scheduleWeekDays = useMemo(() => {
    const dueCountMap = new Map<string, number>();
    for (const t of scopedAllTasks) {
      if (t.status !== 'done' && t.dueDate) {
        dueCountMap.set(t.dueDate, (dueCountMap.get(t.dueDate) ?? 0) + 1);
      }
    }
    const items = [];
    for (let offset = -1; offset <= 5; offset += 1) {
      const dk = addDaysToDateKey(todayKey, offset);
      const [y, m, d] = dk.split('-').map(Number);
      const dt = new Date(y, (m || 1) - 1, d || 1);
      items.push({
        dateKey: dk,
        weekdayShort: dt.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 3),
        dayNum: dt.getDate(),
        hasDue: (dueCountMap.get(dk) ?? 0) > 0,
        isToday: dk === todayKey,
      });
    }
    return items;
  }, [todayKey, scopedAllTasks]);

  const selectedScheduleDateObj = useMemo(() => {
    const [y, m, d] = selectedScheduleDateKey.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }, [selectedScheduleDateKey]);

  const scheduleAgendaItems = useMemo(() => {
    const accentPalette = ['#8A2C46', '#C47B2B', '#248F68', '#B84A62'];
    const matchingDue = scopedAllTasks
      .filter((t) => t.status !== 'done' && t.dueDate === selectedScheduleDateKey)
      .sort((a, b) => (a.priority === 'high' ? -1 : b.priority === 'high' ? 1 : 0));

    const fallbackTasks = scopedAllTasks
      .filter((t) => t.status !== 'done' && t.dueDate !== selectedScheduleDateKey)
      .sort((a, b) => {
        const aOverdue = Boolean(a.dueDate && a.dueDate < todayKey);
        const bOverdue = Boolean(b.dueDate && b.dueDate < todayKey);
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
        const rank = { high: 0, medium: 1, low: 2 };
        if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
        return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      });

    const combined = [...matchingDue, ...fallbackTasks].slice(0, 4);

    return combined.map((task, idx) => {
      const proj = projectMap.get(task.projectId);
      const isOverdue = Boolean(task.dueDate && task.dueDate < todayKey);
      const isSelectedDay = task.dueDate === selectedScheduleDateKey;
      const accent = isOverdue ? '#C23B4E' : accentPalette[idx % accentPalette.length];
      return {
        task,
        projectName: proj?.name || 'Project',
        accent,
        metaLabel: isOverdue
          ? `Overdue · ${formatShortDate(task.dueDate!)}`
          : isSelectedDay
            ? 'Due today'
            : task.dueDate
              ? `Due ${formatShortDate(task.dueDate)}`
              : task.status === 'in_progress'
                ? 'In progress'
                : task.priority === 'high'
                  ? 'High priority'
                  : 'Scheduled',
        isOverdue,
      };
    });
  }, [scopedAllTasks, selectedScheduleDateKey, todayKey, projectMap]);

  if (dataLoading) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-12 w-72 bg-white/55 dark:bg-white/10 rounded-full" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 h-56 rounded-[24px] bg-[#8A2C46]/15 dark:bg-[#8A2C46]/25" />
          <div className="lg:col-span-4 h-56 rounded-[24px] bg-white/55 dark:bg-white/[0.06]" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="h-32 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
          <div className="h-32 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
          <div className="h-32 rounded-[22px] bg-[#8A2C46]/15 dark:bg-[#8A2C46]/25" />
          <div className="h-32 rounded-[22px] bg-white/55 dark:bg-white/[0.06]" />
        </div>
      </div>
    );
  }

  if (projects.length === 0 && timeEntries.length === 0) {
    return (
      <div className="cadence-glass-light rounded-[24px] p-10 max-w-xl mx-auto mt-10 text-center">
        <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8A2C46] dark:text-[#F09AB0] mb-2">
          02 · Workspace Overview
        </p>
        <h2 className="text-xl font-bold text-[#2B1B1E] dark:text-[#FBF6F4] mb-2">
          Your workspace is ready
        </h2>
        <p className="text-sm text-[#5C454A] dark:text-[#D9C7C2] leading-relaxed max-w-md mx-auto mb-7">
          Create your first project to organize tasks and track hours, or load a sample workspace to
          explore.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            data-cadence-keep-bg="true"
            onClick={() => (onOpenAddProject ? onOpenAddProject() : onNavigate('focus'))}
            className="h-10 inline-flex items-center gap-2 px-5 text-sm font-semibold text-white bg-[#1D1517] hover:bg-[#332528] rounded-full transition-colors whitespace-nowrap shadow-md"
          >
            <Plus className="w-4 h-4" />
            <span>Create First Project</span>
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="h-10 inline-flex items-center gap-2 px-5 text-sm font-medium text-[#2B1B1E] dark:text-[#FBF6F4] bg-white/75 dark:bg-white/10 hover:bg-white border border-white/70 dark:border-white/15 rounded-full transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <span>{seeding ? 'Loading...' : 'Load Sample Workspace'}</span>
          </button>
        </div>
      </div>
    );
  }

  const recentSessions = report.weekEntries.slice(0, 6);
  const heroHeadlineNode = activeTimer ? (
    activeTimer.isPaused ? (
      <>
        Focus <span className="font-serif-accent font-medium">session</span> paused
      </>
    ) : (
      <>
        Focusing on{' '}
        <span className="font-serif-accent font-medium">
          {projectMap.get(activeTimer.projectId)?.name || 'Active Sprint'}
        </span>
      </>
    )
  ) : weeklyTargetStats.percent >= 100 ? (
    <>
      Weekly <span className="font-serif-accent font-medium">target</span> achieved
    </>
  ) : weeklyTargetStats.percent >= 60 ? (
    <>
      A <span className="font-serif-accent font-medium">strong</span> week of focused delivery
    </>
  ) : (
    <>
      A <span className="font-serif-accent font-medium">big</span> week ahead for focus
    </>
  );

  return (
    <div className="space-y-5">
      {/* 1. Top Header Row: Greeting + Subtitle + Right-aligned Pill Buttons */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-1">
        <div className="min-w-0">
          {scopedProject ? (
            <button
              type="button"
              onClick={() => onInspectItem?.({ kind: 'project', id: scopedProject.id })}
              onContextMenu={(e) => {
                if (!onOpenTaskQuadMenu) return;
                e.preventDefault();
                e.stopPropagation();
                onOpenTaskQuadMenu({
                  kind: 'project',
                  x: e.clientX,
                  y: e.clientY,
                  projectId: scopedProject.id,
                });
              }}
              title="Click for details · Right-click for options"
              className="group inline-flex items-center gap-2.5 min-w-0 text-left"
            >
              <span
                className="w-3 h-3 rounded-full shrink-0 shadow-xs"
                style={{ backgroundColor: scopedProject.color }}
                aria-hidden="true"
              />
              <h1 className="text-[30px] sm:text-[36px] leading-[1.08] font-extrabold tracking-tight text-[#2B1B1E] dark:text-[#FBF6F4] group-hover:text-[#8A2C46] dark:group-hover:text-[#F09AB0] transition-colors truncate">
                {scopedProject.name}
              </h1>
            </button>
          ) : (
            <h1 className="text-[30px] sm:text-[36px] leading-[1.08] font-extrabold tracking-tight text-[#2B1B1E] dark:text-[#FBF6F4]">
              {selectedSidebarClient
                ? selectedSidebarClient.name
                : isUnassignedClientScope
                  ? 'Personal / Internal'
                  : greetingText}
            </h1>
          )}

          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px] font-medium text-[#6C5257] dark:text-[#CEB9B4]">
            <span>{todayFormattedLong}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {activeAttentionCount} active {activeAttentionCount === 1 ? 'task' : 'tasks'} needing attention
            </span>
            {scopedDeadlineMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`tabular-nums ${
                    scopedDeadlineMeta.tone === 'overdue'
                      ? 'text-rose-700 dark:text-rose-400 font-semibold'
                      : scopedDeadlineMeta.tone === 'soon'
                        ? 'text-amber-700 dark:text-amber-300 font-semibold'
                        : ''
                  }`}
                >
                  Due {scopedDeadlineMeta.formattedDate}
                </span>
              </>
            )}
            {scopedWeeklyCap && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  Cap {scopedWeeklyCap.loggedHours.toFixed(1)}h / {scopedWeeklyCap.capHours}h
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 no-print">
          {scopedProject && scopedStaleness?.isStale && (
            <button
              type="button"
              onClick={() =>
                onDraftCheckIn({
                  projectId: scopedProject.id,
                  projectName: scopedProject.name,
                  clientName: scopedClient?.name || scopedProject.client || '',
                  daysSinceActivity: scopedStaleness.daysSinceActivity,
                })
              }
              className="h-10 px-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-500/15 hover:bg-amber-100 border border-amber-300/70 dark:border-amber-400/30 rounded-full transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>Check-In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenWrapUp}
            className="h-10 px-4 inline-flex items-center gap-2 text-[13px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4] bg-white/65 dark:bg-white/[0.08] hover:bg-white/90 dark:hover:bg-white/[0.14] border border-white/70 dark:border-white/14 rounded-full backdrop-blur-md transition-colors whitespace-nowrap shadow-[0_6px_18px_-10px_rgba(43,27,30,0.2)]"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#8A2C46] dark:text-[#F09AB0] shrink-0" />
            <span>Wrap-Up</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('timer')}
            className="h-10 px-4 inline-flex items-center gap-2 text-[13px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4] bg-white/65 dark:bg-white/[0.08] hover:bg-white/90 dark:hover:bg-white/[0.14] border border-white/70 dark:border-white/14 rounded-full backdrop-blur-md transition-colors whitespace-nowrap shadow-[0_6px_18px_-10px_rgba(43,27,30,0.2)]"
          >
            <Activity className="w-3.5 h-3.5 text-[#8A2C46] dark:text-[#F09AB0] shrink-0" />
            <span>Activity log</span>
          </button>

          <div ref={createMenuRef} className="relative">
            <button
              type="button"
              data-cadence-keep-bg="true"
              onClick={() => setCreateMenuOpen((prev) => !prev)}
              aria-expanded={createMenuOpen}
              aria-haspopup="menu"
              className="h-10 px-5 inline-flex items-center gap-2 text-[13px] font-semibold text-white bg-[#1D1517] hover:bg-[#322427] rounded-full transition-colors whitespace-nowrap shadow-[0_10px_24px_-8px_rgba(29,21,23,0.45)]"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>New Task / Project</span>
              <ChevronDown className="w-3.5 h-3.5 text-white/70 shrink-0" />
            </button>

            {createMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-52 rounded-[18px] p-1.5 bg-[#FFFAF8]/95 dark:bg-[#2E1C21]/95 border border-white/70 dark:border-white/15 backdrop-blur-xl shadow-[0_20px_48px_-16px_rgba(43,27,30,0.35)] z-30"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    if (onQuickAddTask) onQuickAddTask();
                    else onNavigate('focus');
                  }}
                  className="w-full px-3 py-2 rounded-[12px] flex items-center gap-2.5 text-[13px] font-medium text-[#2B1B1E] dark:text-[#FBF6F4] hover:bg-[#8A2C46]/10 dark:hover:bg-white/10 transition-colors text-left"
                >
                  <ListPlus className="w-4 h-4 text-[#8A2C46] dark:text-[#F09AB0]" />
                  <span>New Task</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    if (onOpenAddProject) onOpenAddProject();
                    else onNavigate('projects');
                  }}
                  className="w-full px-3 py-2 rounded-[12px] flex items-center gap-2.5 text-[13px] font-medium text-[#2B1B1E] dark:text-[#FBF6F4] hover:bg-[#8A2C46]/10 dark:hover:bg-white/10 transition-colors text-left"
                >
                  <FolderPlus className="w-4 h-4 text-[#8A2C46] dark:text-[#F09AB0]" />
                  <span>New Project</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setCreateMenuOpen(false);
                    onOpenManualEntry(null);
                  }}
                  className="w-full px-3 py-2 rounded-[12px] flex items-center gap-2.5 text-[13px] font-medium text-[#2B1B1E] dark:text-[#FBF6F4] hover:bg-[#8A2C46]/10 dark:hover:bg-white/10 transition-colors text-left"
                >
                  <Clock className="w-4 h-4 text-[#8A2C46] dark:text-[#F09AB0]" />
                  <span>Log Hours</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 2. Middle Row: 2-Column Asymmetric Bento Grid (~65% Hero Progress Card / ~35% Date & Schedule Card) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Rich Burgundy Hero Progress Card */}
        <div
          data-cadence-keep-bg="true"
          data-cadence-keep-radius="true"
          className="lg:col-span-8 cadence-hero-burgundy rounded-[24px] p-6 sm:p-7 text-white relative overflow-hidden flex flex-col justify-between gap-6"
        >
          {/* Subtle decorative radial highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-24 w-72 h-72 rounded-full bg-white/[0.08] blur-2xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-16 -bottom-24 w-64 h-64 rounded-full bg-rose-300/[0.12] blur-3xl"
          />

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="min-w-0 flex-1 space-y-3">
              {/* Live Sprint / Weekly Focus Status Pill */}
              <div className="inline-flex items-center gap-2 h-7 px-3 rounded-full bg-white/[0.16] border border-white/[0.18] text-[12px] font-medium text-white backdrop-blur-sm">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${
                    activeTimer && !activeTimer.isPaused
                      ? 'bg-emerald-300 animate-pulse'
                      : activeTimer?.isPaused
                        ? 'bg-amber-300'
                        : 'bg-rose-200'
                  }`}
                />
                <span>
                  {activeTimer
                    ? activeTimer.isPaused
                      ? `Paused · ${formatTimerClock(elapsedSeconds)}`
                      : `Live focus · ${formatTimerClock(elapsedSeconds)}`
                    : `Weekly focus · ${report.weekLabel}`}
                </span>
              </div>

              <div>
                <h2 className="text-[28px] sm:text-[34px] leading-[1.12] font-bold tracking-tight text-white max-w-[16ch]">
                  {heroHeadlineNode}
                </h2>
                <p className="mt-2.5 text-[14px] text-white/80 leading-relaxed max-w-md tabular-nums">
                  {weeklyTargetStats.loggedHours.toFixed(1)}h logged of {weeklyTargetStats.targetHours}h weekly goal ·{' '}
                  {bentoStats.doneLast7} {bentoStats.doneLast7 === 1 ? 'task' : 'tasks'} done in the last 7 days.
                </p>
              </div>

              {/* 3 Inline Micro-Stats */}
              <div className="pt-1 flex flex-wrap items-center gap-x-7 gap-y-2 text-[12.5px]">
                <div>
                  <span className="font-mono tabular-nums font-bold text-white text-[22px] leading-tight block">
                    {formatDecimalHours(todayStats.seconds, 1)}
                  </span>
                  <span className="text-white/65 text-[11.5px]">
                    logged today
                  </span>
                </div>
                <div>
                  <span className="font-mono tabular-nums font-bold text-white text-[22px] leading-tight block">
                    {report.deepWorkPercent}%
                  </span>
                  <span className="text-white/65 text-[11.5px]">
                    deep work
                  </span>
                </div>
                <div>
                  <span className="font-mono tabular-nums font-bold text-white text-[22px] leading-tight block">
                    {report.billablePercent}%
                  </span>
                  <span className="text-white/65 text-[11.5px]">
                    billable rate
                  </span>
                </div>
              </div>
            </div>

            {/* Clean Circular SVG Progress Ring */}
            <div className="flex sm:justify-end pr-1">
              <CircularProgressRing percent={weeklyTargetStats.percent} size={168} strokeWidth={9} />
            </div>
          </div>

          {/* Two Pill Action Buttons */}
          <div className="relative z-10 flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              data-cadence-keep-bg="true"
              onClick={() => onNavigate('projects')}
              className="h-10 px-5 inline-flex items-center gap-1.5 rounded-full bg-white text-[#2B1B1E] hover:bg-[#FFF5F2] text-[13px] font-semibold transition-all shadow-[0_8px_20px_-8px_rgba(0,0,0,0.35)]"
            >
              <span>View tasks</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" />
            </button>

            <button
              type="button"
              data-cadence-keep-bg="true"
              onClick={() => {
                if (activeTimer) {
                  void (activeTimer.isPaused ? resumeTimer() : pauseTimer());
                } else {
                  onNavigate('focus');
                }
              }}
              className="h-10 px-5 inline-flex items-center gap-1.5 rounded-full bg-white/[0.16] hover:bg-white/[0.24] border border-white/[0.2] text-white text-[13px] font-semibold transition-colors backdrop-blur-sm"
            >
              {activeTimer ? (
                activeTimer.isPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Resume Focus</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    <span>Pause Focus</span>
                  </>
                )
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Start Focus</span>
                </>
              )}
            </button>

            {activeTimer && (
              <button
                type="button"
                data-cadence-keep-bg="true"
                onClick={() => void stopAndSaveTimer()}
                className="h-10 px-4 inline-flex items-center gap-1.5 rounded-full bg-black/25 hover:bg-black/35 border border-white/15 text-white text-[13px] font-medium transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop &amp; Save</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Compact Date & Schedule Card (Light Glass) */}
        <div
          data-cadence-keep-radius="true"
          className="lg:col-span-4 cadence-glass-light rounded-[24px] p-5 sm:p-6 flex flex-col justify-between gap-4"
        >
          {/* Large Burgundy Numeric Day + Weekday/Month + Calendar Shortcut */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="font-mono tabular-nums text-[46px] leading-none font-bold tracking-tight text-[#8A2C46] dark:text-[#F6C4D1]">
                {String(selectedScheduleDateObj.getDate()).padStart(2, '0')}
              </span>
              <div className="leading-snug">
                <p className="text-[15px] font-bold text-[#2B1B1E] dark:text-[#FBF6F4]">
                  {selectedScheduleDateObj.toLocaleDateString('en-US', { weekday: 'long' })}
                </p>
                <p className="text-[12.5px] font-medium text-[#7A6166] dark:text-[#BFA9A4] tabular-nums">
                  {selectedScheduleDateObj.toLocaleDateString('en-US', {
                    month: 'long',
                    year: 'numeric',
                  })}{' '}
                  · {scheduleAgendaItems.length} {scheduleAgendaItems.length === 1 ? 'task' : 'tasks'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                selectedScheduleDateKey !== todayKey
                  ? setSelectedScheduleDateKey(todayKey)
                  : onNavigate('projects')
              }
              title={selectedScheduleDateKey !== todayKey ? 'Back to today' : 'Open tasks & deadlines'}
              aria-label={selectedScheduleDateKey !== todayKey ? 'Back to today' : 'Open tasks and deadlines'}
              className="w-9 h-9 rounded-full bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/18 border border-white/80 dark:border-white/15 inline-flex items-center justify-center text-[#5C454A] dark:text-[#F2E6E2] shadow-[0_6px_14px_-6px_rgba(88,42,50,0.18)] transition-colors shrink-0"
            >
              <Calendar className="w-4 h-4" />
            </button>
          </div>

          {/* 7-Day Horizontal Date Strip */}
          <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Select schedule day">
            {scheduleWeekDays.map((day) => {
              const isSelected = day.dateKey === selectedScheduleDateKey;
              return (
                <button
                  key={day.dateKey}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-cadence-keep-bg={isSelected ? 'true' : undefined}
                  onClick={() => setSelectedScheduleDateKey(day.dateKey)}
                  className={`relative py-2 rounded-[14px] flex flex-col items-center justify-center gap-1 transition-all ${
                    isSelected
                      ? 'bg-gradient-to-b from-[#A03857] to-[#74203A] text-white shadow-[0_10px_20px_-6px_rgba(138,44,70,0.62)]'
                      : 'text-[#4C383C] dark:text-[#CEB9B4] hover:bg-white/65 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <span
                    className={`text-[10.5px] font-medium uppercase ${
                      isSelected ? 'text-white/80' : 'text-[#8C7076] dark:text-[#A9928E]'
                    }`}
                  >
                    {day.weekdayShort.slice(0, 1)}
                  </span>
                  <span className="font-mono tabular-nums text-[13.5px] font-bold">
                    {day.dayNum}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`w-1 h-1 rounded-full ${
                      day.hasDue
                        ? isSelected
                          ? 'bg-white'
                          : 'bg-[#8A2C46]'
                        : 'bg-transparent'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Compact Upcoming Deadlines / Tasks */}
          <div className="space-y-2 pt-2 border-t border-[#2B1B1E]/[0.07] dark:border-white/10">
            {scheduleAgendaItems.length === 0 ? (
              <p className="py-4 text-center text-[12.5px] text-[#7A6166] dark:text-[#BFA9A4]">
                No upcoming tasks scheduled.
              </p>
            ) : (
              scheduleAgendaItems.slice(0, 3).map((item, idx) => (
                <button
                  key={item.task.id}
                  type="button"
                  onClick={() => onInspectItem?.({ kind: 'task', id: item.task.id })}
                  onContextMenu={(e) => {
                    if (!onOpenTaskQuadMenu) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenTaskQuadMenu({
                      kind: 'task',
                      x: e.clientX,
                      y: e.clientY,
                      taskId: item.task.id,
                    });
                  }}
                  className="w-full text-left flex items-center gap-2.5 px-3 py-2.5 rounded-[14px] bg-white/58 dark:bg-white/[0.05] hover:bg-white/85 dark:hover:bg-white/[0.1] border border-white/70 dark:border-white/[0.08] transition-colors"
                >
                  <span
                    className={`text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 w-[44px] ${
                      item.isOverdue
                        ? 'text-rose-700 dark:text-rose-300 font-semibold'
                        : 'text-[#6C5257] dark:text-[#BFA9A4]'
                    }`}
                  >
                    {item.task.dueDate ? formatShortDate(item.task.dueDate) : 'Soon'}
                  </span>
                  <span
                    aria-hidden="true"
                    className="w-[3px] h-7 rounded-full shrink-0"
                    style={{ backgroundColor: item.accent }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4] truncate">
                      {item.task.title}
                    </p>
                    <p className="text-[11px] text-[#7A6166] dark:text-[#BFA9A4] truncate">
                      {item.projectName}
                    </p>
                  </div>
                  {(idx === 0 || item.isOverdue) && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap shrink-0 ${
                        item.isOverdue
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'bg-[#8A2C46]/10 text-[#8A2C46] dark:bg-white/15 dark:text-white'
                      }`}
                    >
                      {item.isOverdue ? 'Late' : 'Next'}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 3. Bottom Row: 4 Equal KPI Stat Cards (Icon Bubble + Delta Badge + Large Metric + Bottom Sparkline) */}
      <section
        aria-label="Key performance metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        {/* KPI 1: Active projects */}
        <div
          data-cadence-keep-radius="true"
          className="cadence-glass-light rounded-[22px] p-5 flex flex-col justify-between gap-4 min-h-[164px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-9 h-9 rounded-full bg-white/85 dark:bg-white/10 border border-white/80 dark:border-white/15 inline-flex items-center justify-center text-[#5C454A] dark:text-[#F2E6E2] shadow-[0_6px_14px_-6px_rgba(88,42,50,0.16)] shrink-0">
              <Briefcase className="w-4 h-4" />
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/14 text-emerald-700 dark:text-emerald-300 tabular-nums">
              {bentoStats.activeTouchedCount} active
            </span>
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono tabular-nums text-[32px] leading-none font-bold text-[#2B1B1E] dark:text-[#FBF6F4] tracking-tight">
                {activeRunningProjectsCount}
              </p>
              <p className="mt-2.5 text-[13px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4]">
                Active projects
              </p>
              <p className="text-[11.5px] text-[#7A6166] dark:text-[#BFA9A4] tabular-nums">
                {openTasks.length} priority open
              </p>
            </div>
            <div className="w-24 shrink-0 pb-0.5">
              <MiniSparkline
                values={bentoStats.activeProjSpark}
                stroke="#4A4244"
                fillColor="rgba(74, 66, 68, 0.08)"
              />
            </div>
          </div>
        </div>

        {/* KPI 2: Tasks done · 7 days */}
        <div
          data-cadence-keep-radius="true"
          className="cadence-glass-light rounded-[22px] p-5 flex flex-col justify-between gap-4 min-h-[164px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-9 h-9 rounded-full bg-white/85 dark:bg-white/10 border border-white/80 dark:border-white/15 inline-flex items-center justify-center text-[#5C454A] dark:text-[#F2E6E2] shadow-[0_6px_14px_-6px_rgba(88,42,50,0.16)] shrink-0">
              <Check className="w-4 h-4" />
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${
                bentoStats.doneDelta >= 0
                  ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/14 text-rose-700 dark:text-rose-300'
              }`}
            >
              {bentoStats.doneDelta >= 0 ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )}
              {bentoStats.doneDelta >= 0 ? `+${bentoStats.doneDelta}` : bentoStats.doneDelta}
            </span>
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono tabular-nums text-[32px] leading-none font-bold text-[#2B1B1E] dark:text-[#FBF6F4] tracking-tight">
                {bentoStats.doneLast7}
              </p>
              <p className="mt-2.5 text-[13px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4]">
                Tasks done · 7 days
              </p>
              <p className="text-[11.5px] text-[#7A6166] dark:text-[#BFA9A4] tabular-nums">
                {scopedProject
                  ? `${scopedTaskBreakdown.open} remaining`
                  : `${activeAttentionCount} in queue`}
              </p>
            </div>
            <div className="w-24 shrink-0 pb-0.5">
              <MiniSparkline
                values={bentoStats.doneSpark}
                stroke="#C24B64"
                fillColor="rgba(194, 75, 100, 0.12)"
              />
            </div>
          </div>
        </div>

        {/* KPI 3: Revenue · 30 days (Featured Burgundy Gradient Card) */}
        <div
          data-cadence-keep-bg="true"
          data-cadence-keep-radius="true"
          className="cadence-kpi-burgundy rounded-[22px] p-5 text-white flex flex-col justify-between gap-4 min-h-[164px] relative overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 relative z-10">
            <span className="w-9 h-9 rounded-full bg-white/[0.16] border border-white/[0.2] inline-flex items-center justify-center text-white shrink-0">
              <DollarSign className="w-4 h-4" />
            </span>
            <span
              data-cadence-keep-bg="true"
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white text-emerald-700 shadow-sm tabular-nums"
            >
              <TrendingUp className="w-3 h-3" />
              {bentoStats.revDeltaPct >= 0
                ? `+${bentoStats.revDeltaPct}%`
                : `${bentoStats.revDeltaPct}%`}
            </span>
          </div>
          <div className="flex items-end justify-between gap-3 relative z-10">
            <div className="min-w-0">
              <p className="font-mono tabular-nums text-[32px] leading-none font-bold text-white tracking-tight">
                {formatCurrency(bentoStats.revLast30, 0)}
              </p>
              <p className="mt-2.5 text-[13px] font-semibold text-white">
                Revenue · 30 days
              </p>
              <p className="text-[11.5px] text-white/75 tabular-nums">
                {report.billablePercent}% billable rate
              </p>
            </div>
            <div className="w-24 shrink-0 pb-0.5">
              <MiniSparkline
                values={bentoStats.revBuckets}
                stroke="#FFFFFF"
                fillColor="rgba(255, 255, 255, 0.16)"
              />
            </div>
          </div>
        </div>

        {/* KPI 4: Hours tracked */}
        <div
          data-cadence-keep-radius="true"
          className="cadence-glass-light rounded-[22px] p-5 flex flex-col justify-between gap-4 min-h-[164px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-9 h-9 rounded-full bg-white/85 dark:bg-white/10 border border-white/80 dark:border-white/15 inline-flex items-center justify-center text-[#5C454A] dark:text-[#F2E6E2] shadow-[0_6px_14px_-6px_rgba(88,42,50,0.16)] shrink-0">
              <Clock className="w-4 h-4" />
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${
                bentoStats.hoursDeltaPct >= 0
                  ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/14 text-rose-700 dark:text-rose-300'
              }`}
            >
              {bentoStats.hoursDeltaPct >= 0 ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )}
              {bentoStats.hoursDeltaPct >= 0
                ? `+${bentoStats.hoursDeltaPct}%`
                : `${bentoStats.hoursDeltaPct}%`}
            </span>
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono tabular-nums text-[32px] leading-none font-bold text-[#2B1B1E] dark:text-[#FBF6F4] tracking-tight">
                {formatDecimalHours(bentoStats.secLast7, 1)}
              </p>
              <p className="mt-2.5 text-[13px] font-semibold text-[#2B1B1E] dark:text-[#FBF6F4]">
                Hours tracked
              </p>
              <p className="text-[11.5px] text-[#7A6166] dark:text-[#BFA9A4] tabular-nums">
                {weeklyTargetStats.loggedHours.toFixed(1)}h / {weeklyTargetStats.targetHours}h this week
              </p>
            </div>
            <div className="w-24 shrink-0 pb-0.5">
              <MiniSparkline
                values={bentoStats.hoursSpark}
                stroke="#C24B64"
                fillColor="rgba(194, 75, 100, 0.12)"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Unified Filter Bar (preserved for deep analytics below) */}
      <UnifiedFilterBar
        storageKey="cadence_filter_tab_overview_v1"
        title="Task Customization"
        ariaLabel="Overview filter customization sections"
        tabs={['date', 'logged', 'billing', 'status', 'priority']}
        filter={filter}
        onFilterChange={handleFilterChange}
        todayKey={todayKey}
        counts={overviewFilterCounts}
        hasChanges={hasCustomFilter}
        onReset={resetOverviewFilter}
        summary={
          <span
            title={`${formatDecimalHours(report.totalSeconds, 2)} logged across active Overview filter`}
            className="text-[11.5px] font-mono tabular-nums text-[#7A6166] dark:text-[#BFA9A4]"
          >
            {report.weekLabel} ·{' '}
            <span className="text-[#8A2C46] dark:text-[#F09AB0] font-semibold">
              {report.totalSeconds > 0 ? formatHoursMinutes(report.totalSeconds) : '0h'}
            </span>
          </span>
        }
      />

      {/* Privacy-Safe Work Concentration Telemetry */}
      <WorkConcentrationCard
        entries={concentrationEntries}
        projects={projects}
        tasks={tasks}
        clients={clients}
        scopeLabel={concentrationScopeLabel}
        periodLabel={report.weekLabel}
        telemetryMode={telemetryMode}
        isSingleProjectScope={Boolean(scopedProject)}
      />

      {/* Detailed Analytics Row: Hours Bar Chart (Burgundy vs Warm Amber) + Recent Sessions & Priority Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Hours Bar Chart + Project Allocation Breakdown */}
        <div className="lg:col-span-7 min-w-0 space-y-5">
          <section className="cadence-glass-light rounded-[24px] p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[15px] font-semibold text-slate-900 dark:text-cadence-text">
                  Hours Telemetry ·{' '}
                  {filter.datePreset === 'all'
                    ? 'All Dates'
                    : filter.datePreset === 'today'
                      ? 'Today'
                      : filter.datePreset === 'yesterday'
                        ? 'Yesterday'
                        : filter.datePreset === 'week'
                          ? 'This Week'
                          : filter.datePreset === 'month'
                            ? 'This Month'
                            : report.weekLabel}
                </h2>
                <p className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted mt-0.5">
                  {formatHoursMinutes(report.totalSeconds)} total · {report.daysActive}{' '}
                  {report.daysActive === 1 ? 'active day' : 'active days'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
              >
                <span>Open Reports</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {report.totalSeconds === 0 ? (
              <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-cadence-muted rounded-lg border border-dashed border-slate-200 dark:border-cadence-border">
                No hours logged for this period yet.
              </div>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={projectVsMiscChartData}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={isDark ? 'rgba(255,255,255,0.09)' : 'rgba(43,27,30,0.08)'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fill: isDark ? '#BFA9A4' : '#7A6166',
                        fontSize: 11.5,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                    />
                    <YAxis
                      domain={[0, chartYAxisMax]}
                      allowDataOverflow={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fill: isDark ? '#BFA9A4' : '#7A6166',
                        fontSize: 11.5,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{
                        fill: isDark ? 'rgba(240, 154, 176, 0.1)' : 'rgba(138, 44, 70, 0.08)',
                      }}
                      contentStyle={{
                        backgroundColor: isDark ? '#2B1B20' : '#FFFAF8',
                        borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(138,44,70,0.2)',
                        color: isDark ? '#FBF6F4' : '#2B1B1E',
                        borderRadius: '14px',
                        fontSize: '12px',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                      labelStyle={{ color: isDark ? '#FBF6F4' : '#2B1B1E', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#E7D8D4' : '#5C454A' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        name === 'projectHours' ? 'Active / Billable Projects' : 'Misc Hours',
                      ]}
                    />
                    <ReferenceLine
                      y={dailyGoalHours}
                      stroke={isDark ? 'rgba(255,255,255,0.22)' : 'rgba(138,44,70,0.28)'}
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />
                    <Bar
                      dataKey="projectHours"
                      stackId="hours"
                      fill={isDark ? '#D86C88' : '#8A2C46'}
                      radius={[6, 6, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="miscHours"
                      stackId="hours"
                      fill="#D99B66"
                      radius={[6, 6, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-[#2B1B1E]/[0.08] dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono tabular-nums text-[#7A6166] dark:text-[#BFA9A4]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#8A2C46] dark:bg-[#D86C88] shrink-0" aria-hidden="true" />
                  <span>Active / Billable ({formatHoursMinutes(Math.max(0, report.totalSeconds - totalMiscSecondsInPeriod))})</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D99B66] shrink-0" aria-hidden="true" />
                  <span>Misc ({formatHoursMinutes(totalMiscSecondsInPeriod)})</span>
                </span>
              </div>
              <span>{dailyGoalHours}h daily target</span>
            </div>
          </section>

          {/* Project Allocation Breakdown (All Projects) or Status Breakdown (Single Project) */}
          <section className="cadence-glass-light rounded-[24px] overflow-hidden">
            {scopedProject ? (
              <>
                <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-3">
                  <h2 className="text-[13.5px] font-semibold text-slate-900 dark:text-cadence-text">
                    Status Breakdown ({scopedTaskBreakdown.total})
                  </h2>
                  <button
                    type="button"
                    onClick={() =>
                      onFocusProject ? onFocusProject(scopedProject.id) : onNavigate('focus')
                    }
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
                  >
                    <span>Open Focus</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {scopedTaskBreakdown.total === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-cadence-muted">
                    No tasks created for this project yet.
                  </div>
                ) : (
                  (() => {
                    const segments = [
                      {
                        key: 'todo',
                        label: 'To Do',
                        count: scopedTaskBreakdown.todo,
                        barClass: 'bg-slate-400 dark:bg-[#64748B]',
                        dotClass: 'bg-slate-400 dark:bg-[#64748B]',
                      },
                      {
                        key: 'in_progress',
                        label: 'In Progress',
                        count: scopedTaskBreakdown.inProgress,
                        barClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                        dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                      },
                      {
                        key: 'review',
                        label: 'In Review',
                        count: scopedTaskBreakdown.review,
                        barClass: 'bg-amber-500 dark:bg-[#F5B942]',
                        dotClass: 'bg-amber-500 dark:bg-[#F5B942]',
                      },
                      {
                        key: 'done',
                        label: 'Done',
                        count: scopedTaskBreakdown.done,
                        barClass: 'bg-emerald-500 dark:bg-[#34D399]',
                        dotClass: 'bg-emerald-500 dark:bg-[#34D399]',
                      },
                    ];
                    const total = scopedTaskBreakdown.total;
                    const donePct = Math.round((scopedTaskBreakdown.done / total) * 100);

                    return (
                      <div className="p-5">
                        <div className="flex items-center justify-between gap-2 text-[12px] font-mono tabular-nums mb-2.5">
                          <span className="text-slate-600 dark:text-cadence-muted">
                            {scopedTaskBreakdown.open} open · {scopedTaskBreakdown.done} done
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-cadence-text">
                            {donePct}% complete
                          </span>
                        </div>

                        <div
                          className="h-3 w-full rounded-[4px] overflow-hidden flex bg-slate-100 dark:bg-cadence-bg border border-slate-200/80 dark:border-cadence-border"
                          role="img"
                          aria-label={`Task status breakdown: ${scopedTaskBreakdown.todo} To Do, ${scopedTaskBreakdown.inProgress} In Progress, ${scopedTaskBreakdown.review} In Review, ${scopedTaskBreakdown.done} Done`}
                        >
                          {segments.map((seg) => {
                            if (seg.count === 0) return null;
                            const pct = (seg.count / total) * 100;
                            return (
                              <div
                                key={seg.key}
                                style={{ width: `${pct}%` }}
                                title={`${seg.label}: ${seg.count} (${Math.round(pct)}%)`}
                                className={`h-full transition-all duration-300 ${seg.barClass}`}
                              />
                            );
                          })}
                        </div>

                        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          {segments.map((seg) => {
                            const pct = Math.round((seg.count / total) * 100);
                            return (
                              <div
                                key={seg.key}
                                className="rounded-lg px-3 py-2 bg-slate-50/80 dark:bg-cadence-panel/70 border border-slate-200/70 dark:border-cadence-border/70"
                              >
                                <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-cadence-muted">
                                  <span
                                    className={`w-2 h-2 rounded-[2px] shrink-0 ${seg.dotClass}`}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{seg.label}</span>
                                </div>
                                <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                                  <span className="text-[15px] font-semibold text-slate-900 dark:text-cadence-text">
                                    {seg.count}
                                  </span>
                                  <span className="text-[11px] text-slate-400 dark:text-cadence-muted">
                                    {pct}%
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()
                )}
              </>
            ) : (
              <>
                <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-3">
                  <h2 className="text-[13.5px] font-semibold text-slate-900 dark:text-cadence-text">
                    Project Distribution ({report.projectAllocations.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('projects')}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
                  >
                    <span>All Projects</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {report.projectAllocations.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-cadence-muted">
                    No project hours logged for this period.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                    {report.projectAllocations.slice(0, 6).map((row) => (
                      <div
                        key={row.projectId}
                        onContextMenu={(e) => {
                          if (!onOpenTaskQuadMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onOpenTaskQuadMenu({
                            kind: 'project',
                            x: e.clientX,
                            y: e.clientY,
                            projectId: row.projectId,
                          });
                        }}
                        title="Right-click for project options"
                        className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-cadence-panel/60 transition-colors cursor-default"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                            style={{ backgroundColor: row.color }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900 dark:text-cadence-text truncate">
                              {row.name}
                            </p>
                            <div className="mt-1 flex items-center gap-2">
                              <span className="text-[11.5px] text-slate-500 dark:text-cadence-muted truncate">
                                {row.client}
                              </span>
                              <span className="w-16 h-1 rounded-full bg-slate-200/80 dark:bg-cadence-border overflow-hidden shrink-0">
                                <span
                                  className="block h-full rounded-full"
                                  style={{
                                    width: `${Math.min(100, row.sharePercent)}%`,
                                    backgroundColor: row.color,
                                  }}
                                />
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                                {row.sharePercent}%
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <p className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                            {formatHoursMinutes(row.seconds)}
                          </p>
                          {row.billableAmount > 0 && (
                            <p className="text-[11.5px] text-emerald-600 dark:text-cadence-success">
                              {formatCurrency(row.billableAmount, 0)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* Right Column: Compact Recent Sessions & Priority Queue Panel + Deadlines */}
        <div className="lg:col-span-5 min-w-0 space-y-5">
          <section className="cadence-glass-light rounded-[24px] overflow-hidden">
            <div className="px-4 sm:px-5 py-3 bg-white/40 dark:bg-white/[0.04] border-b border-[#2B1B1E]/[0.08] dark:border-white/10 flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Queue and sessions switcher"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-cadence-bg border border-slate-200/80 dark:border-cadence-border"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightQueueTab === 'priority'}
                  onClick={() => setRightQueueTab('priority')}
                  className={`h-7 px-2.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    rightQueueTab === 'priority'
                      ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-2xs'
                      : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                  }`}
                >
                  Priority Queue ({openTasks.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightQueueTab === 'sessions'}
                  onClick={() => setRightQueueTab('sessions')}
                  className={`h-7 px-2.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    rightQueueTab === 'sessions'
                      ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-2xs'
                      : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                  }`}
                >
                  Recent Sessions ({recentSessions.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigate(rightQueueTab === 'priority' ? 'focus' : 'timer')}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
              >
                <span>{rightQueueTab === 'priority' ? 'Focus' : 'Ledger'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {rightQueueTab === 'priority' ? (
              openTasks.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm text-slate-500 dark:text-cadence-muted mb-3">
                    Priority queue is clear.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('focus')}
                    className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-700 dark:text-cadence-text bg-slate-50 dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border hover:bg-slate-100 dark:hover:bg-cadence-border/40 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Task</span>
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                  {openTasks.map((task, idx) => {
                    const project = projectMap.get(task.projectId);
                    const isRunning = activeTimer?.taskId === task.id;
                    return (
                      <div
                        key={task.id}
                        onContextMenu={(e) => {
                          if (!onOpenTaskQuadMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onOpenTaskQuadMenu({
                            kind: 'task',
                            x: e.clientX,
                            y: e.clientY,
                            taskId: task.id,
                          });
                        }}
                        title="Right-click for task options"
                        className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-3 transition-colors cursor-default ${
                          isRunning
                            ? 'bg-sky-50/70 dark:bg-cadence-cyan/[0.08] border-l-2 border-l-sky-500 dark:border-l-cadence-cyan'
                            : 'hover:bg-slate-50/80 dark:hover:bg-cadence-panel/60'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`mt-0.5 min-w-[18px] text-right font-mono tabular-nums text-[12px] font-semibold shrink-0 select-none ${
                              isRunning
                                ? 'text-sky-600 dark:text-cadence-cyan'
                                : 'text-slate-500 dark:text-cadence-muted'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void setTaskStatus(task.id, 'done');
                            }}
                            aria-label={`Mark ${task.title} complete`}
                            className="mt-0.5 text-slate-400 dark:text-cadence-muted hover:text-emerald-600 dark:hover:text-cadence-success transition-colors shrink-0"
                          >
                            {task.status === 'done' ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-cadence-success" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium truncate ${
                                isRunning
                                  ? 'text-sky-700 dark:text-cadence-cyan'
                                  : 'text-slate-900 dark:text-cadence-text'
                              }`}
                            >
                              {task.title}
                            </p>
                            <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted truncate mt-0.5 font-mono">
                              <span>{project?.name ?? 'Project'}</span>
                              {task.dueDate && (() => {
                                const isOverdue = task.dueDate < todayKey;
                                return (
                                  <>
                                    <span className="mx-1.5" aria-hidden="true">
                                      ·
                                    </span>
                                    <span
                                      title={isOverdue ? 'Overdue' : undefined}
                                      className={
                                        isOverdue
                                          ? 'tabular-nums text-red-500 dark:text-[#F87171] font-medium'
                                          : 'tabular-nums'
                                      }
                                    >
                                      Due {formatShortDate(task.dueDate)}
                                    </span>
                                  </>
                                );
                              })()}
                            </p>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-2 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <PriorityFlagButton
                            priority={task.priority}
                            onChange={(next) => void updateTaskPriority(task.id, next)}
                            size="sm"
                            prominent
                            align="right"
                            tooltipAlign="right"
                            ariaLabel={`Priority for "${task.title}": ${task.priority}`}
                          />

                          {(() => {
                            const projectLockReason = getProjectTrackingLockReason(
                              project,
                              clients
                            );
                            const isLocked = !isRunning && Boolean(projectLockReason);
                            return (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isLocked) return;
                                  onStartTaskTimer(task);
                                }}
                                disabled={isRunning || isLocked}
                                aria-label={
                                  isLocked
                                    ? projectLockReason || 'Tracking locked'
                                    : `Start timer for ${task.title}`
                                }
                                title={
                                  isRunning
                                    ? 'Timer running'
                                    : isLocked
                                      ? projectLockReason || 'Project locked for tracking'
                                      : 'Start timer'
                                }
                                className={`w-7 h-7 inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                                  isRunning
                                    ? 'border-sky-500/40 dark:border-cadence-cyan/50 text-sky-600 dark:text-cadence-cyan bg-sky-500/10 dark:bg-cadence-cyan/15'
                                    : isLocked
                                      ? 'border-slate-200/70 dark:border-cadence-border/60 text-slate-300 dark:text-cadence-muted/40 bg-slate-100/80 dark:bg-cadence-panel/60 cursor-not-allowed'
                                      : 'border-slate-200 dark:border-cadence-border text-slate-400 dark:text-cadence-muted hover:text-white hover:bg-cadence-action hover:border-cadence-action'
                                }`}
                              >
                                <Play className="w-3 h-3 fill-current" />
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : recentSessions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-cadence-muted">
                No sessions logged for this period.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                {recentSessions.map((entry) => {
                  const project = projectMap.get(entry.projectId);
                  const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                  return (
                    <div
                      key={entry.id}
                      onContextMenu={(e) => {
                        if (!onOpenTaskQuadMenu) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTaskQuadMenu({
                          kind: 'timeEntry',
                          x: e.clientX,
                          y: e.clientY,
                          entryId: entry.id,
                        });
                      }}
                      title="Right-click for time log options"
                      className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-cadence-panel/60 transition-colors cursor-default"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-cadence-text truncate">
                          {entry.description || linkedTask?.title || 'Working session'}
                        </p>
                        <p className="text-[11.5px] font-mono text-slate-500 dark:text-cadence-muted truncate mt-0.5">
                          <span>{project?.name ?? 'Project'}</span>
                          <span className="mx-1.5" aria-hidden="true">
                            ·
                          </span>
                          <span>{formatShortDate(entry.dateKey)}</span>
                          {!entry.billable && (
                            <span className="ml-1.5 text-amber-600 dark:text-cadence-warning">
                              · Non-billable
                            </span>
                          )}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-[13px] font-semibold text-slate-900 dark:text-cadence-text shrink-0">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Compact Upcoming Deadlines (shown only when projects have deadlines or high priority) */}
          {priorityProjects.length > 0 && (
            <section className="cadence-glass-light rounded-[24px] overflow-hidden">
              <div className="px-5 py-3.5 bg-white/40 dark:bg-white/[0.04] border-b border-[#2B1B1E]/[0.08] dark:border-white/10 flex items-center justify-between gap-3">
                <h2 className="text-[13.5px] font-semibold text-slate-900 dark:text-cadence-text">
                  Deadlines &amp; Priority
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
                >
                  <span>Projects</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                {priorityProjects.map(({ project, deadlineMeta }) => (
                  <div
                    key={project.id}
                    onContextMenu={(e) => {
                      if (!onOpenTaskQuadMenu) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenTaskQuadMenu({
                        kind: 'project',
                        x: e.clientX,
                        y: e.clientY,
                        projectId: project.id,
                      });
                    }}
                    title="Right-click for project options"
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-cadence-panel/60 transition-colors cursor-default"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: project.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-cadence-text truncate">
                          {project.name}
                        </p>
                        <p className="text-[11.5px] text-slate-500 dark:text-cadence-muted truncate">
                          {project.client || 'Personal'}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {project.priority && (
                        <PriorityFlagLabel
                          priority={project.priority}
                          compact
                          prominent
                          tooltipAlign="right"
                        />
                      )}
                      {deadlineMeta && (
                        <span
                          className={`text-[11.5px] font-mono tabular-nums whitespace-nowrap ${
                            deadlineMeta.tone === 'overdue'
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : deadlineMeta.tone === 'soon'
                                ? 'text-amber-600 dark:text-cadence-warning font-semibold'
                                : 'text-slate-500 dark:text-cadence-muted'
                          }`}
                        >
                          {deadlineMeta.relativeLabel}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onFocusProject ? onFocusProject(project.id) : onNavigate('focus')
                        }
                        aria-label={`Focus on ${project.name}`}
                        title="Focus on project"
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-cadence-border text-slate-400 dark:text-cadence-muted hover:text-white hover:bg-cadence-action hover:border-cadence-action transition-colors shrink-0"
                      >
                        <Play className="w-3 h-3 fill-current" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
