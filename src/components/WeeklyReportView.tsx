import { useEffect, useMemo, useRef, useState } from 'react';
import { addMonths, addWeeks, addYears, subMonths, subWeeks, subYears } from 'date-fns';
import {
  Activity,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  GripVertical,
  Keyboard,
  MousePointer2,
  MousePointerClick,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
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
import {
  buildWeeklyCsv,
  buildWeeklyReport,
  getMonthBounds,
  getWeekBounds,
  projectMatchesClient,
  REPORT_PERIOD_OPTIONS,
  type ReportActivityFilter,
  type ReportArchivedEntriesFilter,
  type ReportBillableFilter,
  type ReportEntrySort,
  type ReportPeriodMode,
  type ReportProjectBillingFilter,
  type ReportProjectStatusFilter,
  type ReportTaskPriorityFilter,
  type ReportTaskStatusFilter,
} from '../lib/analytics';
import {
  formatCompactCount,
  formatCurrency,
  formatCursorDistance,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
} from '../lib/formatters';
import { WORK_TYPE_META, type TaskStatus, type WorkType } from '../types/models';
import { BeforeAfterChangeSheetView } from './BeforeAfterChangeSheetView';
import { PaginationBar } from './PaginationBar';

const REPORT_ENTRIES_PAGE_SIZE = 25;
const REPORT_COMPLETED_PAGE_SIZE = 15;
const REPORT_SNAPSHOTS_PAGE_SIZE = 10;

const TASK_STATUS_LABEL: Record<TaskStatus | 'unassigned', string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
  unassigned: 'General',
};

const BILLABLE_OPTIONS: Array<{ value: ReportBillableFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'billable', label: 'Billable' },
  { value: 'non_billable', label: 'Non-Billable' },
];

const ALL_WORK_TYPES: WorkType[] = ['deep_work', 'planning', 'meetings', 'admin'];

const WEEKDAY_OPTIONS: Array<{ day: number; label: string }> = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

type ReportSectionKey =
  | 'summary'
  | 'kpis'
  | 'insights'
  | 'hoursChart'
  | 'inputAnalytics'
  | 'projectsTable'
  | 'tasksTable'
  | 'entriesTable'
  | 'completedTasks';

const REPORT_SECTION_OPTIONS: Array<{ key: ReportSectionKey; label: string }> = [
  { key: 'summary', label: 'Executive Summary' },
  { key: 'kpis', label: 'KPI Cards' },
  { key: 'insights', label: 'Insights' },
  { key: 'hoursChart', label: 'Hours Chart' },
  { key: 'inputAnalytics', label: 'Input Analytics' },
  { key: 'projectsTable', label: 'Projects Table' },
  { key: 'tasksTable', label: 'Tasks Table' },
  { key: 'entriesTable', label: 'Detailed Entries' },
  { key: 'completedTasks', label: 'Completed To-dos' },
];

const DEFAULT_VISIBLE_SECTIONS: Record<ReportSectionKey, boolean> = {
  summary: true,
  kpis: true,
  insights: true,
  hoursChart: true,
  inputAnalytics: true,
  projectsTable: true,
  tasksTable: true,
  entriesTable: true,
  completedTasks: true,
};

interface WeeklyReportViewProps {
  selectedProjectId: string | 'all';
}

export function WeeklyReportView({ selectedProjectId }: WeeklyReportViewProps) {
  const { isDark } = useTheme();
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    weeklySnapshots,
    saveWeeklySnapshot,
    deleteWeeklySnapshot,
  } = useWorkspace();

  const isAllScope = selectedProjectId === 'all';
  const [reportSubTab, setReportSubTab] = useState<'productivity' | 'change_sheet'>('productivity');

  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [dateCursor, setDateCursor] = useState<Date>(() => new Date());
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );

  // Core & Customizable Report Filters
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [projectStatusFilter, setProjectStatusFilter] =
    useState<ReportProjectStatusFilter>('all');
  const [projectBillingFilter, setProjectBillingFilter] =
    useState<ReportProjectBillingFilter>('all');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[] | null>(null);
  const [taskDropdownOpen, setTaskDropdownOpen] = useState<boolean>(false);
  const taskDropdownRef = useRef<HTMLDivElement | null>(null);
  const [taskRangeSearch, setTaskRangeSearch] = useState<string>('');
  const [taskRangeOrder, setTaskRangeOrder] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('cadence_report_task_range_order_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [draggedRangeTaskId, setDraggedRangeTaskId] = useState<string | null>(null);
  const [dragOverRangeInfo, setDragOverRangeInfo] = useState<{
    id: string;
    position: 'above' | 'below';
  } | null>(null);
  const lastTaskCheckboxIdxRef = useRef<number | null>(null);
  const [selectedWorkTypes, setSelectedWorkTypes] = useState<WorkType[]>(ALL_WORK_TYPES);
  const [billableFilter, setBillableFilter] = useState<ReportBillableFilter>('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<ReportTaskStatusFilter>('all');
  const [taskPriorityFilter, setTaskPriorityFilter] =
    useState<ReportTaskPriorityFilter>('all');
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>(ALL_WEEKDAYS);
  const [minDurationMin, setMinDurationMin] = useState<string>('');
  const [maxDurationMin, setMaxDurationMin] = useState<string>('');
  const [archivedEntriesFilter, setArchivedEntriesFilter] =
    useState<ReportArchivedEntriesFilter>('exclude');
  const [activityFilter, setActivityFilter] = useState<ReportActivityFilter>('all');
  const [sortBy, setSortBy] = useState<ReportEntrySort>('newest');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showCustomFilters, setShowCustomFilters] = useState<boolean>(true);
  const [visibleSections, setVisibleSections] = useState<Record<ReportSectionKey, boolean>>(
    DEFAULT_VISIBLE_SECTIONS
  );

  const [chartMode, setChartMode] = useState<'category' | 'project'>('category');
  const [activityChartMetric, setActivityChartMetric] = useState<
    'all' | 'mouseMoves' | 'mouseClicks' | 'keyPresses'
  >('all');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotSavedMsg, setSnapshotSavedMsg] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [entriesPage, setEntriesPage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  const [snapshotsPage, setSnapshotsPage] = useState(1);

  useEffect(() => {
    setEntriesPage(1);
    setCompletedPage(1);
  }, [
    periodMode,
    dateCursor,
    customStart,
    customEnd,
    selectedProjectId,
    clientFilter,
    projectFilter,
    projectStatusFilter,
    projectBillingFilter,
    selectedTaskIds,
    selectedWorkTypes,
    billableFilter,
    taskStatusFilter,
    taskPriorityFilter,
    selectedWeekdays,
    minDurationMin,
    maxDurationMin,
    archivedEntriesFilter,
    activityFilter,
    sortBy,
    searchQuery,
  ]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const taskMap = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks]
  );

  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) ?? null : null;
  const effectiveClientId = isAllScope ? clientFilter : 'all';
  const effectiveProjectId = isAllScope ? projectFilter : selectedProjectId;

  const hasUnassignedClientProjects = useMemo(
    () => projects.some((p) => projectMatchesClient(p, '__unassigned__', clients)),
    [projects, clients]
  );

  // Cascade: Available projects narrow by selected Client, Project Status, and Billing Model
  const availableProjects = useMemo(() => {
    return projects.filter((p) => {
      if (clientFilter !== 'all' && !projectMatchesClient(p, clientFilter, clients)) {
        return false;
      }
      if (projectStatusFilter === 'completed' && !p.completed) {
        return false;
      }
      if (projectStatusFilter === 'archived' && p.status !== 'archived') {
        return false;
      }
      if (projectStatusFilter === 'active' && (p.status !== 'active' || p.completed)) {
        return false;
      }
      if (projectBillingFilter !== 'all' && p.billingType !== projectBillingFilter) {
        return false;
      }
      return true;
    });
  }, [projects, clientFilter, projectStatusFilter, projectBillingFilter, clients]);

  // Cascade: Available tasks / to-dos narrow by selected Client & Project
  const availableTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (effectiveProjectId !== 'all') {
        return t.projectId === effectiveProjectId;
      }
      if (effectiveClientId !== 'all') {
        const proj = projectMap.get(t.projectId);
        return projectMatchesClient(proj, effectiveClientId, clients);
      }
      return true;
    });
  }, [tasks, effectiveProjectId, effectiveClientId, projectMap, clients]);

  // Keep dependent filters valid when parent selection changes
  useEffect(() => {
    if (
      projectFilter !== 'all' &&
      !availableProjects.some((p) => p.id === projectFilter)
    ) {
      setProjectFilter('all');
    }
  }, [availableProjects, projectFilter]);

  const allSelectableTaskKeys = useMemo(
    () => ['__unassigned__', ...availableTasks.map((t) => t.id)],
    [availableTasks]
  );

  const visibleTaskRangeItems = useMemo(() => {
    const q = taskRangeSearch.trim().toLowerCase();
    const orderIdxMap = new Map(taskRangeOrder.map((id, idx) => [id, idx]));
    const items: Array<{ id: string; title: string; subtitle?: string; status?: TaskStatus }> = [
      { id: '__unassigned__', title: 'General / No Linked Task' },
      ...availableTasks.map((t) => {
        const p = projectMap.get(t.projectId);
        return {
          id: t.id,
          title: t.title,
          subtitle: effectiveProjectId === 'all' && p ? p.name : undefined,
          status: t.status,
        };
      }),
    ];
    items.sort((a, b) => {
      const ia = orderIdxMap.get(a.id);
      const ib = orderIdxMap.get(b.id);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return 0;
    });
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.subtitle || '').toLowerCase().includes(q)
    );
  }, [availableTasks, projectMap, effectiveProjectId, taskRangeSearch, taskRangeOrder]);

  const handleReorderReportTask = (
    sourceId: string,
    targetId: string,
    position: 'above' | 'below'
  ) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const baseIds = visibleTaskRangeItems.map((i) => i.id);
    const existingExtras = taskRangeOrder.filter((id) => !baseIds.includes(id));
    const currentOrder = [...baseIds, ...existingExtras];
    const fromIdx = currentOrder.indexOf(sourceId);
    const toIdx = currentOrder.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextOrder = [...currentOrder];
    nextOrder.splice(fromIdx, 1);
    const updatedTargetIdx = nextOrder.indexOf(targetId);
    const insertIdx = position === 'below' ? updatedTargetIdx + 1 : updatedTargetIdx;
    nextOrder.splice(insertIdx, 0, sourceId);

    setTaskRangeOrder(nextOrder);
    try {
      window.localStorage.setItem('cadence_report_task_range_order_v1', JSON.stringify(nextOrder));
    } catch {
      // Ignore storage quota errors
    }
    lastTaskCheckboxIdxRef.current = null;
  };

  // Close Select Tasks dropdown on outside click or Escape
  useEffect(() => {
    if (!taskDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (taskDropdownRef.current && !taskDropdownRef.current.contains(e.target as Node)) {
        setTaskDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTaskDropdownOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [taskDropdownOpen]);

  // Whenever project or client scope changes, select all tasks in that project by default
  useEffect(() => {
    setSelectedTaskIds(null);
    setTaskRangeSearch('');
    setTaskDropdownOpen(false);
    lastTaskCheckboxIdxRef.current = null;
  }, [effectiveProjectId, effectiveClientId]);

  // Keep dependent task range selections valid when task list updates
  useEffect(() => {
    lastTaskCheckboxIdxRef.current = null;
    setSelectedTaskIds((prev) => {
      if (prev === null) return null;
      const validSet = new Set(allSelectableTaskKeys);
      const filtered = prev.filter((id) => validSet.has(id));
      if (filtered.length === allSelectableTaskKeys.length) return null;
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [allSelectableTaskKeys]);

  const effectiveSelectedTaskSet = useMemo(() => {
    if (selectedTaskIds === null) return new Set(allSelectableTaskKeys);
    return new Set(selectedTaskIds);
  }, [selectedTaskIds, allSelectableTaskKeys]);

  const handleToggleReportTask = (taskKey: string, visibleIdx: number, shiftKey: boolean) => {
    const currentlyChecked = effectiveSelectedTaskSet.has(taskKey);
    const nextChecked = !currentlyChecked;

    const applyIds = (nextSet: Set<string>): string[] | null => {
      if (
        nextSet.size >= allSelectableTaskKeys.length &&
        allSelectableTaskKeys.every((k) => nextSet.has(k))
      ) {
        return null;
      }
      return Array.from(nextSet);
    };

    if (shiftKey && lastTaskCheckboxIdxRef.current !== null) {
      const start = Math.min(lastTaskCheckboxIdxRef.current, visibleIdx);
      const end = Math.max(lastTaskCheckboxIdxRef.current, visibleIdx);
      const rangeKeys = visibleTaskRangeItems.slice(start, end + 1).map((item) => item.id);
      setSelectedTaskIds((prev) => {
        const baseSet = new Set(prev === null ? allSelectableTaskKeys : prev);
        for (const k of rangeKeys) {
          if (nextChecked) {
            baseSet.add(k);
          } else {
            baseSet.delete(k);
          }
        }
        return applyIds(baseSet);
      });
    } else {
      setSelectedTaskIds((prev) => {
        const baseSet = new Set(prev === null ? allSelectableTaskKeys : prev);
        if (nextChecked) {
          baseSet.add(taskKey);
        } else {
          baseSet.delete(taskKey);
        }
        return applyIds(baseSet);
      });
    }

    lastTaskCheckboxIdxRef.current = visibleIdx;
  };

  const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin) : null;
  const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin) : null;

  const report = useMemo(
    () =>
      buildWeeklyReport(dateCursor, timeEntries, tasks, projects, settings, {
        periodMode,
        customStart,
        customEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        projectStatus: projectStatusFilter,
        projectBillingType: projectBillingFilter,
        taskIds: selectedTaskIds,
        workTypes: selectedWorkTypes,
        billable: billableFilter,
        taskStatus: taskStatusFilter,
        taskPriority: taskPriorityFilter,
        weekdays: selectedWeekdays,
        minDurationMinutes: parsedMinDur,
        maxDurationMinutes: parsedMaxDur,
        archivedEntries: archivedEntriesFilter,
        activityFilter,
        sortBy,
        searchQuery,
        clients,
      }),
    [
      dateCursor,
      timeEntries,
      tasks,
      projects,
      settings,
      periodMode,
      customStart,
      customEnd,
      effectiveClientId,
      effectiveProjectId,
      projectStatusFilter,
      projectBillingFilter,
      selectedTaskIds,
      selectedWorkTypes,
      billableFilter,
      taskStatusFilter,
      taskPriorityFilter,
      selectedWeekdays,
      parsedMinDur,
      parsedMaxDur,
      archivedEntriesFilter,
      activityFilter,
      sortBy,
      searchQuery,
      clients,
    ]
  );

  const customFilterCount = useMemo(() => {
    let count = 0;
    if (projectStatusFilter !== 'all') count += 1;
    if (projectBillingFilter !== 'all') count += 1;
    if (selectedTaskIds !== null) count += 1;
    if (taskStatusFilter !== 'all') count += 1;
    if (taskPriorityFilter !== 'all') count += 1;
    if (selectedWorkTypes.length !== ALL_WORK_TYPES.length) count += 1;
    if (selectedWeekdays.length !== ALL_WEEKDAYS.length) count += 1;
    if (minDurationMin.trim() || maxDurationMin.trim()) count += 1;
    if (archivedEntriesFilter !== 'exclude') count += 1;
    if (activityFilter !== 'all') count += 1;
    if (sortBy !== 'newest') count += 1;
    return count;
  }, [
    projectStatusFilter,
    projectBillingFilter,
    selectedTaskIds,
    taskStatusFilter,
    taskPriorityFilter,
    selectedWorkTypes.length,
    selectedWeekdays.length,
    minDurationMin,
    maxDurationMin,
    archivedEntriesFilter,
    activityFilter,
    sortBy,
  ]);

  const hasActiveFilters =
    periodMode !== 'week' ||
    (isAllScope && (clientFilter !== 'all' || projectFilter !== 'all')) ||
    billableFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    customFilterCount > 0;

  const resetAllFilters = () => {
    setPeriodMode('week');
    setDateCursor(new Date());
    if (isAllScope) {
      setClientFilter('all');
      setProjectFilter('all');
    }
    setProjectStatusFilter('all');
    setProjectBillingFilter('all');
    setSelectedTaskIds(null);
    setTaskRangeSearch('');
    setSelectedWorkTypes(ALL_WORK_TYPES);
    setBillableFilter('all');
    setTaskStatusFilter('all');
    setTaskPriorityFilter('all');
    setSelectedWeekdays(ALL_WEEKDAYS);
    setMinDurationMin('');
    setMaxDurationMin('');
    setArchivedEntriesFilter('exclude');
    setActivityFilter('all');
    setSortBy('newest');
    setSearchQuery('');
  };

  const toggleWorkType = (wt: WorkType) => {
    setSelectedWorkTypes((prev) => {
      if (prev.includes(wt)) {
        // Keep at least one selected
        return prev.length > 1 ? prev.filter((item) => item !== wt) : prev;
      }
      return [...prev, wt];
    });
  };

  const toggleWeekday = (day: number) => {
    setSelectedWeekdays((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((item) => item !== day) : prev;
      }
      return [...prev, day];
    });
  };

  const toggleSectionVisibility = (key: ReportSectionKey) => {
    setVisibleSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Flatten daily data for Recharts when stacking by project
  const projectChartSeries = useMemo(() => {
    return report.dailySeries.map((day) => {
      const row: Record<string, string | number> = {
        dayLabel: day.dayLabel,
        fullLabel: day.fullLabel,
      };
      for (const alloc of report.projectAllocations) {
        row[alloc.projectId] = day.byProject[alloc.projectId] ?? 0;
      }
      return row;
    });
  }, [report.dailySeries, report.projectAllocations]);

  const handleCopySummary = async () => {
    const scopeName = scopedProject
      ? `${scopedProject.client ? `${scopedProject.client} · ` : ''}${scopedProject.name}`
      : report.activeFilterSummary.length > 0
        ? report.activeFilterSummary.join(' · ')
        : 'All Projects';

    const nonBillPct = report.totalSeconds > 0 ? Math.max(0, 100 - report.billablePercent) : 0;

    const lines = [
      `Cadence Report — ${report.weekLabel}`,
      `Scope: ${scopeName}`,
      `Total Hours: ${formatHoursMinutes(report.totalSeconds)} (${formatDecimalHours(report.totalSeconds)}) across ${report.sessionCount} ${report.sessionCount === 1 ? 'session' : 'sessions'}`,
      `Billable: ${formatHoursMinutes(report.billableSeconds)} (${report.billablePercent}%) · Value: ${formatCurrency(report.billableAmount, 2)}`,
      `Non-Billable: ${formatHoursMinutes(report.nonBillableSeconds)} (${nonBillPct}%)`,
      `Deep Work: ${report.deepWorkPercent}% (${formatHoursMinutes(report.deepWorkSeconds)})`,
      '',
      'By Project:',
      ...(report.projectAllocations.length > 0
        ? report.projectAllocations.map((p) => {
            const nonBill = Math.max(0, p.seconds - p.billableSeconds);
            return `- ${p.client ? `${p.client} · ` : ''}${p.name}: ${formatDecimalHours(p.seconds)} total (Billable ${formatDecimalHours(p.billableSeconds)}, Non-billable ${formatDecimalHours(nonBill)}, Value ${formatCurrency(p.billableAmount, 2)})`;
          })
        : ['- No logged hours for this selection.']),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Ignore if clipboard access is blocked
    }
  };

  const handleExportCsv = () => {
    const csv = buildWeeklyCsv(report, projects, tasks);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const scopeSlug = report.isFiltered ? '-filtered' : '';
    const dateSlug =
      periodMode === 'all' ? 'all-time' : `${report.weekStart}-to-${report.weekEnd}`;
    a.download = `cadence-report-${dateSlug}${scopeSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSaveSnapshot = async () => {
    setSavingSnapshot(true);
    try {
      await saveWeeklySnapshot({
        weekStart: report.weekStart,
        weekEnd: report.weekEnd,
        totalSeconds: report.totalSeconds,
        deepWorkSeconds: report.deepWorkSeconds,
        billableSeconds: report.billableSeconds,
        billableAmount: report.billableAmount,
        tasksCompleted: report.completedTasks.length,
        targetHours: report.targetHours,
        summaryNote: report.executiveSummary,
      });
      setSnapshotSavedMsg(true);
      window.setTimeout(() => setSnapshotSavedMsg(false), 3000);
    } finally {
      setSavingSnapshot(false);
    }
  };

  const isNavigablePeriod =
    periodMode === 'week' || periodMode === 'month' || periodMode === 'year';

  const isCurrentPeriod = useMemo(() => {
    const now = new Date();
    if (periodMode === 'week') {
      const nowBounds = getWeekBounds(now, settings?.workweekStart ?? 'monday');
      return nowBounds.startKey === report.weekStart;
    }
    if (periodMode === 'month') {
      const nowBounds = getMonthBounds(now);
      return nowBounds.startKey === report.weekStart;
    }
    if (periodMode === 'year') {
      return dateCursor.getFullYear() === now.getFullYear();
    }
    return false;
  }, [periodMode, report.weekStart, settings?.workweekStart, dateCursor]);

  const periodOptionLabel =
    REPORT_PERIOD_OPTIONS.find((p) => p.value === periodMode)?.label ?? 'Selected Range';

  const isMonthlyChart = periodMode === 'year' || report.periodDays > 62;

  const allocationRateMap = useMemo(
    () => new Map(report.projectAllocations.map((a) => [a.projectId, a.hourlyRate])),
    [report.projectAllocations]
  );

  const tasksWithCapturesCount = useMemo(
    () => tasks.filter((t) => Boolean(t.beforeImagePath || t.afterImagePath)).length,
    [tasks]
  );

  return (
    <div className="space-y-6 print-full">
      {/* Reports Section Switcher: Productivity Report vs Before & After Change Sheet */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div
          role="tablist"
          aria-label="Reports section mode"
          className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={reportSubTab === 'productivity'}
            onClick={() => setReportSubTab('productivity')}
            className={`h-8 px-3.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
              reportSubTab === 'productivity'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Productivity &amp; Billing Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportSubTab === 'change_sheet'}
            onClick={() => setReportSubTab('change_sheet')}
            className={`h-8 px-3.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-2 ${
              reportSubTab === 'change_sheet'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>Before &amp; After Change Sheet</span>
            {tasksWithCapturesCount > 0 && (
              <span className="font-mono tabular-nums text-[11.5px] text-blue-600 dark:text-blue-400">
                ({tasksWithCapturesCount})
              </span>
            )}
          </button>
        </div>
      </div>

      {reportSubTab === 'change_sheet' ? (
        <BeforeAfterChangeSheetView selectedProjectId={selectedProjectId} />
      ) : (
        <>
      {/* Report Header, Overview-Style Filter Bar & Full Custom Filter Studio */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="min-w-0">
            {!isAllScope && scopedProject ? (
              <div className="inline-flex items-center gap-2 text-[12.5px] font-medium text-slate-600 dark:text-[#CBD5E1] mb-1">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: scopedProject.color }}
                  aria-hidden="true"
                />
                <span>
                  {scopedProject.client ? `${scopedProject.client} › ` : ''}
                  {scopedProject.name}
                </span>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-slate-500 dark:text-[#94A3B8]">
                  {periodOptionLabel} Report
                </span>
              </div>
            ) : (
              <p className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
                {report.isFiltered
                  ? 'Custom Filtered Productivity & Billing Report'
                  : `${periodOptionLabel} Productivity & Billing Report`}
                {settings?.displayName ? ` · ${settings.displayName}` : ''}
              </p>
            )}
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F1F5F9] mt-1">
              {report.weekLabel}
            </h2>
            {report.isFiltered && (
              <p className="text-[12.5px] text-blue-700 dark:text-blue-400 font-medium mt-1.5">
                Active Scope: {report.activeFilterSummary.join(' · ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              {copiedSummary ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8]" />
              )}
              <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={report.weekEntries.length === 0}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>

            <button
              type="button"
              disabled={savingSnapshot || report.totalSeconds === 0}
              onClick={() => void handleSaveSnapshot()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              {snapshotSavedMsg ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Saved
                </>
              ) : (
                <>
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Row 1: Primary Overview-Style Filter Bar */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4 no-print">
          <div className="flex flex-wrap items-center gap-3">
            {/* Date Range Dropdown (same 10 presets as Overview) */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="report-period-select"
                className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8] whitespace-nowrap"
              >
                Date Range
              </label>
              <select
                id="report-period-select"
                value={periodMode}
                onChange={(e) => {
                  const next = e.target.value as ReportPeriodMode;
                  setPeriodMode(next);
                  setDateCursor(new Date());
                }}
                className="h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                {REPORT_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Previous / Current / Next Period Stepper for Week, Month, Year */}
            {isNavigablePeriod && (
              <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 overflow-hidden">
                <button
                  type="button"
                  onClick={() =>
                    setDateCursor((d) =>
                      periodMode === 'week'
                        ? subWeeks(d, 1)
                        : periodMode === 'month'
                          ? subMonths(d, 1)
                          : subYears(d, 1)
                    )
                  }
                  aria-label={`Previous ${periodMode}`}
                  className="h-9 px-2.5 text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDateCursor(new Date())}
                  disabled={isCurrentPeriod}
                  className="h-9 px-3 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] hover:bg-slate-100 dark:hover:bg-slate-800 border-x border-slate-200 dark:border-slate-700 disabled:text-slate-400 dark:disabled:text-slate-500 whitespace-nowrap"
                >
                  Current
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDateCursor((d) =>
                      periodMode === 'week'
                        ? addWeeks(d, 1)
                        : periodMode === 'month'
                          ? addMonths(d, 1)
                          : addYears(d, 1)
                    )
                  }
                  aria-label={`Next ${periodMode}`}
                  className="h-9 px-2.5 text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Custom Date Inputs */}
            {periodMode === 'custom' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label="Report start date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-9 px-2.5 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
                <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">to</span>
                <input
                  type="date"
                  aria-label="Report end date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-9 px-2.5 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {/* 1-Click Billable / Non-Billable Segmented Filter (same as Overview) */}
            <div
              role="group"
              aria-label="Filter by billing type"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              {BILLABLE_OPTIONS.map((opt) => {
                const active = billableFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setBillableFilter(opt.value)}
                    aria-pressed={active}
                    className={`h-8 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-[#F1F5F9] shadow-xs'
                        : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Client & Project filters (when in All Projects view) */}
            {isAllScope && (
              <>
                <select
                  aria-label="Filter by client"
                  value={clientFilter}
                  onChange={(e) => setClientFilter(e.target.value)}
                  className="h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 max-w-[190px]"
                >
                  <option value="all">All Clients ({clients.length})</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.archived ? ' (Archived)' : ''}
                    </option>
                  ))}
                  {hasUnassignedClientProjects && (
                    <option value="__unassigned__">Other / Unassigned</option>
                  )}
                </select>

                <select
                  aria-label="Filter by project"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  className="h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 max-w-[210px]"
                >
                  <option value="all">All Projects ({availableProjects.length})</option>
                  {availableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                      {p.name}
                      {p.status === 'archived' ? ' (Archived)' : ''}
                    </option>
                  ))}
                </select>
              </>
            )}

            {/* Keyword Search */}
            <div className="relative flex-1 min-w-[170px] max-w-[260px]">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="report-filter-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search descriptions, tasks..."
                aria-label="Search report entries"
                className="w-full h-9 pl-8 pr-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Toggle Custom Filters Studio */}
            <button
              type="button"
              onClick={() => setShowCustomFilters((v) => !v)}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>
                Custom Filters{customFilterCount > 0 ? ` (${customFilterCount})` : ''}
              </span>
              {showCustomFilters ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="h-9 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset All</span>
              </button>
            )}
          </div>

          {/* Row 2: Full Customizable Filters & Print/PDF Section Studio */}
          {showCustomFilters && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-5 space-y-5">
              {/* Detailed Dropdown & Numeric Filters Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Select Tasks Dropdown Trigger + Popover */}
                <div ref={taskDropdownRef} className="relative">
                  <span className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5">
                    Select Tasks
                  </span>
                  <button
                    type="button"
                    aria-expanded={taskDropdownOpen}
                    aria-haspopup="listbox"
                    onClick={() => setTaskDropdownOpen((v) => !v)}
                    className="w-full h-9 px-2.5 flex items-center justify-between gap-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 rounded-lg focus:outline-none focus:border-blue-500 transition-colors text-left"
                  >
                    <span className="truncate">
                      {selectedTaskIds === null
                        ? `All Tasks (${allSelectableTaskKeys.length})`
                        : selectedTaskIds.length === 0
                          ? 'No Tasks Selected'
                          : selectedTaskIds.length === 1
                            ? visibleTaskRangeItems.find((i) => i.id === selectedTaskIds[0])?.title ||
                              '1 Task Selected'
                            : `${selectedTaskIds.length} of ${allSelectableTaskKeys.length} Selected`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                        taskDropdownOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {taskDropdownOpen && (
                    <div className="absolute left-0 mt-1.5 z-40 w-full sm:w-[400px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl shadow-slate-950/25 dark:shadow-black/60 overflow-hidden">
                      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {effectiveSelectedTaskSet.size}/{allSelectableTaskKeys.length} checked
                          </span>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setSelectedTaskIds(null)}
                              disabled={selectedTaskIds === null}
                              className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                            >
                              Select All
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedTaskIds([])}
                              disabled={effectiveSelectedTaskSet.size === 0}
                              className="font-medium text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] disabled:opacity-40 whitespace-nowrap"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        {allSelectableTaskKeys.length > 5 && (
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={taskRangeSearch}
                              onChange={(e) => setTaskRangeSearch(e.target.value)}
                              placeholder="Search tasks..."
                              aria-label="Filter task checkboxes"
                              className="w-full h-8 pl-8 pr-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        )}
                      </div>

                      {visibleTaskRangeItems.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 px-4 py-5 text-center">
                          No tasks match "{taskRangeSearch.trim()}".
                        </p>
                      ) : (
                        <div className="max-h-60 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
                          {visibleTaskRangeItems.map((item, idx) => {
                            const checked = effectiveSelectedTaskSet.has(item.id);
                            const isDragging = draggedRangeTaskId === item.id;
                            const dropIndicatorClass =
                              dragOverRangeInfo?.id === item.id &&
                              draggedRangeTaskId &&
                              draggedRangeTaskId !== item.id
                                ? dragOverRangeInfo.position === 'above'
                                  ? 'border-t-2 border-t-blue-500'
                                  : 'border-b-2 border-b-blue-500'
                                : '';

                            return (
                              <div
                                key={item.id}
                                draggable
                                onDragStart={(e) => {
                                  setDraggedRangeTaskId(item.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', item.id);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  if (!draggedRangeTaskId || draggedRangeTaskId === item.id) return;
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const pos =
                                    e.clientY - rect.top > rect.height / 2 ? 'below' : 'above';
                                  if (
                                    dragOverRangeInfo?.id !== item.id ||
                                    dragOverRangeInfo.position !== pos
                                  ) {
                                    setDragOverRangeInfo({ id: item.id, position: pos });
                                  }
                                }}
                                onDragLeave={(e) => {
                                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                    setDragOverRangeInfo((prev) =>
                                      prev?.id === item.id ? null : prev
                                    );
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  const sourceId =
                                    draggedRangeTaskId || e.dataTransfer.getData('text/plain');
                                  const pos =
                                    dragOverRangeInfo?.id === item.id
                                      ? dragOverRangeInfo.position
                                      : 'above';
                                  setDraggedRangeTaskId(null);
                                  setDragOverRangeInfo(null);
                                  if (sourceId && sourceId !== item.id) {
                                    handleReorderReportTask(sourceId, item.id, pos);
                                  }
                                }}
                                onDragEnd={() => {
                                  setDraggedRangeTaskId(null);
                                  setDragOverRangeInfo(null);
                                }}
                                onClick={(e) => {
                                  e.preventDefault();
                                  handleToggleReportTask(item.id, idx, e.shiftKey);
                                }}
                                className={`flex items-center gap-2.5 px-3 py-2 text-[13px] cursor-pointer select-none transition-colors ${dropIndicatorClass} ${
                                  isDragging
                                    ? 'opacity-45 bg-blue-50 dark:bg-blue-950/40'
                                    : checked
                                      ? 'bg-blue-50/70 dark:bg-blue-950/35 text-slate-900 dark:text-[#F1F5F9]'
                                      : 'text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100/80 dark:hover:bg-slate-800/60'
                                }`}
                              >
                                <span
                                  title="Drag up or down to reorder"
                                  className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <GripVertical className="w-3.5 h-3.5" />
                                </span>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  readOnly
                                  tabIndex={0}
                                  onKeyDown={(e) => {
                                    if (e.key === ' ' || e.key === 'Enter') {
                                      e.preventDefault();
                                      handleToggleReportTask(item.id, idx, e.shiftKey);
                                    }
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500 shrink-0 pointer-events-none"
                                />
                                <span className="truncate min-w-0 flex-1">
                                  {item.subtitle ? (
                                    <>
                                      <span className="text-slate-400 dark:text-slate-500">
                                        {item.subtitle} ·{' '}
                                      </span>
                                      {item.title}
                                    </>
                                  ) : (
                                    item.title
                                  )}
                                </span>
                                {item.status && (
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                                    {TASK_STATUS_LABEL[item.status]}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-2 text-[11.5px] text-slate-400 dark:text-slate-500">
                        <span>Drag to reorder · Shift+click for range</span>
                        <button
                          type="button"
                          onClick={() => setTaskDropdownOpen(false)}
                          className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* To-do Status */}
                <div>
                  <label
                    htmlFor="report-filter-task-status"
                    className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    To-do Status
                  </label>
                  <select
                    id="report-filter-task-status"
                    value={taskStatusFilter}
                    onChange={(e) => setTaskStatusFilter(e.target.value as ReportTaskStatusFilter)}
                    className="w-full h-9 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Statuses</option>
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="done">Done</option>
                  </select>
                </div>

                {/* To-do Priority */}
                <div>
                  <label
                    htmlFor="report-filter-task-priority"
                    className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    To-do Priority
                  </label>
                  <select
                    id="report-filter-task-priority"
                    value={taskPriorityFilter}
                    onChange={(e) =>
                      setTaskPriorityFilter(e.target.value as ReportTaskPriorityFilter)
                    }
                    className="w-full h-9 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Priorities</option>
                    <option value="high">High Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>

                {/* Project Status */}
                <div>
                  <label
                    htmlFor="report-filter-proj-status"
                    className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    Project Status
                  </label>
                  <select
                    id="report-filter-proj-status"
                    value={projectStatusFilter}
                    onChange={(e) =>
                      setProjectStatusFilter(e.target.value as ReportProjectStatusFilter)
                    }
                    className="w-full h-9 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Projects (Running + Completed + Archived)</option>
                    <option value="active">Running Projects Only</option>
                    <option value="completed">Completed Projects Only</option>
                    <option value="archived">Archived Projects Only</option>
                  </select>
                </div>

                {/* Project Billing Model */}
                <div>
                  <label
                    htmlFor="report-filter-proj-billing"
                    className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    Project Billing Model
                  </label>
                  <select
                    id="report-filter-proj-billing"
                    value={projectBillingFilter}
                    onChange={(e) =>
                      setProjectBillingFilter(e.target.value as ReportProjectBillingFilter)
                    }
                    className="w-full h-9 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Billing Models</option>
                    <option value="hourly">Hourly Projects</option>
                    <option value="fixed">Fixed-Price Projects</option>
                  </select>
                </div>

                {/* Session Duration Min / Max (minutes) */}
                <div>
                  <label className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5">
                    Session Duration (min)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      step={5}
                      value={minDurationMin}
                      onChange={(e) => setMinDurationMin(e.target.value)}
                      placeholder="Min"
                      aria-label="Minimum session duration in minutes"
                      className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                    <span className="text-[12.5px] text-slate-400">–</span>
                    <input
                      type="number"
                      min={0}
                      step={5}
                      value={maxDurationMin}
                      onChange={(e) => setMaxDurationMin(e.target.value)}
                      placeholder="Max"
                      aria-label="Maximum session duration in minutes"
                      className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Input Activity Threshold */}
                <div>
                  <label
                    htmlFor="report-filter-activity"
                    className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                  >
                    Input Activity
                  </label>
                  <select
                    id="report-filter-activity"
                    value={activityFilter}
                    onChange={(e) => setActivityFilter(e.target.value as ReportActivityFilter)}
                    className="w-full h-9 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Sessions</option>
                    <option value="with_activity">With Activity Recorded</option>
                    <option value="active_50">Active Input ≥ 50%</option>
                    <option value="active_80">Active Input ≥ 80%</option>
                  </select>
                </div>

                {/* Archived Logs + Sort Order */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="report-filter-archived"
                      className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                    >
                      Archived Logs
                    </label>
                    <select
                      id="report-filter-archived"
                      value={archivedEntriesFilter}
                      onChange={(e) =>
                        setArchivedEntriesFilter(e.target.value as ReportArchivedEntriesFilter)
                      }
                      className="w-full h-9 px-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                    >
                      <option value="exclude">Exclude</option>
                      <option value="include">Include</option>
                      <option value="only">Only</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="report-filter-sort"
                      className="block text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8] mb-1.5"
                    >
                      Sort Entries
                    </label>
                    <select
                      id="report-filter-sort"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as ReportEntrySort)}
                      className="w-full h-9 px-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                    >
                      <option value="newest">Newest</option>
                      <option value="oldest">Oldest</option>
                      <option value="longest">Longest</option>
                      <option value="shortest">Shortest</option>
                      <option value="value_desc">Top Value</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Multi-Select Categories & Multi-Select Days of Week */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-200/80 dark:border-slate-800">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                      Work Categories (Multi-Select)
                    </span>
                    {selectedWorkTypes.length < ALL_WORK_TYPES.length && (
                      <button
                        type="button"
                        onClick={() => setSelectedWorkTypes(ALL_WORK_TYPES)}
                        className="text-[12.5px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Select all
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {ALL_WORK_TYPES.map((wt) => {
                      const active = selectedWorkTypes.includes(wt);
                      return (
                        <button
                          key={wt}
                          type="button"
                          onClick={() => toggleWorkType(wt)}
                          aria-pressed={active}
                          className={`h-8 px-3 inline-flex items-center gap-2 rounded-lg border text-sm font-medium transition-colors ${
                            active
                              ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-[#F1F5F9]'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-[2px] shrink-0"
                            style={{ backgroundColor: WORK_TYPE_META[wt].color }}
                            aria-hidden="true"
                          />
                          <span>{WORK_TYPE_META[wt].shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                      Days of Week
                    </span>
                    <div className="flex items-center gap-2.5 text-[12.5px]">
                      <button
                        type="button"
                        onClick={() => setSelectedWeekdays(ALL_WEEKDAYS)}
                        className="text-slate-500 dark:text-[#94A3B8] hover:text-blue-500 dark:hover:text-blue-400 font-medium"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedWeekdays([1, 2, 3, 4, 5])}
                        className="text-slate-500 dark:text-[#94A3B8] hover:text-blue-500 dark:hover:text-blue-400 font-medium"
                      >
                        Weekdays
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedWeekdays([6, 0])}
                        className="text-slate-500 dark:text-[#94A3B8] hover:text-blue-500 dark:hover:text-blue-400 font-medium"
                      >
                        Weekends
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {WEEKDAY_OPTIONS.map((opt) => {
                      const active = selectedWeekdays.includes(opt.day);
                      return (
                        <button
                          key={opt.day}
                          type="button"
                          onClick={() => toggleWeekday(opt.day)}
                          aria-pressed={active}
                          className={`h-8 px-2.5 rounded-lg border text-sm font-medium transition-colors ${
                            active
                              ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-[#F1F5F9]'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Customizable Report Sections (Applies to Screen & Print/PDF) */}
              <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[12.5px] font-medium text-slate-600 dark:text-[#94A3B8]">
                    Included Report Sections (Screen &amp; Print / PDF)
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleSections(DEFAULT_VISIBLE_SECTIONS)}
                    className="text-[12.5px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Show all
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {REPORT_SECTION_OPTIONS.map((sec) => (
                    <label
                      key={sec.key}
                      className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-[#CBD5E1] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={visibleSections[sec.key]}
                        onChange={() => toggleSectionVisibility(sec.key)}
                        className="rounded border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500"
                      />
                      <span>{sec.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Automated Executive Summary Paragraph */}
        {visibleSections.summary && (
          <p className="pt-4 border-t border-slate-100 dark:border-slate-800 text-sm text-slate-600 dark:text-[#CBD5E1] leading-[1.55] max-w-4xl">
            {report.executiveSummary}
          </p>
        )}
      </section>

      {/* 4-column Executive KPI Summary */}
      {visibleSections.kpis && (
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print-break-avoid">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Total Hours Logged</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {formatDecimalHours(report.totalSeconds)}
            </span>
            {periodMode === 'week' && !report.isFiltered ? (
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {report.targetAttainmentPercent}% of {report.targetHours}h
              </span>
            ) : (
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {report.sessionCount} {report.sessionCount === 1 ? 'session' : 'sessions'}
              </span>
            )}
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {report.deltaPercent !== null
              ? `${report.deltaPercent >= 0 ? '+' : ''}${report.deltaPercent}% vs prior ${periodMode} (${formatDecimalHours(report.prevTotalSeconds)})`
              : `${report.daysActive} active ${report.daysActive === 1 ? 'day' : 'days'}`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Deep Work Ratio</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {report.deepWorkPercent}%
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {formatHoursMinutes(report.deepWorkSeconds)}
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {report.prevTotalSeconds > 0
              ? `Prior ${periodMode} ${report.prevDeepWorkPercent}%`
              : `Longest block ${formatHoursMinutes(report.longestSessionSeconds)}`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">To-dos Completed</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {report.completedTasks.length}
            </span>
            <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
              of {report.matchingTasks.length} matching
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.daysActive} active {report.daysActive === 1 ? 'day' : 'days'} · {report.daysMeetingTarget}{' '}
            hit {report.dailyTargetHours}h goal
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Billable Output</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {formatCurrency(report.billableAmount)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {report.billablePercent}% billable
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {formatDecimalHours(report.billableSeconds)} billable hours
          </p>
        </div>
      </section>
      )}

      {/* Automated Productivity Insights */}
      {visibleSections.insights && (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 print-break-avoid">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
          Automated Productivity Insights
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 divide-y md:divide-y-0 md:divide-x divide-slate-100 dark:divide-slate-800">
          {report.insights.map((insight, idx) => (
            <div key={insight.id} className={idx > 0 ? 'pt-4 md:pt-0 md:pl-6' : ''}>
              <p
                className={`text-[12.5px] font-semibold mb-1.5 ${
                  insight.tone === 'positive'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : insight.tone === 'attention'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {insight.tone === 'positive'
                  ? 'On Track'
                  : insight.tone === 'attention'
                    ? 'Attention Recommended'
                    : 'Pacing Summary'}
              </p>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                {insight.title}
              </h4>
              <p className="text-[12.5px] text-slate-600 dark:text-slate-400 leading-[1.55]">{insight.detail}</p>
            </div>
          ))}
        </div>
      </section>
      )}

      {/* Daily / Monthly Hours Chart + Work Mode & Focus Rhythm */}
      {visibleSections.hoursChart && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start print-break-avoid">
        <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {isMonthlyChart ? 'Monthly Hours Breakdown' : 'Daily Hours Breakdown'}
              </h3>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isMonthlyChart
                  ? 'Stacked hours per month across the selected range'
                  : `Stacked hours per day against ${report.dailyTargetHours}h daily target`}
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg no-print">
              <button
                type="button"
                onClick={() => setChartMode('category')}
                className={`px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'category'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                By Category
              </button>
              <button
                type="button"
                onClick={() => setChartMode('project')}
                className={`px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'project'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                By Project
              </button>
            </div>
          </div>

          {report.dailySeries.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              No daily hours match the selected filters.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'category' ? (
                  <BarChart
                    data={report.dailySeries}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={isDark ? '#1e293b' : '#e2e8f0'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        borderColor: isDark ? '#334155' : '#e2e8f0',
                        color: isDark ? '#f1f5f9' : '#0f172a',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        WORK_TYPE_META[String(name) as WorkType]?.shortLabel ?? String(name ?? ''),
                      ]}
                    />
                    {!isMonthlyChart && (
                      <ReferenceLine
                        y={report.dailyTargetHours}
                        stroke={isDark ? '#64748b' : '#94a3b8'}
                        strokeDasharray="4 4"
                      />
                    )}
                    <Bar dataKey="deep_work" stackId="cat" fill="#2563EB" />
                    <Bar dataKey="planning" stackId="cat" fill="#0D9488" />
                    <Bar dataKey="meetings" stackId="cat" fill="#D97706" />
                    <Bar dataKey="admin" stackId="cat" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                ) : (
                  <BarChart
                    data={projectChartSeries}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={isDark ? '#1e293b' : '#e2e8f0'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        borderColor: isDark ? '#334155' : '#e2e8f0',
                        color: isDark ? '#f1f5f9' : '#0f172a',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        projectMap.get(String(name ?? ''))?.name ?? 'Project',
                      ]}
                    />
                    {!isMonthlyChart && (
                      <ReferenceLine
                        y={report.dailyTargetHours}
                        stroke={isDark ? '#64748b' : '#94a3b8'}
                        strokeDasharray="4 4"
                      />
                    )}
                    {report.projectAllocations.map((alloc, i) => (
                      <Bar
                        key={alloc.projectId}
                        dataKey={alloc.projectId}
                        stackId="proj"
                        fill={alloc.color}
                        radius={
                          i === report.projectAllocations.length - 1
                            ? [4, 4, 0, 0]
                            : [0, 0, 0, 0]
                        }
                      />
                    ))}
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Work Mode Split
            </h3>
            <div className="space-y-3">
              {report.workCategories.map((cat) => (
                <div key={cat.workType}>
                  <div className="flex items-center justify-between text-[12.5px] mb-1">
                    <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                        style={{ backgroundColor: cat.color }}
                        aria-hidden="true"
                      />
                      {cat.label}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatHoursMinutes(cat.seconds)} · {cat.sharePercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${cat.sharePercent}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-[12.5px]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100">Focus Rhythm</h4>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Peak focus day</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {report.peakDayHours > 0
                  ? `${report.peakDayLabel} (${report.peakDayHours.toFixed(1)}h)`
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Average session length</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {formatHoursMinutes(report.avgSessionSeconds)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Longest uninterrupted block</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {formatHoursMinutes(report.longestSessionSeconds)}
              </span>
            </div>
          </div>
        </section>
      </div>
      )}

      {/* Input & Interaction Analytics (Mouse Movement, Clicks, Keyboard Presses) */}
      {visibleSections.inputAnalytics && (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 print-break-avoid">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Input &amp; Interaction Analytics
            </h3>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Mouse movement, clicks, and keyboard press counts captured during active sessions
              (counts only — never stores typed text or coordinates)
            </p>
          </div>
          <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'mouseMoves', label: 'Moves' },
                { id: 'mouseClicks', label: 'Clicks' },
                { id: 'keyPresses', label: 'Keys' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivityChartMetric(tab.id)}
                className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  activityChartMetric === tab.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <MousePointer2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Mouse Movements</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalMouseMoves)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgMovesPerMin}/min ·{' '}
              {formatCursorDistance(report.activitySummary.totalMouseDistancePx)}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <MousePointerClick className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Mouse Clicks</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalMouseClicks)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgClicksPerMin}/min average
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <Keyboard className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Keyboard Presses</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalKeyPresses)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgKeysPerMin}/min average
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Active Input Rate</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {report.activitySummary.activityScorePercent}%
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {formatHoursMinutes(report.activitySummary.trackedActiveSeconds)} /{' '}
              {formatHoursMinutes(report.activitySummary.trackedDurationWithActivity)}
            </p>
          </div>
        </div>

        {report.activitySummary.sessionsWithActivity === 0 || report.dailySeries.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 rounded-lg border border-dashed border-slate-200 dark:border-slate-800">
            Start a timer session to record mouse movement, click, and keyboard press analytics.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={report.dailySeries}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={isDark ? '#1e293b' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="dayLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    tickFormatter={(v: number) => formatCompactCount(v)}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      borderColor: isDark ? '#334155' : '#e2e8f0',
                      color: isDark ? '#f1f5f9' : '#0f172a',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                    itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                    formatter={(value, name) => {
                      const label =
                        name === 'mouseMoves'
                          ? 'Mouse Movements'
                          : name === 'mouseClicks'
                            ? 'Mouse Clicks'
                            : 'Keyboard Presses';
                      return [Number(value ?? 0).toLocaleString('en-US'), label];
                    }}
                  />
                  {(activityChartMetric === 'all' || activityChartMetric === 'mouseMoves') && (
                    <Bar
                      dataKey="mouseMoves"
                      fill="#0D9488"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                  {(activityChartMetric === 'all' || activityChartMetric === 'mouseClicks') && (
                    <Bar
                      dataKey="mouseClicks"
                      fill="#D97706"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                  {(activityChartMetric === 'all' || activityChartMetric === 'keyPresses') && (
                    <Bar
                      dataKey="keyPresses"
                      fill="#2563EB"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-4">
                {(activityChartMetric === 'all' || activityChartMetric === 'mouseMoves') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-teal-600" aria-hidden="true" />
                    Mouse Movements
                  </span>
                )}
                {(activityChartMetric === 'all' || activityChartMetric === 'mouseClicks') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-amber-600" aria-hidden="true" />
                    Mouse Clicks
                  </span>
                )}
                {(activityChartMetric === 'all' || activityChartMetric === 'keyPresses') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-blue-600" aria-hidden="true" />
                    Keyboard Presses
                  </span>
                )}
              </div>
              <span className="font-mono tabular-nums">
                {report.activitySummary.sessionsWithActivity}{' '}
                {report.activitySummary.sessionsWithActivity === 1 ? 'session' : 'sessions'} tracked
              </span>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Project Allocation & Economics Table */}
      {visibleSections.projectsTable && (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Client &amp; Project Time Allocation
          </h3>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.projectAllocations.length}{' '}
            {report.projectAllocations.length === 1 ? 'project' : 'projects'}
          </span>
        </div>

        {report.projectAllocations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No project hours match the selected report filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Client / Project</th>
                  <th className="py-3 px-4">Basis</th>
                  <th className="py-3 px-4 text-right">Hours</th>
                  <th className="py-3 px-4 text-right">Share</th>
                  <th className="py-3 px-4 text-right">Rate</th>
                  <th className="py-3 px-4 text-right">Billable Value</th>
                  <th className="py-3 px-6 text-right">Lifetime Budget</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {report.projectAllocations.map((row) => (
                  <tr key={row.projectId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-medium text-slate-900 dark:text-slate-100">{row.name}</p>
                          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">{row.client}</p>
                          {(row.mouseMoves > 0 || row.mouseClicks > 0 || row.keyPresses > 0) && (
                            <p className="mt-0.5 font-mono tabular-nums text-[12.5px] text-slate-400 dark:text-slate-400">
                              {formatCompactCount(row.mouseMoves)} moves ·{' '}
                              {formatCompactCount(row.mouseClicks)} clicks ·{' '}
                              {formatCompactCount(row.keyPresses)} keys · {row.activityScore}% active
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.billingType === 'fixed'
                        ? `Project (${formatCurrency(row.fixedAmount)})`
                        : 'Hourly'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatHoursMinutes(row.seconds)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {row.sharePercent}%
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.hourlyRate > 0 ? `${formatCurrency(row.hourlyRate, 2)}/h` : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 2) : '—'}
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[12.5px] whitespace-nowrap">
                      {row.budgetHours > 0 ? (
                        <span
                          className={
                            row.budgetUsedPercent >= 90
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          {row.lifetimeHours}h / {row.budgetHours}h ({row.budgetUsedPercent}%)
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-400">No cap</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* To-do / Task Time Breakdown Table */}
      {visibleSections.tasksTable && (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            To-do / Task Time Breakdown
          </h3>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.taskAllocations.length}{' '}
            {report.taskAllocations.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        {report.taskAllocations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No task time recorded for the current filter selection.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">To-do / Task</th>
                  <th className="py-3 px-4">Client / Project</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Sessions</th>
                  <th className="py-3 px-4 text-right">Tracked</th>
                  <th className="py-3 px-4 text-right">Estimate</th>
                  <th className="py-3 px-6 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {report.taskAllocations.map((row) => (
                  <tr
                    key={`${row.projectId}-${row.taskId || 'unassigned'}`}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100">
                      {row.title}
                    </td>
                    <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: row.projectColor }}
                          aria-hidden="true"
                        />
                        {row.clientName} · {row.projectName}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[12.5px]">
                      <span
                        className={
                          row.status === 'done'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : row.status === 'in_progress'
                              ? 'text-blue-600 dark:text-blue-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {TASK_STATUS_LABEL[row.status]}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[12.5px] text-slate-600 dark:text-slate-400">
                      {row.sessionCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatHoursMinutes(row.seconds)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {row.estimatedMinutes > 0
                        ? formatMinutesAsDuration(row.estimatedMinutes)
                        : '—'}
                    </td>
                    <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 2) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* Detailed Session Log (Matches CSV Export & Print Invoice Backup) */}
      {visibleSections.entriesTable && (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Detailed Time Entries
            </h3>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Line-item sessions included in this report and CSV export
            </p>
          </div>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.weekEntries.length}{' '}
            {report.weekEntries.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {report.weekEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No time entries match your active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4">Client / Project</th>
                  <th className="py-3 px-4">To-do &amp; Description</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-6 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {report.weekEntries
                  .slice(
                    (entriesPage - 1) * REPORT_ENTRIES_PAGE_SIZE,
                    entriesPage * REPORT_ENTRIES_PAGE_SIZE
                  )
                  .map((entry) => {
                  const proj = projectMap.get(entry.projectId);
                  const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                  const rate = allocationRateMap.get(entry.projectId) ?? proj?.hourlyRate ?? 0;
                  const value = entry.billable ? (entry.durationSeconds / 3600) * rate : 0;

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-6 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {formatShortDate(entry.dateKey)}
                      </td>
                      <td className="py-3 px-4 text-[12.5px]">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-[2px] shrink-0"
                            style={{ backgroundColor: proj?.color ?? '#64748B' }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {proj?.name ?? 'Deleted Project'}
                            </p>
                            <p className="text-slate-500 dark:text-slate-400 truncate">
                              {proj?.client || 'Personal'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[12.5px]">
                        <p className="text-slate-900 dark:text-slate-100 font-medium">
                          {entry.description || 'Work session'}
                        </p>
                        {linkedTask && (
                          <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                            To-do: {linkedTask.title}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {WORK_TYPE_META[entry.workType].shortLabel}
                        {!entry.billable && (
                          <span className="text-slate-400 dark:text-slate-400"> · Non-billable</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {value > 0 ? formatCurrency(value, 2) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-[12.5px] font-semibold text-slate-900 dark:text-slate-100">
                  <td colSpan={4} className="py-3 px-6">
                    Total ({report.weekEntries.length}{' '}
                    {report.weekEntries.length === 1 ? 'entry' : 'entries'})
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatHoursMinutes(report.totalSeconds)}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums">
                    {formatCurrency(report.billableAmount, 2)}
                  </td>
                </tr>
              </tfoot>
            </table>
            <PaginationBar
              page={entriesPage}
              pageSize={REPORT_ENTRIES_PAGE_SIZE}
              totalItems={report.weekEntries.length}
              onPageChange={setEntriesPage}
              itemLabel="entries"
            />
          </div>
        )}
      </section>
      )}

      {/* Bottom 2-column: Completed Tasks Digest + Saved Report Snapshots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {visibleSections.completedTasks && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Completed To-dos in Period
            </h3>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {report.completedTasks.length} completed
            </span>
          </div>

          {report.completedTasks.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No matching to-dos marked done during {report.weekLabel}.
            </div>
          ) : (
            <div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {report.completedTasks
                  .slice(
                    (completedPage - 1) * REPORT_COMPLETED_PAGE_SIZE,
                    completedPage * REPORT_COMPLETED_PAGE_SIZE
                  )
                  .map((task) => {
                  const project = projectMap.get(task.projectId);
                  return (
                    <div key={task.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {task.title}
                        </p>
                        <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {project?.client ? `${project.client} · ` : ''}
                          {project?.name ?? 'Project'} · Completed{' '}
                          {formatShortDate(task.completedAt.slice(0, 10))}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
              <PaginationBar
                page={completedPage}
                pageSize={REPORT_COMPLETED_PAGE_SIZE}
                totalItems={report.completedTasks.length}
                onPageChange={setCompletedPage}
                itemLabel="completed to-dos"
              />
            </div>
          )}
        </section>
        )}

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Archived Report Snapshots
            </h3>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {weeklySnapshots.length} saved
            </span>
          </div>

          {weeklySnapshots.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Use &ldquo;Save Snapshot&rdquo; above to freeze an immutable record of any report.
            </div>
          ) : (
            <div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {weeklySnapshots
                  .slice(
                    (snapshotsPage - 1) * REPORT_SNAPSHOTS_PAGE_SIZE,
                    snapshotsPage * REPORT_SNAPSHOTS_PAGE_SIZE
                  )
                  .map((snap) => {
                const dwPct =
                  snap.totalSeconds > 0
                    ? Math.round((snap.deepWorkSeconds / snap.totalSeconds) * 100)
                    : 0;
                return (
                  <div
                    key={snap.id}
                    className="px-6 py-3.5 flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {formatShortDate(snap.weekStart)} – {formatShortDate(snap.weekEnd)}
                      </p>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatDecimalHours(snap.totalSeconds)} / {snap.targetHours}h · {dwPct}% deep work ·{' '}
                        {snap.tasksCompleted} tasks · {formatCurrency(snap.billableAmount)}
                      </p>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                        {snap.summaryNote}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteWeeklySnapshot(snap.id)}
                      aria-label="Delete saved snapshot"
                      className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
                })}
              </div>
              <PaginationBar
                page={snapshotsPage}
                pageSize={REPORT_SNAPSHOTS_PAGE_SIZE}
                totalItems={weeklySnapshots.length}
                onPageChange={setSnapshotsPage}
                itemLabel="snapshots"
              />
            </div>
          )}
        </section>
      </div>
        </>
      )}
    </div>
  );
}
