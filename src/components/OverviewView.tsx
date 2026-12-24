import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Mail,
  Pause,
  Play,
  Plus,
  Square,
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
}

function KpiCornerReticles() {
  return (
    <>
      <span
        className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-500/40 dark:border-cadence-cyan/45"
        aria-hidden="true"
      />
      <span
        className="pointer-events-none absolute top-1.5 right-1.5 w-2 h-2 border-t border-r border-sky-500/40 dark:border-cadence-cyan/45"
        aria-hidden="true"
      />
      <span
        className="pointer-events-none absolute bottom-1.5 left-1.5 w-2 h-2 border-b border-l border-sky-500/40 dark:border-cadence-cyan/45"
        aria-hidden="true"
      />
      <span
        className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-500/40 dark:border-cadence-cyan/45"
        aria-hidden="true"
      />
    </>
  );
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

  if (dataLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 w-64 bg-slate-200/70 dark:bg-cadence-card rounded-lg" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="h-24 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
          <div className="h-24 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
          <div className="h-24 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
          <div className="h-24 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
          <div className="lg:col-span-5 h-72 bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl" />
        </div>
      </div>
    );
  }

  if (projects.length === 0 && timeEntries.length === 0) {
    return (
      <div className="bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl p-10 max-w-xl mx-auto mt-10 text-center">
        <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-sky-600 dark:text-cadence-cyan mb-2">
          02 · Operational Summary
        </p>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-cadence-text mb-2">
          Your workspace is ready
        </h2>
        <p className="text-sm text-slate-600 dark:text-cadence-muted leading-relaxed max-w-md mx-auto mb-7">
          Create your first project to organize tasks and track hours, or load a sample workspace to
          explore.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('focus')}
            className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create First Project</span>
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-border/40 border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <span>{seeding ? 'Loading...' : 'Load Sample Workspace'}</span>
          </button>
        </div>
      </div>
    );
  }

  const recentSessions = report.weekEntries.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* 1. Header: Operational Summary Title & Period Switcher */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/80 dark:border-cadence-border/80">
        <div className="min-w-0">
          <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-sky-600 dark:text-cadence-cyan mb-1">
            02 · Operational Summary
          </p>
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
                className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                style={{ backgroundColor: scopedProject.color }}
                aria-hidden="true"
              />
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text group-hover:text-sky-600 dark:group-hover:text-cadence-cyan transition-colors truncate">
                {scopedProject.name}
              </h1>
            </button>
          ) : (
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
              {selectedSidebarClient
                ? selectedSidebarClient.name
                : isUnassignedClientScope
                  ? 'Personal / Internal'
                  : 'Overview'}
            </h1>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] font-mono text-slate-500 dark:text-cadence-muted">
            {scopedProject && (
              <>
                <span className="text-slate-700 dark:text-cadence-text">
                  {scopedProject.client || 'Personal'}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            {!scopedProject && (selectedSidebarClient || isUnassignedClientScope) && (
              <>
                <span className="text-slate-700 dark:text-cadence-text">Client Scope</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{report.weekLabel}</span>
            {scopedDeadlineMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`tabular-nums ${
                    scopedDeadlineMeta.tone === 'overdue'
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : scopedDeadlineMeta.tone === 'soon'
                        ? 'text-amber-600 dark:text-cadence-warning font-medium'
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
                <span
                  className={`tabular-nums ${
                    scopedWeeklyCap.tone === 'red'
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : scopedWeeklyCap.tone === 'amber'
                        ? 'text-amber-600 dark:text-cadence-warning font-medium'
                        : ''
                  }`}
                >
                  Cap {scopedWeeklyCap.loggedHours.toFixed(1)}h / {scopedWeeklyCap.capHours}h
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">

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
              className="h-9 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-700 dark:text-cadence-warning bg-amber-50 dark:bg-cadence-warning/10 hover:bg-amber-100 dark:hover:bg-cadence-warning/20 border border-amber-200 dark:border-cadence-warning/35 rounded-lg transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>Check-In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenWrapUp}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan shrink-0" />
            <span>Wrap-Up</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Log Hours</span>
          </button>
        </div>
      </header>

      {/* Unified Filter Bar (same style and parameter system as Focus) */}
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
            className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]"
          >
            {report.weekLabel} ·{' '}
            <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
              {report.totalSeconds > 0 ? formatHoursMinutes(report.totalSeconds) : '0h'}
            </span>
          </span>
        }
      />

      {/* Active Timer Strip (only shown while tracking) */}
      {activeTimer && (
        <section className="bg-white dark:bg-cadence-card border border-sky-300/80 dark:border-cadence-cyan/45 border-l-[3px] border-l-sky-500 dark:border-l-cadence-cyan rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 no-print shadow-[0_0_20px_-8px_rgba(66,213,245,0.3)]">
          <div className="min-w-0">
            <p className="text-[12px] font-mono text-slate-500 dark:text-cadence-muted flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTimer.isPaused
                    ? 'bg-amber-500 dark:bg-cadence-warning'
                    : 'bg-sky-500 dark:bg-cadence-cyan animate-pulse'
                }`}
              />
              <span
                className={
                  activeTimer.isPaused
                    ? 'font-semibold text-amber-600 dark:text-cadence-warning'
                    : 'font-semibold text-sky-600 dark:text-cadence-cyan'
                }
              >
                {activeTimer.isPaused ? 'PAUSED' : 'TRACKING'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">
                {projectMap.get(activeTimer.projectId)?.name ?? 'General Work'}
              </span>
            </p>
            <p className="text-sm font-medium text-slate-900 dark:text-cadence-text truncate mt-0.5">
              {activeTimer.description || 'Working session'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="font-sans tabular-nums text-lg font-bold text-sky-700 dark:text-cadence-cyan pr-1">
              {formatTimerClock(elapsedSeconds)}
            </span>
            <button
              type="button"
              onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-cadence-text bg-slate-50 dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-border/50 border border-slate-200 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
            >
              {activeTimer.isPaused ? (
                <Play className="w-3.5 h-3.5" />
              ) : (
                <Pause className="w-3.5 h-3.5" />
              )}
              <span>{activeTimer.isPaused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => void stopAndSaveTimer()}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </section>
      )}

      {/* 2. Top Row: 4 Crisp KPI Telemetry Cards with Corner Reticle Ticks */}
      <section
        aria-label="Operational telemetry"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5"
      >
        {/* KPI 1: TODAY HOURS */}
        <div className="relative rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border p-4 sm:p-5">
          <KpiCornerReticles />
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
              Today Hours
            </p>
            {todayStats.isLiveInScope && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-sky-600 dark:text-cadence-cyan">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-cadence-cyan animate-pulse" />
                LIVE
              </span>
            )}
          </div>
          <p
            className={`mt-2 font-mono tabular-nums text-[26px] leading-none font-semibold tracking-tight ${
              todayStats.isLiveInScope
                ? 'text-sky-600 dark:text-cadence-cyan'
                : 'text-slate-900 dark:text-cadence-text'
            }`}
          >
            {formatDecimalHours(todayStats.seconds, 2)}
          </p>
          <p className="mt-2 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
            {formatHoursMinutes(todayStats.seconds)} · {todayStats.sessions}{' '}
            {todayStats.sessions === 1 ? 'session' : 'sessions'}
          </p>
        </div>

        {/* KPI 2: WEEKLY TARGET % */}
        <div className="relative rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border p-4 sm:p-5">
          <KpiCornerReticles />
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
              Weekly Target %
            </p>
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
              {weeklyTargetStats.targetHours}h cap
            </span>
          </div>
          <p
            className={`mt-2 font-mono tabular-nums text-[26px] leading-none font-semibold tracking-tight ${
              weeklyTargetStats.tone === 'red'
                ? 'text-red-600 dark:text-red-400'
                : weeklyTargetStats.tone === 'amber'
                  ? 'text-amber-600 dark:text-cadence-warning'
                  : weeklyTargetStats.tone === 'emerald'
                    ? 'text-emerald-600 dark:text-cadence-success'
                    : 'text-slate-900 dark:text-cadence-text'
            }`}
          >
            {weeklyTargetStats.percent}%
          </p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
              {weeklyTargetStats.loggedHours.toFixed(1)}h / {weeklyTargetStats.targetHours}h
            </span>
            <div className="w-16 h-1.5 rounded-full bg-slate-200/90 dark:bg-cadence-border/80 overflow-hidden shrink-0">
              <div
                className={`h-full rounded-full transition-all ${
                  weeklyTargetStats.tone === 'red'
                    ? 'bg-red-500'
                    : weeklyTargetStats.tone === 'amber'
                      ? 'bg-amber-500 dark:bg-cadence-warning'
                      : weeklyTargetStats.tone === 'emerald'
                        ? 'bg-emerald-500 dark:bg-cadence-success'
                        : 'bg-sky-500 dark:bg-cadence-cyan'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, weeklyTargetStats.percent))}%` }}
              />
            </div>
          </div>
        </div>

        {/* KPI 3: BILLABLE VALUE */}
        <div className="relative rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border p-4 sm:p-5">
          <KpiCornerReticles />
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
              Billable Value
            </p>
            <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-cadence-success">
              {report.billablePercent}% billable
            </span>
          </div>
          <p className="mt-2 font-mono tabular-nums text-[26px] leading-none font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
            {formatCurrency(report.billableAmount, 0)}
          </p>
          <p className="mt-2 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
            {formatHoursMinutes(report.billableSeconds)} · {report.deepWorkPercent}% deep work
          </p>
        </div>

        {/* KPI 4: ACTIVE PROJECTS (All Projects) or OPEN TASKS (Single Project) */}
        <div className="relative rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border p-4 sm:p-5">
          <KpiCornerReticles />
          {scopedProject ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
                  Open Tasks
                </p>
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    scopedTaskBreakdown.done > 0
                      ? 'text-emerald-600 dark:text-cadence-success'
                      : 'text-slate-400 dark:text-cadence-muted'
                  }`}
                >
                  {scopedTaskBreakdown.done} done
                </span>
              </div>
              <p className="mt-2 font-mono tabular-nums text-[26px] leading-none font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
                {scopedTaskBreakdown.open}
              </p>
              <p className="mt-2 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted truncate">
                {scopedTaskBreakdown.total === 0 ? (
                  'No tasks tracked yet'
                ) : (
                  <>
                    {scopedTaskBreakdown.inProgress} active · {scopedTaskBreakdown.review} review
                    {scopedTaskBreakdown.overdue > 0 && (
                      <>
                        {' · '}
                        <span className="text-red-500 dark:text-[#F87171] font-medium">
                          {scopedTaskBreakdown.overdue} overdue
                        </span>
                      </>
                    )}
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
                  Active Projects
                </p>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                  {report.completedTasks.length} done
                </span>
              </div>
              <p className="mt-2 font-mono tabular-nums text-[26px] leading-none font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
                {activeRunningProjectsCount}
              </p>
              <p className="mt-2 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {openTasks.length} priority {openTasks.length === 1 ? 'task' : 'tasks'} open
              </p>
            </>
          )}
        </div>
      </section>

      {/* 2.5. Privacy-Safe Work Concentration Telemetry */}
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

      {/* 3. Middle Row: Daily/Weekly Hours Chart (Cyan vs Misc Amber) + Compact Recent Sessions & Priority Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Hours Bar Chart + Project Allocation Breakdown */}
        <div className="lg:col-span-7 min-w-0 space-y-6">
          <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6">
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
                      stroke={isDark ? '#293746' : '#e2e8f0'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{
                        fill: isDark ? '#93A4B7' : '#64748b',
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
                        fill: isDark ? '#93A4B7' : '#64748b',
                        fontSize: 11.5,
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{
                        fill: isDark ? 'rgba(66, 213, 245, 0.08)' : 'rgba(148, 163, 184, 0.12)',
                      }}
                      contentStyle={{
                        backgroundColor: isDark ? '#111821' : '#ffffff',
                        borderColor: isDark ? '#293746' : '#e2e8f0',
                        color: isDark ? '#F0F5FA' : '#0f172a',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      }}
                      labelStyle={{ color: isDark ? '#F0F5FA' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#F0F5FA' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        name === 'projectHours' ? 'Active / Billable Projects' : 'Misc Hours',
                      ]}
                    />
                    <ReferenceLine
                      y={dailyGoalHours}
                      stroke={isDark ? '#334155' : '#cbd5e1'}
                      strokeWidth={1}
                      strokeDasharray="4 4"
                    />
                    <Bar
                      dataKey="projectHours"
                      stackId="hours"
                      fill="#42D5F5"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="miscHours"
                      stackId="hours"
                      fill="#F5B942"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-cadence-border/80 flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-cadence-cyan shrink-0" aria-hidden="true" />
                  <span>Active / Billable ({formatHoursMinutes(Math.max(0, report.totalSeconds - totalMiscSecondsInPeriod))})</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[2px] bg-cadence-warning shrink-0" aria-hidden="true" />
                  <span>Misc ({formatHoursMinutes(totalMiscSecondsInPeriod)})</span>
                </span>
              </div>
              <span>{dailyGoalHours}h daily target</span>
            </div>
          </section>

          {/* Project Allocation Breakdown (All Projects) or Status Breakdown (Single Project) */}
          <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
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
        <div className="lg:col-span-5 min-w-0 space-y-6">
          <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl">
            <div className="px-4 sm:px-5 py-3 rounded-t-xl bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-2">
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
            <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl">
              <div className="px-5 py-3.5 rounded-t-xl bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border flex items-center justify-between gap-3">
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
